// v110 prep (J–N): stats labels/folding, offline fallback, whole-lesson audio,
// transcript highlight bounds, kanji/vocab explanations, timed reading, feedback cap.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const { buildAnswerExplanation, renderAnswerExplanation } = await import('../js/answer-explanation.js');
const { transcriptBounds } = await import('../js/dictation.js');
const { downloadAudioSet } = await import('../js/audio-cache.js');
const { readingBlocks, timedReadingChars, isTimedReadingPassage, timedReadingSpeed } = await import('../js/book-layout.js');

test('J: technical stats fold away and accuracy labels name what they measure', () => {
  const stats = read('js/stats-page.js');
  assert.match(stats, /<details class="stats-technical">\s*<summary>Chi tiết kỹ thuật học tập<\/summary>/);
  assert.doesNotMatch(stats, /<details class="stats-technical" open/);
  assert.match(stats, /Tỉ lệ đúng <span class="stats-section__sub">theo tuần<\/span>/);
  assert.doesNotMatch(read('js/dashboard.js'), /Độ chính xác gần đây/);
  assert.doesNotMatch(read('js/review.js'), /Độ chính xác hiện tại/);
  assert.match(read('js/dashboard.js'), /Chỉ số sẵn sàng ước tính/);
  assert.match(read('js/review.js'), /Chỉ số sẵn sàng ước tính/);
  // Formula untouched: weights stay where they were.
  assert.match(read('js/readiness.js'), /SIGNAL_WEIGHTS = Object\.freeze\(\{ mock: 0\.4, accuracy: 0\.25, retention: 0\.2, coverage: 0\.15 \}\)/);
});

test('J: offline.html is precached, pinged before reload, and booted app wins', () => {
  const sw = read('sw.js');
  assert.match(sw, /'\.\/offline\.html'/);
  assert.match(sw, /caches\.match\('\.\/index\.html'\)\.then\(\(cached\) => cached \|\| caches\.match\('\.\/offline\.html'\)\)/);
  const offline = read('offline.html');
  assert.match(offline, /Bạn đang ngoại tuyến/);
  assert.match(read('js/boot.js'), /fetch\('\.\/manifest\.webmanifest', \{ method: 'HEAD', cache: 'no-store' \}\)/, 'a GET would be answered from the cache of sw.js');
  assert.match(read('js/boot.js'), /if \(response\.ok\) location\.reload\(\)/);
  assert.doesNotMatch(offline, /setInterval\([^)]*reload/);
  const version = sw.match(/CACHE_NAME = 'n2-journal-v(\d+)'/)[1];
  assert.deepEqual([...offline.matchAll(/\?v=(\d+)/g)].map((stamp) => stamp[1]), [version, version], 'offline, only the files of this version are in the cache');
  assert.match(read('scripts/bump-version.mjs'), /'offline\.html'/, 'a release stamps it too');
});

test('v113: a timed read that was a mis-tap shows no speed', () => {
  assert.equal(timedReadingSpeed(358, 2), null, 'the report: 10 740 characters a minute');
  assert.equal(timedReadingSpeed(307, 14), null, 'under 15 seconds');
  assert.equal(timedReadingSpeed(1131, 30), null, '2 262 a minute');
  assert.equal(timedReadingSpeed(375, 15), 1500, 'both limits themselves are allowed');
  assert.equal(timedReadingSpeed(450, 60), 450);
  const lesson = read('js/lesson.js');
  assert.match(lesson, /timedReadingSpeed\(chars, seconds\)/);
  assert.match(lesson, /có vẻ bấm nhầm nên chưa tính tốc độ/);
});

test('K: one controller downloads the whole lesson sequentially, skipping cached, surviving failures', async () => {
  const order = [];
  const progress = [];
  const result = await downloadAudioSet(['a', 'b', 'c', 'b'], {
    status: async (url) => ({ state: url === 'a' ? 'cached' : 'missing', bytes: url === 'a' ? 10 : 0 }),
    download: async (url) => { order.push(url); if (url === 'c') throw new Error('offline'); return { bytes: 20 }; },
    onProgress: (done, total) => progress.push(`${done}/${total}`),
  });
  assert.deepEqual(order, ['b', 'c']);
  assert.deepEqual(progress, ['1/3', '2/3', '3/3']);
  assert.deepEqual(result, { total: 3, cached: 1, downloaded: 1, failed: 1, bytes: 30 });
  assert.match(read('js/lesson.js'), /data-lesson-audio-all/);
  assert.match(read('js/lesson.js'), /Tải cả bài nghe để nghe ngoại tuyến/);
  assert.match(read('js/listening-practice.js'), /attachAudioSetController/);
});

test('K: transcript bounds are monotonic with confidence and a safe fallback', () => {
  const lines = [
    { id: '0.0', text: 'あ'.repeat(20), start: 0, end: 0.5 },
    { id: '1.0', text: 'い'.repeat(20), start: 0.5, end: 1 },
  ];
  const bounds = transcriptBounds(lines.map((line, at) => ({ ...line, at })), 20, { timing: { d: 200, t: [10, 80, 120, 190] } });
  // v113: measured line by line, so the highlight no longer guesses.
  assert.deepEqual(bounds, [{ id: '0.0', a: 1, b: 12, confidence: 'high' }, { id: '1.0', a: 12, b: 20, confidence: 'high' }]);
  const plain = transcriptBounds(lines, 20);
  assert.ok(plain[0].b <= plain[1].a);
  assert.equal(plain[0].confidence, 'medium');
  assert.deepEqual(transcriptBounds(lines, NaN), []);
  assert.deepEqual(transcriptBounds([], 20), []);
  assert.deepEqual(transcriptBounds([{ id: 'x', text: '', start: 0, end: 1 }], 20), []);
  const practice = read('js/listening-practice.js');
  assert.match(practice, /is-current/);
  assert.match(practice, /ước lượng/);
  assert.match(practice, /độ tin cậy/);
});

