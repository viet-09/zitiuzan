// v90: three ways the newest answer could lose. A device whose clock runs ahead stamped answers
// that beat everything given after them; a queue could send the stored copy when the newer answer
// had not fitted in storage; and a worse dictation on a device that had not synced yet replaced
// the account's best score for good.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';
import { createFakeSupabase, sessionFor, setOnline } from './helpers/fake-supabase.mjs';

const USER = { id: 'learner-a', email: 'a@example.test', user_metadata: {}, app_metadata: {} };
const LONG_SESSION = { ...sessionFor(USER), expires_at: Math.floor(Date.now() / 1000) + 5 * 86_400 }; // still good on a clock that runs ahead
const storage = createFakeStorage({ n2_sb_session: JSON.stringify(LONG_SESSION), n2_storage_owner_v1: USER.id });
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: createFakeStorage(), configurable: true });
const server = createFakeSupabase();
globalThis.fetch = server.fetch;
setOnline(true);

const sync = await import('../js/sync.js');
const study = await import('../js/study-state-sync.js');
const { mergeReviewCollections } = await import('../js/review-sync.js');
const dictation = await import('../js/dictation.js');

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-23T03:00:00Z');
const answer = (at, result, attempts) => ({
  key: 'g1d1:q1', lessonId: 'g1d1', categoryId: 'grammar', prompt: 'p', options: ['a', 'b'], correctIndex: 0,
  attempts, lastResult: result, lastReviewedAt: new Date(at).toISOString(), dueAt: new Date(at + 24 * HOUR).toISOString(),
});
/** One stored answer of another device, given at `at`. */
const elsewhere = (at) => ({
  review_key: 'g1d1:q1', lesson_id: 'g1d1', category_id: 'grammar', prompt: 'p', correct_answer: '', options: ['a', 'b'], correct_index: 0, selected_answer: '',
  source: 'lesson', attempts: 4, correct_attempts: 3, lapses: 1, interval_days: 0, last_result: 'wrong',
  last_reviewed_at: new Date(at).toISOString(), due_at: new Date(at + 2 * HOUR).toISOString(), fsrs: null,
});
/** What `run` does on a device whose clock is nine hours ahead; an earlier visit learnt the difference. */
async function nineHoursAhead(run) {
  storage.setItem('n2_study_state_v1', JSON.stringify({ v: 1, users: { [USER.id]: { pending: {}, seen: {}, offset: -9 * HOUR } } }));
  mock.timers.enable({ apis: ['Date'], now: Date.now() + 9 * HOUR });
  try { await run(); } finally { mock.timers.reset(); }
}
/** learning_reviews as the server keeps it (tests/review-clock.db.test.mjs): newest wins, a stamp from the future counts as now. */
function reviewTable(now, seed = []) {
  const rows = new Map(seed.map((row) => [row.review_key, row]));
  server.tables.learning_reviews = ({ method, body }, json) => {
    if (method === 'POST') {
      for (const sent of [body].flat()) {
        const row = { ...sent };
        if (Date.parse(row.last_reviewed_at) > now) row.last_reviewed_at = new Date(now).toISOString();
        const stored = rows.get(row.review_key);
        if (!stored || Date.parse(row.last_reviewed_at) >= Date.parse(stored.last_reviewed_at)) rows.set(row.review_key, row);
      }
    }
    return json(method === 'GET' ? [...rows.values()] : []);
  };
  return rows;
}

test('an answer stamped in the future gives way to the account’s copy, and stays when it is the only one', () => {
  const ahead = answer(NOW + 9 * HOUR, 'correct', 3);
  const later = answer(NOW - HOUR, 'wrong', 4);
  assert.equal(mergeReviewCollections([ahead], [later], NOW)[0].attempts, 4);
  assert.equal(mergeReviewCollections([ahead], [], NOW)[0].attempts, 3);
  // Only this device's own stamps are doubted: one whose clock runs behind still takes the account's newer answer.
  assert.equal(mergeReviewCollections([later], [answer(NOW, 'correct', 5)], NOW - 9 * HOUR)[0].attempts, 5);
  // A clock a little off is no reason to doubt it.
  assert.equal(mergeReviewCollections([answer(NOW + 60_000, 'correct', 3)], [later], NOW)[0].attempts, 3);
});

test('a device nine hours ahead takes the answer given later on another device instead of putting its own back', async () => {
  const now = Date.now();
  const rows = reviewTable(now, [elsewhere(now - HOUR)]);
  // Two hours ago by the server; this device wrote its own time.
  storage.setItem('n2_reviews_v1', JSON.stringify([answer(now + 7 * HOUR, 'correct', 3)]));
  server.tables.user_profiles = (_call, json) => json(null);
  server.tables.learning_progress = (_call, json) => json([]);
  await nineHoursAhead(() => sync.pullFromCloud(USER.id));
  assert.equal(JSON.parse(storage.getItem('n2_reviews_v1'))[0].attempts, 4);
  assert.equal(rows.get('g1d1:q1').attempts, 4);
});

