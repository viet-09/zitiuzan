// Client answers to the server's abuse limits (leaderboard photos, AI budget,
// review cooldown, exam-review limits, single-use Live tokens) and the exam
// autosave that keeps a sitting across a reload or a killed tab.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createFakeStorage } from './helpers/fake-storage.mjs';

const local = createFakeStorage();
const tab = createFakeStorage();
Object.defineProperty(globalThis, 'localStorage', { value: local, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: tab, configurable: true });

const { createAvatarLoader } = await import('../js/leaderboard.js');
const gemini = await import('../js/gemini.js');
const { tutorErrorHint } = await import('../js/tutor.js');
const { refreshNotice, nextRefreshTime } = await import('../js/lesson-review.js');
const { shouldReconnectLive, MAX_LIVE_RECONNECTS } = await import('../js/voice.js');
const { rowAnswered } = await import('../js/exam-score.js');
const examSession = await import('../js/exam-session.js');

const PHOTO = 'data:image/png;base64,iVBORw0KGgo=';
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('leaderboard photos are fetched lazily, a few at a time, once each, and cached for the tab', async () => {
  const storage = createFakeStorage();
  const pending = [];
  let active = 0;
  let peak = 0;
  const fetchAvatar = (userId) => new Promise((resolve) => {
    active += 1;
    peak = Math.max(peak, active);
    pending.push(() => { active -= 1; resolve({ avatarType: 'upload', avatarData: `${PHOTO}${userId}` }); });
  });
  const loader = createAvatarLoader({ fetchAvatar, storage, concurrency: 2 });
  assert.equal(loader.peek('u1'), undefined, 'nothing is fetched until a row asks');
  assert.equal(pending.length, 0);

  const loads = ['u1', 'u2', 'u3', 'u1'].map((id) => loader.load(id));
  await tick();
  assert.equal(pending.length, 2, 'concurrency limit');
  while (pending.length) { pending.shift()(); await tick(); await tick(); }
  const results = await Promise.all(loads);
  assert.equal(peak, 2);
  assert.deepEqual(results.map((value) => value.avatarData.slice(-2)), ['u1', 'u2', 'u3', 'u1'], 'u1 shared one request');

  const again = createAvatarLoader({ fetchAvatar: () => { throw new Error('should be cached'); }, storage });
  assert.equal((await again.load('u2')).avatarData, `${PHOTO}u2`, 'sessionStorage cache survives a re-render');
});

test('a failed photo fetch falls back to the preset and is tried again later; unsafe data is never cached', async () => {
  const storage = createFakeStorage();
  let calls = 0;
  const loader = createAvatarLoader({
    storage,
    fetchAvatar: async (userId) => {
      calls += 1;
      if (userId === 'bad') return { avatarType: 'upload', avatarData: 'javascript:alert(1)' };
      if (calls === 1) throw new Error('network');
      return { avatarType: 'upload', avatarData: PHOTO };
    },
  });
  assert.equal(await loader.load('u1'), null);
  assert.equal((await loader.load('u1')).avatarData, PHOTO, 'the failure was not cached');
  assert.equal(await loader.load('bad'), null);
  assert.equal(storage.getItem('n2_lb_avatar_v1:bad'), null);

  const tampered = createFakeStorage({ 'n2_lb_avatar_v1:x': JSON.stringify({ avatarType: 'upload', avatarData: 'javascript:1' }) });
  assert.equal(createAvatarLoader({ storage: tampered, fetchAvatar: async () => null }).peek('x'), undefined);
});