test('L: kanji/vocab meaning is not passed as explanation; extra content gets Phân biệt/Ghi nhớ', () => {
  assert.doesNotMatch(read('js/kanji-drills.js'), /explanation: meaning/);
  assert.doesNotMatch(read('js/vocab-drills.js'), /explanation: meaningText\(word\)/);
  const bare = buildAnswerExplanation({
    isCorrect: false, categoryId: 'vocabulary', prompt: '家賃', options: ['tiền thuê nhà', 'tiền điện'],
    correctAnswer: 'tiền thuê nhà', chosenAnswer: 'tiền điện',
    knowledge: { type: 'vocabulary', title: '家賃', reading: 'やちん', meaningVi: 'tiền thuê nhà' },
  });
  // Book derived gloss stays ready (v97 no-AI guarantee), labelled Ghi nhớ.
  assert.equal(bare.hasReadyExplanation, true);
  assert.match(renderAnswerExplanation({ isCorrect: false, categoryId: 'vocabulary', prompt: '家賃', options: ['tiền thuê nhà', 'tiền điện'], correctAnswer: 'tiền thuê nhà', chosenAnswer: 'tiền điện', knowledge: bare.knowledge }), /Ghi nhớ/);
  const html = renderAnswerExplanation({
    isCorrect: false, categoryId: 'vocabulary', questionId: 'v1d1:q0', manualTutor: true,
    prompt: '家賃', options: ['tiền thuê nhà', 'tiền điện'], correctAnswer: 'tiền thuê nhà', chosenAnswer: 'tiền điện',
  });
  assert.match(html, /data-report="v1d1:q0"/);
  assert.doesNotMatch(html, /data-answer-explanation-ai/);
  const distinguish = renderAnswerExplanation({
    isCorrect: false, categoryId: 'kanji', prompt: '為替', options: ['かわせ', 'かえ'],
    correctAnswer: 'かわせ', chosenAnswer: 'かえ', whyChosenWrong: 'かえ là cách đọc của 替える trong ngữ cảnh khác.',
  });
  assert.match(distinguish, /<p class="answer-explanation__label">Phân biệt<\/p>/);
  const remember = renderAnswerExplanation({
    isCorrect: false, categoryId: 'vocabulary', prompt: '家賃', options: ['tiền thuê nhà', 'tiền điện'],
    correctAnswer: 'tiền thuê nhà', chosenAnswer: 'tiền điện', explanation: '家賃 đi với 払う khi nói trả tiền thuê.',
  });
  assert.match(remember, /<p class="answer-explanation__label">Ghi nhớ<\/p>/);
  // Manual tutor buttons in drills stay.
  assert.match(read('js/kanji-drills.js'), /kq-tutor/);
  assert.match(read('js/vocab-drills.js'), /tutorLinkMarkup/);
});

test('M: timed reading only for 50+ certain long passages, never recording review', () => {
  assert.equal(timedReadingChars('{漢字|かんじ} を 読む。'), 6);
  assert.equal(isTimedReadingPassage({ text: 'あ'.repeat(299) }), false);
  assert.equal(isTimedReadingPassage({ text: 'あ'.repeat(300) }), true);
  assert.equal(isTimedReadingPassage({ text: `（注）${'あ'.repeat(400)}` }), false);
  const reading = JSON.parse(read('data/book/reading.json'));
  let eligible = 0;
  for (const [lessonId, content] of Object.entries(reading)) {
    for (const block of readingBlocks(lessonId, content)) {
      eligible += block.passages.filter(isTimedReadingPassage).length;
    }
  }
  assert.ok(eligible >= 50, `${eligible} timed-reading passages`);
  const lesson = read('js/lesson.js');
  assert.match(lesson, /data-action="timed-reading"/);
  assert.match(lesson, /Đọc tính giờ/);
  const handler = lesson.slice(lesson.indexOf("action === 'timed-reading'"), lesson.indexOf("action === 'timed-reading'") + 900);
  assert.doesNotMatch(handler, /recordReview|FSRS|recordPetMemory|toggleLessonCompletion/);
});

test('N: feedback cap 20 rolling 24h in migration, rollback, schema, verify and client copy', () => {
  const migration = read('supabase/migrations/20270101120000_feedback_rate_limit.sql');
  assert.match(migration, /create index if not exists app_feedback_user_created_idx on public\.app_feedback \(user_id, created_at desc\)/);
  assert.match(migration, /interval '24 hours'/);
  assert.match(migration, />= 20/);
  assert.match(migration, /feedback_rate_limited/);
  assert.match(migration, /pg_advisory_xact_lock/);
  assert.match(read('supabase/rollback/20270101_feedback_rate_limit.sql'), /drop trigger if exists app_feedback_rate_limit/);
  assert.match(read('supabase/schema.sql'), /app_feedback_rate_limit/);
  assert.match(read('scripts/verify-schema.mjs'), /has_feedback_rate_limit/);
  const notices = read('js/notices.js');
  assert.match(notices, /tối đa 20 góp ý trong 24 giờ/);
  assert.match(notices, /feedback_rate_limited/);
  assert.match(notices, /Bạn đã gửi 20 góp ý trong 24 giờ qua/);
  assert.match(read('tests/migration-order.test.mjs'), /20270101120000_feedback_rate_limit\.sql/);
});