test('every answer goes out with the time this device’s clock shows, from which the server works out how far it is off', async () => {
  let sent;
  server.tables.learning_reviews = ({ method, body }, json) => { if (method === 'POST') sent = [body].flat()[0]; return json([]); };
  const given = answer(Date.now() + 7 * HOUR, 'correct', 3); // two hours ago, on a clock nine hours ahead
  storage.setItem('n2_reviews_v1', JSON.stringify([given]));
  sync.queueReviewMutation(given, USER.id);
  await nineHoursAhead(() => sync.flushReviewQueue(USER.id));
  assert.equal(sent.last_reviewed_at, given.lastReviewedAt, 'as this device has it: the server corrects it');
  assert.ok(Math.abs(Date.parse(sent.updated_at) - Date.now() - 9 * HOUR) < 5_000, sent.updated_at);
});

test('an answer whose time the server put right still counts as a review done today', () => {
  const mine = { ...answer(NOW + 9 * HOUR, 'correct', 3), prevDueAt: '2026-12-23T00:00:00.000Z' };
  const corrected = { ...mine, lastReviewedAt: new Date(NOW).toISOString(), dueAt: new Date(NOW + 24 * HOUR).toISOString(), prevDueAt: undefined };
  assert.equal(mergeReviewCollections([mine], [corrected], NOW)[0].prevDueAt, mine.prevDueAt);
  // One given elsewhere was given to the item as it is here: its due date here is the previous one.
  assert.equal(mergeReviewCollections([mine], [{ ...corrected, attempts: 4 }], NOW)[0].prevDueAt, mine.dueAt);
});

test('the queue sends the newer of the stored and the queued answer', async () => {
  const rows = reviewTable(Date.now());
  storage.setItem('n2_reviews_v1', JSON.stringify([answer(NOW - 5 * HOUR, 'wrong', 1)])); // storage was full: the answer below is not in it
  sync.queueReviewMutation(answer(NOW - HOUR, 'correct', 2), USER.id);
  assert.equal(await sync.flushReviewQueue(USER.id), 0);
  assert.equal(rows.get('g1d1:q1').attempts, 2);
  // And the stored one when that is newer, as before.
  storage.setItem('n2_reviews_v1', JSON.stringify([answer(NOW, 'correct', 3)]));
  sync.queueReviewMutation(answer(NOW - HOUR, 'correct', 2), USER.id);
  await sync.flushReviewQueue(USER.id);
  assert.equal(rows.get('g1d1:q1').attempts, 3);
});

test('a better dictation score comes back to the account when the device that has it is opened', async () => {
  let doc = {};
  server.rpc.merge_study_state = ({ body }, json) => {
    doc = study.mergeDocs(doc, body?.p_changes || {}, Date.now());
    return json({ doc, now: Date.now() });
  };
  const track = { lessonId: 'l2d2', track: 'cd1/24.mp3', line: '1.0' };
  const device = (score, at) => {
    const own = createFakeStorage({ n2_sb_session: JSON.stringify(sessionFor(USER)), n2_storage_owner_v1: USER.id });
    if (score) own.setItem(dictation.DICTATION_STORAGE_KEY, JSON.stringify(dictation.recordAttempt(null, { ...track, score }, new Date(at))));
    return own;
  };
  const best = (own) => dictation.normalizeRecords(JSON.parse(own.getItem(dictation.DICTATION_STORAGE_KEY))).items['l2d2|cd1/24.mp3'].best;
  const visit = async (own) => { study.resetStudyStateSync({ storage: own }); await study.syncStudyState(USER.id); await study.syncStudyState(USER.id); };
  const at = Date.now() - 10 * HOUR;
  const [laptop, phone, tablet] = [device(100, at), device(60, at + HOUR), device()];
  await visit(laptop);
  await visit(phone); // practised later, worse, before it had ever synced: the later one stands
  assert.deepEqual(doc.dictation.s['l2d2|cd1/24.mp3'].v, [60, 1]);
  for (const own of [laptop, phone, tablet]) await visit(own);
  assert.deepEqual([laptop, phone, tablet].map(best), [100, 100, 100]);
  assert.deepEqual(doc.dictation.s['l2d2|cd1/24.mp3'].v, [100, 1]);
  // Settled: another visit sends nothing.
  const settled = JSON.stringify(doc);
  await visit(laptop);
  await visit(phone);
  assert.equal(JSON.stringify(doc), settled);
});