test('the leaderboard asks for photos only for other learners\' rows that have one', async () => {
  const source = await readFile(new URL('../js/leaderboard.js', import.meta.url), 'utf8');
  assert.match(source, /has_avatar_photo/);
  assert.match(source, /IntersectionObserver/, 'only rows on screen');
  assert.match(source, /if \(isSelf\) return renderAvatar\(getProfile\(\)/, 'own row uses the local profile');
  const supabaseSource = await readFile(new URL('../js/supabase.js', import.meta.url), 'utf8');
  assert.match(supabaseSource, /rpc\('get_leaderboard_avatar', \{ p_user_id: userId \}\)/);
});

test('the tutor sends at most the last 40 turns', () => {
  const history = Array.from({ length: 55 }, (_, i) => ({ role: i % 2 ? 'model' : 'user', text: `t${i}` }));
  const trimmed = gemini.trimHistory(history);
  assert.equal(trimmed.length, 40);
  assert.equal(trimmed[0].text, 't15');
  assert.equal(trimmed.at(-1).text, 't54');
  assert.deepEqual(gemini.trimHistory(undefined), []);
});

function httpError(status, body) {
  return { message: 'Edge Function returned a non-2xx status code', context: new Response(JSON.stringify(body), { status }) };
}

test('the server\'s Vietnamese budget messages reach the learner as they are', async () => {
  const global = await gemini.extractFunctionError(httpError(429, { error: 'Trợ lý AI đã dùng hết hạn mức chung hôm nay.', reason: 'global' }));
  assert.equal(global.message, 'Trợ lý AI đã dùng hết hạn mức chung hôm nay.');
  assert.equal(global.reason, 'global');
  assert.equal(global.status, 429);

  const unavailable = await gemini.extractFunctionError(httpError(503, { error: 'Trợ lý AI tạm ngưng để bảo trì.', reason: 'unavailable' }));
  assert.equal(unavailable.message, 'Trợ lý AI tạm ngưng để bảo trì.');
  assert.equal(unavailable.reason, 'unavailable');

  assert.equal((await gemini.extractFunctionError(httpError(429, { error: 'Too Many Requests' }))).message, gemini.RATE_LIMIT_MESSAGE);
  assert.equal((await gemini.extractFunctionError(httpError(503, {}))).message, gemini.UNAVAILABLE_MESSAGE);
  assert.equal((await gemini.extractFunctionError(httpError(502, { error: 'Gemini request failed' }))).message, gemini.UPSTREAM_FAILED_MESSAGE);
  assert.ok(gemini.extractFunctionError.length === 1);
});

test('a server fault told in English, and a lost connection, reach the learner in Vietnamese', async () => {
  const fault = await gemini.extractFunctionError(httpError(500, { error: 'Failed to load exam' }));
  assert.match(fault.message, /^Máy chủ gặp lỗi/);
  assert.equal(fault.status, 500);
  const offline = await gemini.extractFunctionError({ message: 'Failed to send a request to the Edge Function', context: new TypeError('Failed to fetch') });
  assert.match(offline.message, /^Không kết nối được/);
  assert.equal(offline.status, 0);
});

test('every Gemini key out of quota reads as the day\'s AI quota, not as "sending too fast"', async () => {
  // gemini-proxy answers 429 with its own Vietnamese message and no reason
  // when all upstream keys are exhausted; only the English burst brake (or a
  // bare 429) becomes the "slow down" message.
  const upstream = await gemini.extractFunctionError(httpError(429, { error: 'Đã hết lượt dùng AI hôm nay, vui lòng thử lại sau.' }));
  assert.equal(upstream.message, 'Đã hết lượt dùng AI hôm nay, vui lòng thử lại sau.');
  assert.match(tutorErrorHint(upstream.message, 'rate'), /hết lượt/);
  assert.equal((await gemini.extractFunctionError(httpError(429, { error: 'Rate limit exceeded, please slow down' }))).message, gemini.RATE_LIMIT_MESSAGE);
  assert.equal((await gemini.extractFunctionError(httpError(429, {}))).message, gemini.RATE_LIMIT_MESSAGE);
});

test('the tutor hint under an error fits the reason', () => {
  assert.match(tutorErrorHint('x', 'global'), /hết lượt/);
  assert.match(tutorErrorHint('x', 'user'), /hết lượt/);
  assert.match(tutorErrorHint('x', 'unavailable'), /bận/);
  // v59: a message that already says the server is busy is not followed by the same words again.
  const busy = 'Máy chủ AI đang tạm bận. Vui lòng thử lại sau ít phút.';
  assert.doesNotMatch(tutorErrorHint(busy, 'unavailable'), /bận/);
  assert.match(tutorErrorHint(busy, 'unavailable'), /Thử lại/);
  assert.match(tutorErrorHint('x', ''), /đăng nhập/);
});

test('a signed-in learner is not told to sign in when the AI fails', () => {
  const empty = tutorErrorHint('Gemini trả về nội dung trống.', '', { signedIn: true });
  assert.doesNotMatch(empty, /đăng nhập/i);
  assert.match(empty, /Thử lại/);
  assert.match(empty, /cách khác/);
  const other = tutorErrorHint('Không thể kết nối tới máy chủ AI: x', '', { signedIn: true });
  assert.doesNotMatch(other, /đăng nhập/i);
  assert.match(other, /Thử lại/);
  // A session that ended says so, signed in a moment ago or not.
  assert.match(tutorErrorHint('Phiên đăng nhập đã hết hạn.', 'session', { signedIn: true }), /đăng nhập lại/);
  // Still the quota and busy hints first.
  assert.match(tutorErrorHint('x', 'user', { signedIn: true }), /hết lượt/);
});

test('a review refresh inside the cooldown says so, with the time when the server gives one', () => {
  const now = new Date('2026-12-18T09:00:00+07:00').getTime();
  assert.equal(refreshNotice({ questions: [], cached: false }, { refresh: true, now }), '');
  assert.equal(refreshNotice({ cached: true, refreshAvailable: false }, { refresh: false, now }), '', 'a plain open is not a refresh');
  assert.match(refreshNotice({ cached: true, refreshAvailable: false }, { refresh: true, now }), /vừa được làm mới.*vài giờ/);
  const notice = refreshNotice({ cached: true, refreshAvailable: false, retryAfterSeconds: 3600 }, { refresh: true, now });
  assert.match(notice, /làm mới lại sau \d{2}:\d{2}/);
  assert.equal(nextRefreshTime({ nextRefreshAt: 'not a date' }, now), null);
});

test('a Live session that ends after running a while reconnects with a fresh token, a bounded number of times', () => {
  const now = 1_000_000;
  const base = { error: { code: 'server-go-away' }, wasActive: true, connectedAt: now - 60_000, attempts: 0, now };
  assert.equal(shouldReconnectLive(base), true);
  assert.equal(shouldReconnectLive({ ...base, error: { code: 'websocket-closed' } }), true);
  assert.equal(shouldReconnectLive({ ...base, attempts: MAX_LIVE_RECONNECTS }), false);
  assert.equal(shouldReconnectLive({ ...base, connectedAt: now - 2_000 }), false, 'a session that never ran is not retried');
  assert.equal(shouldReconnectLive({ ...base, wasActive: false }), false);
  assert.equal(shouldReconnectLive({ ...base, error: { code: 'mic-denied' } }), false);
});

test('every Live connection, a reconnect included, mints its own token', async () => {
  const source = await readFile(new URL('../js/voice.js', import.meta.url), 'utf8');
  const start = source.slice(source.indexOf('async function startLiveConversation'));
  const body = start.slice(0, start.indexOf('\n}\n'));
  assert.match(body, /mintLiveAccessToken\(/);
  assert.doesNotMatch(source, /cachedLiveToken|liveTokenCache/);
});

test('an exam review row knows whether the learner answered it', () => {
  assert.equal(rowAnswered({ answered: false, user_answer: 'A' }), false);
  assert.equal(rowAnswered({ answered: true }), true);
  assert.equal(rowAnswered({ user_answer: '(không trả lời)' }), false);
  assert.equal(rowAnswered({ user_answer: '' }), false);
  assert.equal(rowAnswered({ user_answer: '2' }), true);
});

test('exam review renders unanswered questions without a key or explanation, and 429 keeps the answers', async () => {
  const source = await readFile(new URL('../js/exam.js', import.meta.url), 'utf8')
    + await readFile(new URL('../js/exam-results.js', import.meta.url), 'utf8');
  // v57: blanks are listed apart, with why their key is not shown.
  assert.match(source, /Câu bỏ trống không hiện đáp án/);
  assert.match(source, /vẫn được giữ/);
  assert.match(source, /Tiếp tục bài thi đang làm/);
  assert.match(source, /audioOnly/);
});

test('an exam in progress is saved to the device, per account, and survives a closed tab', () => {
  examSession.setExamSessionOwner('learner-a');
  const deadline = Date.now() + 10 * 60_000;
  const snapshot = examSession.toSessionSnapshot({ level: 'N2', sitting: '2024-07', phaseIndex: 1, phaseDeadline: deadline, answers: new Map([['q1', 2]]) });
  assert.equal(examSession.writeExamSession(snapshot), true);
  assert.ok(local.getItem(examSession.EXAM_SESSION_STORAGE_KEY), 'localStorage, so a killed tab does not lose it');
  assert.equal(examSession.isExamSessionLive(snapshot), true, 'this tab was taking it: a reload resumes at once');

  tab.removeItem(examSession.EXAM_SESSION_LIVE_KEY); // the tab was closed and the app reopened
  const restored = examSession.readExamSession();
  assert.deepEqual([...examSession.answersFromSnapshot(restored)], [['q1', 2]]);
  assert.equal(examSession.isExamSessionLive(restored), false, 'a new visit asks before resuming');
  assert.equal(examSession.isSessionResumable(restored), true);

  assert.equal(examSession.readExamSession('learner-b'), null, 'never another account\'s');
  examSession.clearExamSession();
  assert.equal(examSession.readExamSession(), null, 'cleared once submitted');
});

test('a sitting whose submission failed keeps its answers, even blank, until it is sent', () => {
  examSession.setExamSessionOwner('learner-a');
  const blank = examSession.toSessionSnapshot({ level: 'N2', sitting: '2024-07', phaseDeadline: Date.now() - 1000, answers: new Map(), submitPending: true });
  assert.ok(blank, 'a blank sitting can be submitted now');
  examSession.writeExamSession(blank);
  const read = examSession.readExamSession();
  assert.equal(read.submitPending, true);
  assert.equal(examSession.isSessionSubmittable(read), true);
  assert.equal(examSession.isSessionResumable({ ...read, phaseDeadline: Date.now() + 60_000 }), false, 'never reopened for answering');

  const expired = { userId: 'learner-a', level: 'N2', sitting: 'x', phaseDeadline: Date.now() - 1, answers: [['q1', 0]] };
  assert.equal(examSession.isSessionSubmittable(expired), true, 'time ran out while away: offered for submission');
  assert.equal(examSession.isSessionSubmittable({ ...expired, answers: [] }), false);
  examSession.clearExamSession();
});

test('a sitting saved by the previous version (sessionStorage) is still found', () => {
  examSession.setExamSessionOwner('learner-a');
  tab.setItem(examSession.EXAM_SESSION_STORAGE_KEY, JSON.stringify({ userId: 'learner-a', level: 'N2', sitting: 's', phaseDeadline: Date.now() + 60_000, answers: [['q', 1]] }));
  assert.equal(examSession.readExamSession().sitting, 's');
  examSession.clearExamSession();
  assert.equal(tab.getItem(examSession.EXAM_SESSION_STORAGE_KEY), null);
});

test('the study session\'s click handler leaves #app with the session', async () => {
  const source = await readFile(new URL('../js/session-page.js', import.meta.url), 'utf8');
  const fn = source.slice(source.indexOf('export function renderStudySession'));
  assert.match(fn, /root\.onclick = onClick/);
  assert.match(fn, /if \(root\.onclick === onClick\) root\.onclick = null/);
});

test('sign-out flushes first and asks before losing unsynced work', async () => {
  const source = await readFile(new URL('../js/profile-page.js', import.meta.url), 'utf8');
  assert.match(source, /await flushBeforeSignOut\(/);
  assert.match(source, /data-signout-cancel/);
  assert.match(source, /data-signout-confirm/);
  assert.ok(source.indexOf('flushBeforeSignOut(') < source.indexOf('finishSignOut();'), 'flush happens before the sign-out');
});

test('the tutor refreshes its memory note every few exchanges of a normal chat', async () => {
  const { shouldRefreshTutorMemory } = await import('../js/tutor.js');
  // A chat opens with the tutor's first challenge, then alternates learner/tutor:
  // its length is always odd, so "every 6 messages" by length never came round.
  const chat = [{ role: 'model', text: 'challenge' }];
  const refreshedAt = [];
  for (let exchange = 1; exchange <= 9; exchange += 1) {
    chat.push({ role: 'user', text: `a${exchange}` }, { role: 'model', text: `b${exchange}` });
    if (shouldRefreshTutorMemory(chat)) refreshedAt.push(exchange);
  }
  assert.deepEqual(refreshedAt, [3, 6, 9]);
  // A chat whose opening challenge failed starts with the learner.
  const noOpening = [];
  const opened = [];
  for (let exchange = 1; exchange <= 6; exchange += 1) {
    noOpening.push({ role: 'user', text: `a${exchange}` }, { role: 'model', text: `b${exchange}` });
    if (shouldRefreshTutorMemory(noOpening)) opened.push(exchange);
  }
  assert.deepEqual(opened, [3, 6]);
  assert.equal(shouldRefreshTutorMemory([]), false);
});

test('a long conversation is reviewed by its latest turns, not cut after the first 4,000 characters', async () => {
  // gemini-proxy forwards only the first 4,000 characters of `user`.
  const { PROXY_LIMITS } = await import('../supabase/functions/_shared/proxy-request.js');
  assert.equal(gemini.MAX_USER_TEXT_CHARS, PROXY_LIMITS.forwardTextChars);
  const { transcriptForReview } = await import('../js/voice.js');
  const transcript = Array.from({ length: 120 }, (_, i) => ({ speaker: i % 2 ? 'partner' : 'learner', jpPlain: `第${i}番目の発話です。毎日日本語を練習しています。` }));
  const text = transcriptForReview(transcript);
  assert.ok(text.length <= 4000, `${text.length} characters`);
  assert.match(text, /第119番目/, 'the last turn is kept');
  assert.doesNotMatch(text, /第0番目/, 'the oldest turns go first');
  assert.ok(text.startsWith('Học viên: ') || text.startsWith('Đối tác: '), 'only whole lines are kept');
  const short = transcriptForReview(transcript.slice(0, 2));
  assert.equal(short, 'Học viên: 第0番目の発話です。毎日日本語を練習しています。\nĐối tác: 第1番目の発話です。毎日日本語を練習しています。');
});

test('lastLinesWithin keeps the newest whole lines, or the end of one line too long alone', () => {
  assert.equal(gemini.lastLinesWithin(['aaa', 'bbb', 'ccc'], 7), 'bbb\nccc');
  assert.equal(gemini.lastLinesWithin(['aaa', 'bbb', 'ccc'], 100), 'aaa\nbbb\nccc');
  assert.equal(gemini.lastLinesWithin(['aaa', 'xxxxxxxxxx'], 4), 'xxxx');
  assert.equal(gemini.lastLinesWithin([], 10), '');
});

test('clearing a chat the learner wrote in asks once more; an untouched one clears at once', async () => {
  const { clearConfirmLabel } = await import('../js/tutor.js');
  const opening = [{ role: 'model', text: 'こんにちは' }];
  assert.equal(clearConfirmLabel(opening, false), '');
  const chat = [...opening, { role: 'user', text: 'a' }, { role: 'model', text: 'b' }, { role: 'user', text: 'c' }];
  assert.equal(clearConfirmLabel(chat, false), 'Bấm lần nữa để xóa 2 câu đã hỏi');
  assert.equal(clearConfirmLabel(chat, true), '');
});

test('voice errors ask only a learner who is not signed in to sign in', async () => {
  const { voiceErrorText } = await import('../js/voice.js');
  const { SESSION_EXPIRED_MESSAGE } = await import('../js/supabase.js');
  const failure = new Error('Không thể kết nối tới máy chủ AI');
  assert.match(voiceErrorText(failure, { signedIn: false }), /Nếu chưa đăng nhập/);
  const signedIn = voiceErrorText(failure, { signedIn: true });
  assert.doesNotMatch(signedIn, /đăng nhập/);
  assert.match(signedIn, /Không thể kết nối tới máy chủ AI\. Hãy thử lại/);
  // An ended session says what to do itself, once.
  const expired = voiceErrorText(new Error(SESSION_EXPIRED_MESSAGE), { signedIn: true });
  assert.equal(expired, SESSION_EXPIRED_MESSAGE);
  assert.doesNotMatch(voiceErrorText(new Error('Hôm nay đã hết lượt dùng AI.'), { signedIn: true }), /đăng nhập/);
});
