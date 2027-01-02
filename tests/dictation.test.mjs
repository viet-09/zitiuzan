// Nghe chép data (js/dictation.js): transcript lines, estimated places, records, the
// session step; and the transcript reading aids (js/transcript-tools.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createFakeStorage } from './helpers/fake-storage.mjs';

const {
  DICTATION_CAPACITY, DICTATION_STORAGE_KEY, addDictationStep, cleanLine, createDictationStore, dictationLines, dictationTurns, doneListeningLessons,
  emptyRecords, estimateBounds, findTrackBlock, lineHash, normalizeRecords, pickSessionDialogue, recordAttempt, splitSentences, trackSummary,
} = await import('../js/dictation.js');
const { lineMarkup, markKeyFor, wordRuns } = await import('../js/transcript-tools.js');
const { popoverMarkup } = await import('../js/word-lookup.js');
const { USER_SCOPED_STORAGE_KEYS } = await import('../js/account-storage.js');
const { parseListeningMarkKey } = await import('../js/mistake-notebook.js');
const { listeningBlocks } = await import('../js/book-layout.js');
const { comparableChars, readingOf } = await import('../js/jp-compare.js');

const listening = JSON.parse(fs.readFileSync(new URL('../data/book/listening.json', import.meta.url), 'utf8'));
const lessons = JSON.parse(fs.readFileSync(new URL('../data/lessons.json', import.meta.url), 'utf8'));

test('a line is cleaned of its speaker, numbering, printed notes and ※', () => {
  assert.deepEqual(cleanLine('{男|おとこ}：{大人|おとな}3{人|にん}です。'), { speaker: '男', text: '{大人|おとな}3{人|にん}です。' });
  assert.deepEqual(cleanLine('{例題|れいだい}）まち（{町|まち}）　マッチ'), { speaker: '', text: 'まち マッチ' });
  assert.deepEqual(cleanLine('①ひっこしのトラック（{引|ひ}っ{越|こ}しのトラック）'), { speaker: '', text: 'ひっこしのトラック' });
  assert.equal(cleanLine('{女|おんな}：まったく、{調子|ちょうし}がいいんだから（※）。').text, 'まったく、{調子|ちょうし}がいいんだから。');
  assert.equal(cleanLine('店員：はい。').speaker, '店員');
  // From ＊ on, the book adds the other options or an explanation that nobody says.
  assert.equal(cleanLine('①こっきょう（{国境|こっきょう}）　＊1 {皇居|こうきょ}　2 {故郷|こきょう}').text, 'こっきょう');
  assert.equal(cleanLine('{女|おんな}：それ、{預|あず}からせて。　＊{女|おんな}の{人|ひと}が{預|あず}かる。').text, 'それ、{預|あず}からせて。');
});

test('a drill line reads in furigana what it prints in kana (v113)', () => {
  let checked = 0;
  for (const [lessonId, content] of Object.entries(listening)) {
    for (const block of listeningBlocks(lessonId, content)) {
      for (const raw of block.transcript || []) {
        const drill = /^[①-⑳]\s*([^（(：{]+)（([^（）]*\{[^（）]*)）/.exec(raw);
        if (!drill) continue;
        checked += 1;
        assert.ok(comparableChars(drill[1]).join('').endsWith(comparableChars(readingOf(drill[2])).join('')), `${lessonId}: ${raw}`);
      }
    }
  }
  assert.ok(checked >= 10, String(checked));
});

test('long lines are cut at their sentence ends, short ones are kept whole', () => {
  assert.deepEqual(splitSentences('はい。そうです。'), ['はい。そうです。']);
  const long = 'きょうはとてもいいてんきですね。あしたもはれるといいですね。でもあさってはあめらしいですよ。';
  const parts = splitSentences(long);
  assert.equal(parts.length, 3);
  assert.equal(parts.join(''), long);
  // A tiny piece goes with the one before it.
  assert.deepEqual(splitSentences(`${'あ'.repeat(40)}。え？${'い'.repeat(10)}。`), [`${'あ'.repeat(40)}。え？`, `${'い'.repeat(10)}。`]);
});

test('dictation lines carry ids, speakers and their share of the track', () => {
  const lines = dictationLines(['{男|おとこ}：はい。', '（注）ちゅうい', '《ベルの音》', '{女|おんな}：そうですね、わかりました。', 'え']);
  assert.deepEqual(lines.map((line) => [line.id, line.speaker]), [['0.0', '男'], ['3.0', '女']]);
  assert.equal(lines[0].start, 0);
  assert.ok(lines[0].end > 0 && lines[0].end < lines[1].start + 1e-9);
  assert.ok(Math.abs(lines[1].end - (lines[1].end)) < 1e-9 && lines[1].end <= 1);
  assert.deepEqual(dictationLines(null), []);
});

test('every listening lesson with a transcript gives usable lines', () => {
  let tracks = 0;
  for (const [lessonId, content] of Object.entries(listening)) {
    for (const block of listeningBlocks(lessonId, content)) {
      if (!block.transcript?.length || !block.track?.src) continue;
      const lines = dictationLines(block.transcript);
      tracks += 1;
      assert.ok(lines.length, `${lessonId} ${block.track.src} has no dictation lines`);
      for (const line of lines) {
        assert.ok(!/^[\s（(]/.test(line.text), `${lessonId} ${line.id}: ${line.text}`);
        assert.doesNotMatch(line.text, /＊|どれでも|^\{質問\|しつもん\}1・/, `${lessonId} ${line.id} is printed, not said`);
        assert.ok(line.end > line.start && line.end <= 1 + 1e-9);
      }
      assert.equal(findTrackBlock(lessonId, content, block.track.src).lines.length, lines.length);
    }
  }
  assert.ok(tracks >= 90, String(tracks));
  assert.equal(findTrackBlock('l2d2', listening.l2d2, 'cd9/99.mp3'), null);
  assert.equal(findTrackBlock('l2d2', null, 'cd1/25.mp3'), null);
});

test('a line\'s estimated place is padded and clamped to the track', () => {
  const line = { start: 0.5, end: 0.6 };
  assert.deepEqual(estimateBounds(line, 100), { a: 48.8, b: 60.7 });
  assert.deepEqual(estimateBounds({ start: 0, end: 0.01 }, 10), { a: 0, b: 1 });
  assert.equal(estimateBounds(line, NaN), null);
  assert.equal(estimateBounds(line, 0), null);
  assert.equal(estimateBounds(null, 10), null);
});

test('records: best and attempts per line, per track, capped', () => {
  let records = emptyRecords();
  records = recordAttempt(records, { lessonId: 'l2d2', track: 'cd1/25.mp3', line: '1.0', score: 60 }, new Date('2026-12-01T00:00:00Z'));
  records = recordAttempt(records, { lessonId: 'l2d2', track: 'cd1/25.mp3', line: '1.0', score: 95 }, new Date('2026-12-02T00:00:00Z'));
  records = recordAttempt(records, { lessonId: 'l2d2', track: 'cd1/25.mp3', line: '2.0', score: 140 }, new Date('2026-12-03T00:00:00Z'));
  const summary = trackSummary(records, 'l2d2', 'cd1/25.mp3', 11);
  assert.deepEqual(summary.lines['1.0'], [95, 2, 95]);
  assert.deepEqual(summary.lines['2.0'], [100, 1, 100]);
  assert.equal(summary.attempts, 3);
  assert.equal(summary.best, 100);
  assert.equal(summary.average, 98);
  assert.equal(summary.tried, 2);
  assert.equal(trackSummary(records, 'l9d9', 'x').attempts, 0);
  for (let index = 0; index < DICTATION_CAPACITY + 5; index += 1) {
    records = recordAttempt(records, { lessonId: `l${index}`, track: 't', line: '0.0', score: 50 }, new Date(Date.UTC(2027, 0, 1, 0, index)));
  }
  assert.equal(Object.keys(records.items).length, DICTATION_CAPACITY);
  assert.ok(!records.items['l2d2|cd1/25.mp3'], 'the oldest track went first');
});

test('stored records are made safe to read', () => {
  assert.deepEqual(normalizeRecords(null), emptyRecords());
  assert.deepEqual(normalizeRecords({ items: 'x' }), emptyRecords());
  const safe = normalizeRecords({ items: { nobar: {}, 'a|b': { n: -3, best: 'x', t: 'bad', lines: { 'x': [1, 2, 3], '1.0': [101, 2.7, -4], '2.0': 'bad' } } } });
  assert.deepEqual(Object.keys(safe.items), ['a|b']);
  assert.deepEqual(safe.items['a|b'].lines, { '1.0': [100, 2, 0] });
  assert.equal(safe.items['a|b'].n, 0);
  assert.equal(safe.items['a|b'].t, new Date(0).toISOString());
});

test('the store is account-scoped storage and announces each attempt', () => {
  assert.ok(USER_SCOPED_STORAGE_KEYS.includes(DICTATION_STORAGE_KEY), 'preview shadows it and a sign-out clears it');
  const storage = createFakeStorage();
  const seen = [];
  const store = createDictationStore(storage, { notify: (detail) => seen.push(detail) });
  store.record({ lessonId: 'l2d2', track: 'cd1/25.mp3', line: '3.0', score: 88.6 });
  assert.equal(store.read().items['l2d2|cd1/25.mp3'].lines['3.0'][0], 89);
  assert.deepEqual(seen, [{ key: 'l2d2|cd1/25.mp3', line: '3.0', score: 89 }]);
  const broken = createDictationStore({ getItem: () => '{', setItem: () => { throw new Error('full'); } }, { notify: () => {} });
  assert.deepEqual(broken.read(), emptyRecords());
  assert.doesNotThrow(() => broken.record({ lessonId: 'a', track: 'b', line: '0.0', score: 1 }));
});

test('the session gets a 3-minute dictation step only once a listening lesson is done', () => {
  const plan = { day: '2026-12-19', minutes: 30, steps: [{ kind: 'cards', items: [] }, { kind: 'summary', title: 'Tổng kết' }] };
  assert.equal(addDictationStep(plan, { lessons, progress: {} }), plan);
  assert.deepEqual(doneListeningLessons(lessons, { l2d2: true, k1d1: true, l1d1: true }), ['l1d1', 'l2d2']);
  const withStep = addDictationStep(plan, { lessons, progress: { l1d1: true, l2d2: true } });
  assert.deepEqual(withStep.steps.map((step) => step.kind), ['cards', 'dictation', 'summary']);
  assert.equal(withStep.steps[1].minutes, 3);
  assert.ok(['l1d1', 'l2d2'].includes(withStep.steps[1].lessonId));
  assert.equal(addDictationStep(withStep, { lessons, progress: { l1d1: true } }), withStep, 'never twice');
  // The lesson dictated least recently comes first.
  const records = recordAttempt(emptyRecords(), { lessonId: 'l1d1', track: 'cd1/02.mp3', line: '0.0', score: 50 });
  assert.equal(addDictationStep(plan, { lessons, progress: { l1d1: true, l2d2: true }, records }).steps[1].lessonId, 'l2d2');
  // The same day picks the same lesson.
  const again = addDictationStep(plan, { lessons, progress: { l1d1: true, l2d2: true } });
  assert.equal(again.steps[1].lessonId, withStep.steps[1].lessonId);
});

test('the session step picks a consecutive dialogue segment, in track order', () => {
  const picked = pickSessionDialogue('l2d2', listening.l2d2, emptyRecords(), { day: '2026-12-19' });
  assert.ok(picked);
  assert.ok(picked.turns.length >= 1 && picked.turns.length <= 14);
  assert.deepEqual(picked.turns.map((turn) => turn.start), [...picked.turns.map((turn) => turn.start)].sort((a, b) => a - b));
  assert.equal(pickSessionDialogue('l2d2', {}, emptyRecords()), null);
  assert.ok(dictationTurns(['男：はい。', '女：え']).length === 2);
});

test('a listening mark names its line, and carries a fingerprint of the text', () => {
  const found = findTrackBlock('l2d2', listening.l2d2, 'cd1/25.mp3');
  const line = found.lines[2];
  const key = markKeyFor('l2d2', 'cd1/25.mp3', line);
  const parsed = parseListeningMarkKey(key);
  assert.deepEqual(parsed, { lessonId: 'l2d2', track: 'cd1/25.mp3', line: line.id, hash: lineHash(line.text) });
  assert.equal(lineHash('{窓口|まどぐち}'), lineHash('窓口'), 'the fingerprint reads the printed text');
  assert.match(lineHash('あ'), /^[0-9a-z]{6}$/);
});

test('transcript words: furigana groups and katakana words are tappable', () => {
  const runs = wordRuns('{窓口|まどぐち}でパソコンを《{買|か}う》ー');
  assert.deepEqual(runs, [
    { type: 'word', surface: '窓口', reading: 'まどぐち' },
    { type: 'text', text: 'で' },
    { type: 'word', surface: 'パソコン', reading: 'ぱそこん' },
    { type: 'text', text: 'を' },
    { type: 'word', surface: '買', reading: 'か' },
    { type: 'text', text: 'うー' },
  ]);
  const html = lineMarkup('{窓口|まどぐち}<script>');
  assert.match(html, /<button type="button" class="lp-word" data-lp-word="窓口" data-lp-reading="まどぐち"/);
  assert.match(html, /<ruby>窓口<rt>まどぐち<\/rt><\/ruby>/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(lineMarkup('パソコン'), /<ruby>/, 'katakana needs no reading above it');
  const pop = popoverMarkup({ word: '窓口', reading: 'まどぐち', explain: true });
  assert.match(pop, /data-action="explain-word" data-word="窓口" data-reading="まどぐち"/);
  assert.doesNotMatch(popoverMarkup({ word: 'パソコン', reading: 'ぱそこん' }), /explain-word|lp-pop__reading/);
});

test('reading the records is parsed once per change, so a long transcript paints quickly (v54)', () => {
  let parsed = 0;
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  };
  let records = emptyRecords();
  for (let track = 0; track < 300; track += 1) {
    for (let line = 0; line < 30; line += 1) records.items[`l${track}|cd/${track}`] ||= { t: new Date(track * 1000).toISOString(), n: 30, best: 70, lines: {} };
    for (let line = 0; line < 30; line += 1) records.items[`l${track}|cd/${track}`].lines[`${line}.0`] = [70, 1, 70];
  }
  storage.setItem(DICTATION_STORAGE_KEY, JSON.stringify(records));
  const realParse = JSON.parse;
  JSON.parse = (...args) => { parsed += 1; return realParse(...args); };
  try {
    const store = createDictationStore(storage, { notify: () => {} });
    // The first read pays the one-off parse + deep-freeze; the paint path this
    // guards is the steady state after it. A single wall-clock batch on a shared
    // CI runner mostly measures scheduler contention (89 ms observed for work
    // that takes ~0.3 ms idle), so time several batches and judge the best one
    // against the same 60 ms budget: a regression that re-parsed or rescanned
    // the records on every read would slow every batch, best included.
    const batch = () => {
      const started = performance.now();
      let best = 0;
      for (let i = 0; i < 80; i += 1) best += trackSummary(store.read(), 'l5', 'cd/5').best;
      assert.equal(best, 80 * 70);
      return performance.now() - started;
    };
    batch(); // warm-up: the one-off parse happens here
    const fastest = Math.min(...Array.from({ length: 7 }, batch));
    assert.equal(parsed, 1, 'parsed once for 80 reads');
    assert.ok(fastest < 60, `80 summaries took ${fastest.toFixed(1)} ms (best of 7 batches)`);
    // Relative lock, machine-speed independent: summarising from the parsed
    // records must stay far cheaper than re-parsing the stored payload per read.
    const raw = values.get(DICTATION_STORAGE_KEY);
    const reparse = () => {
      const started = performance.now();
      for (let i = 0; i < 80; i += 1) realParse(raw);
      return performance.now() - started;
    };
    const reparseFastest = Math.min(reparse(), reparse(), reparse());
    assert.ok(fastest < reparseFastest / 4,
      `80 summaries ${fastest.toFixed(1)} ms vs 80 re-parses ${reparseFastest.toFixed(1)} ms`);
    assert.equal(store.read(), store.read(), 'the same object while nothing changed');
    store.record({ lessonId: 'l5', track: 'cd/5', line: '0.0', score: 95 });
    assert.equal(trackSummary(store.read(), 'l5', 'cd/5').lines['0.0'][0], 95, 'a change is read again');
    // What is read is shared, so it cannot be changed by a caller.
    assert.throws(() => { store.read().items['l5|cd/5'].best = 1; }, TypeError);
    assert.throws(() => { store.read().items['l5|cd/5'].lines['0.0'][0] = 1; }, TypeError);
    assert.equal(trackSummary(store.read(), 'l5', 'cd/5').best, 95);
  } finally {
    JSON.parse = realParse;
  }
});

// --- v113: where the recording says each line -----------------------------------------------

test('a line plays where the recording says it, a turn from its first sentence to its last (v113)', () => {
  // Tenths of a second: a turn of two sentences, then a line after a long pause for answering.
  const timing = { d: 300, t: [50, 62, 65, 90, 200, 210] };
  const line = { at: 2, start: 0.5, end: 1 };
  assert.deepEqual(estimateBounds(line, 30, { timing }), { a: 19.7, b: 21.4 });
  assert.deepEqual(estimateBounds({ at: 0, parts: ['', ''], start: 0, end: 0.5 }, 30, { timing }), { a: 4.7, b: 9.4 });
  // A recording of another length than the one measured, or a line from before this version: the old estimate.
  assert.deepEqual(estimateBounds(line, 40, { timing }), estimateBounds(line, 40));
  assert.deepEqual(estimateBounds({ start: 0.5, end: 1 }, 30, { timing }), estimateBounds({ start: 0.5, end: 1 }, 30));
  assert.deepEqual(estimateBounds({ ...line, at: 9 }, 30, { timing }), estimateBounds(line, 30));
});

test('every sentence of every transcript has a measured place, for the text as it stands (v113)', () => {
  const file = new URL('../data/book/listening.timings.json', import.meta.url);
  const { tracks } = JSON.parse(fs.readFileSync(file, 'utf8'));
  const seen = [];
  for (const [lessonId, content] of Object.entries(listening)) {
    for (const block of listeningBlocks(lessonId, content)) {
      const src = block.track?.src;
      const turns = dictationTurns(block.transcript);
      if (!src || !turns.length) continue;
      seen.push(src);
      const texts = turns.flatMap((turn) => turn.parts.map((part) => part.text));
      const { d, h, t } = tracks[src];
      assert.equal(h, lineHash(texts.join('\n')), `${src}: its text changed, run scripts/align-listening-lines.py again`);
      assert.equal(t.length, texts.length * 2, src);
      t.forEach((at, index) => assert.ok(Number.isInteger(at) && at <= d && (index % 2 ? at > t[index - 1] : at >= (t[index - 1] ?? 0)), `${src} ${index}: ${at}`));
      // The numbering the places rely on is the same for lines and for turns.
      for (const line of dictationLines(block.transcript)) assert.equal(texts[line.at], line.text);
      for (const turn of turns) assert.equal(texts[turn.at], turn.parts[0].text);
    }
  }
  assert.deepEqual(Object.keys(tracks).sort(), seen.sort());
  assert.ok(fs.statSync(file).size < 20_000);
});

test('the measured places load once, and a failed load leaves the old estimate (v54)', async () => {
  const { TIMINGS_URL, loadTrackTimings, trackTiming } = await import('../js/dictation.js');
  const source = (await import('node:fs')).readFileSync(new URL('../js/dictation.js', import.meta.url), 'utf8');
  assert.ok(source.includes(`fetch('${TIMINGS_URL}')`), 'the literal path is the constant');
  let calls = 0;
  const failing = () => { calls += 1; return Promise.reject(new TypeError('offline')); };
  assert.equal(await loadTrackTimings({ fetchImpl: failing }), null);
  assert.equal(trackTiming('cd1/25.mp3'), null);
  const ok = () => { calls += 1; return Promise.resolve({ ok: true, json: async () => ({ tracks: { 'cd1/25.mp3': { d: 714, t: [5, 18] }, 'cd1/26.mp3': { d: 714, s: [[5, 18]] } } }) }); };
  await loadTrackTimings({ fetchImpl: ok });
  await loadTrackTimings({ fetchImpl: ok });
  assert.equal(calls, 2, 'tried again after the failure, then kept');
  assert.deepEqual(trackTiming('cd1/25.mp3').t, [5, 18]);
  assert.equal(trackTiming('cd1/26.mp3'), null, 'a file from before v113, still in a cache, is not used');
});
