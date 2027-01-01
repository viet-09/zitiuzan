// v99: AI-written practice questions follow the account (issue #15), through
// the same study-state document as the clinic plan; deleting one removes it
// everywhere, and the synced payload is byte-bounded newest-first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';

const NOW = Date.parse('2026-12-28T03:00:00Z');
let current = createFakeStorage();
Object.defineProperty(globalThis, 'localStorage', { get: () => current, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: createFakeStorage(), configurable: true });

const sync = await import('../js/study-state-sync.js');
const { ADAPTERS, SYNCED_KEYS, captureChanges, applyDocument } = sync;
const { createAiPracticeStore, aiPracticeSection } = await import('../js/ai-practice.js');
const { buildExport, applyImport, undoImport } = await import('../js/data-transfer.js');
const adapter = (key) => ADAPTERS.find((entry) => entry.key === key);
const ctxFor = (storage, offset = 0) => ({
  storage,
  settings: { get: () => ({}), set: () => {} },
  adapters: ADAPTERS,
  offset,
});
const read = (storage, key) => JSON.parse(storage.getItem(key) || 'null');
const entry = (id, addedAt, extra = {}) => ({
  id,
  prompt: `疲れ（　）だ。${id}`,
  options: ['ぎみ', 'がち', 'っぽい', 'げ'],
  answerIndex: 0,
  explanationVi: 'mệt một chút',
  lessonId: 'g1d1',
  about: 'Mẫu 〜ぎみ',
  addedAt: new Date(addedAt).toISOString(),
  source: 'ai',
  ...extra,
});
const stored = (list) => createFakeStorage({ n2_ai_practice_v1: JSON.stringify(list) });

test('v99: aiPractice is a synced key', () => {
  assert.ok(SYNCED_KEYS.includes('aiPractice'));
});

test('v99: kept questions seed with their addedAt time; malformed ones are left out', () => {
  const storage = stored([
    entry('aip-new', NOW),
    entry('aip-old', NOW - 86_400_000),
    entry('aip-bad-answer', NOW, { answerIndex: 9 }),
    entry('aip-no-options', NOW, { options: 'ぎみ' }),
    { id: 'aip-no-date', prompt: 'x', options: ['a', 'b'], answerIndex: 0 },
    entry('bad id with spaces', NOW),
    'junk',
  ]);
  const items = adapter('aiPractice').readItems(ctxFor(storage));
  assert.deepEqual(Object.keys(items).sort(), ['aip-new', 'aip-old']);
  assert.equal(items['aip-new'].t, NOW);
  assert.deepEqual(items['aip-new'].v, ['疲れ（　）だ。aip-new', ['ぎみ', 'がち', 'っぽい', 'げ'], 0, 'mệt một chút', 'g1d1', 'Mẫu 〜ぎみ']);
});

test('v99: another device\'s questions and deletions apply here; older deletions do not undo newer local ones', () => {
  const storage = stored([entry('aip-mine', NOW)]);
  const practice = adapter('aiPractice');
  const changed = practice.applyItems(ctxFor(storage), {
    'aip-theirs': { t: NOW - 1000, v: ['雨（　）だ。', ['ぎみ', 'がち'], 1, 'giải thích', 'g2d1', ''] },
    // Deletion taken before the local question was kept: ignored.
    'aip-mine': { t: NOW - 1000, v: null },
    junk: { t: NOW, v: ['x', 'not-options', 0, '', '', ''] },
    broken: { t: NOW, v: 'nope' },
  });
  assert.equal(changed, true);
  const list = read(storage, 'n2_ai_practice_v1');
  assert.deepEqual(list.map((item) => item.id), ['aip-mine', 'aip-theirs']);
  assert.deepEqual(list[1], {
    id: 'aip-theirs', prompt: '雨（　）だ。', options: ['ぎみ', 'がち'], answerIndex: 1,
    explanationVi: 'giải thích', lessonId: 'g2d1', about: '',
    addedAt: new Date(NOW - 1000).toISOString(), source: 'ai',
  });
  // A newer explicit deletion (removed on the other device) clears it here;
  // since v105 a legacy v:null never deletes (it may be the window bug).
  practice.applyItems(ctxFor(storage), { 'aip-mine': { t: NOW + 1000, v: null } });
  assert.deepEqual(read(storage, 'n2_ai_practice_v1').map((item) => item.id), ['aip-mine', 'aip-theirs']);
  practice.applyItems(ctxFor(storage), { 'aip-mine': { t: NOW + 2000, v: ['__deleted__'] } });
  assert.deepEqual(read(storage, 'n2_ai_practice_v1').map((item) => item.id), ['aip-theirs']);
  // The local question is newer than the account's copy: it stays unseen, to go out next.
  const mine = practice.readItems(ctxFor(stored([entry('aip-mine', NOW)])))['aip-mine'];
  assert.equal(practice.ahead(mine, undefined), true);
  assert.equal(practice.ahead(mine, { t: NOW - 1000, v: null }), true);
  assert.equal(practice.ahead(mine, { t: NOW, v: mine.v }), false);
  assert.equal(practice.ahead(mine, { t: NOW + 1000, v: null }), true, 'v105: kept question heals a legacy tombstone');
});

test('v99: the same question kept on two devices is not duplicated', () => {
  const mine = entry('aip-mine', NOW);
  const storage = stored([mine]);
  const practice = adapter('aiPractice');
  const changed = practice.applyItems(ctxFor(storage), {
    'aip-theirs': { t: NOW - 1000, v: [mine.prompt, mine.options, 0, 'khác', 'g1d1', ''] },
  });
  assert.equal(changed, false);
  assert.deepEqual(read(storage, 'n2_ai_practice_v1').map((item) => item.id), ['aip-mine']);
  // And a local list that somehow holds it twice syncs only the newest copy.
  const items = practice.readItems(ctxFor(stored([mine, entry('aip-dupe', NOW - 1000, { prompt: mine.prompt })])));
  assert.deepEqual(Object.keys(items), ['aip-mine']);
});

test('v99: sixty maximum-size questions stay inside the 24,000-byte sync bound, newest first', () => {
  const big = (i) => entry(`aip-${i}`, NOW - i * 1000, {
    prompt: 'あ'.repeat(400),
    options: ['い'.repeat(120), 'う'.repeat(120), 'え'.repeat(120), 'お'.repeat(120)],
    explanationVi: 'か'.repeat(400),
    about: 'き'.repeat(120),
  });
  const items = adapter('aiPractice').readItems(ctxFor(stored(Array.from({ length: 60 }, (_, i) => big(i)))));
  const bytes = new TextEncoder().encode(JSON.stringify(items)).length;
  assert.ok(bytes <= 24_100, `${bytes} bytes`);
  assert.ok(items['aip-0'], 'the newest question always travels');
  assert.equal(items['aip-59'], undefined, 'the oldest maximum-size questions stay on this device');
  assert.ok(Object.keys(items).length < 60);
});

test('v99: applying a merged list keeps the newest sixty', () => {
  const storage = stored(Array.from({ length: 60 }, (_, i) => entry(`aip-${i}`, NOW - i * 1000)));
  const changed = adapter('aiPractice').applyItems(ctxFor(storage), {
    'aip-fresh': { t: NOW + 1000, v: ['新しい（　）。', ['a', 'b'], 0, '', '', ''] },
  });
  assert.equal(changed, true);
  const list = read(storage, 'n2_ai_practice_v1');
  assert.equal(list.length, 60);
  assert.equal(list[0].id, 'aip-fresh');
  assert.equal(list.some((item) => item.id === 'aip-59'), false);
});

test('v99: capture queues the key and a fresh device applies the document', () => {
  const phone = stored([entry('aip-one', NOW)]);
  const slot = { pending: {}, seen: {}, notebookRows: true, format: undefined };
  const changed = captureChanges(slot, ctxFor(phone), NOW);
  assert.ok(changed.includes('aiPractice'));
  assert.equal(slot.pending.aiPractice.s['aip-one'].t, NOW);

  const pc = createFakeStorage();
  const applied = applyDocument({ aiPractice: slot.pending.aiPractice }, { seen: {} }, ctxFor(pc));
  assert.ok(applied.includes('aiPractice'));
  assert.deepEqual(read(pc, 'n2_ai_practice_v1').map((item) => item.id), ['aip-one']);

  // Deleting it on the phone queues a tombstone for the account.
  createAiPracticeStore(phone).remove('aip-one', NOW + 1000);
  captureChanges(slot, ctxFor(phone), NOW + 1000);
  assert.deepEqual(slot.pending.aiPractice.s['aip-one'], { t: NOW + 1000, v: ['__deleted__'] });
});

test('v99: adding and removing announce a study-state change; copy no longer says device-only', () => {
  const events = [];
  globalThis.window = new EventTarget();
  globalThis.window.addEventListener('n2:study-state-changed', (event) => events.push(event.detail));
  try {
    const storage = createFakeStorage();
    const store = createAiPracticeStore(storage);
    const item = { prompt: '疲れ（　）だ。', options: ['ぎみ', 'がち', 'っぽい', 'げ'], answerIndex: 0, explanationVi: '〜ぎみ gắn sau thân động từ để nói hơi có vẻ mệt; がち là thói quen hay xảy ra nên không hợp ở đây.' };
    const kept = store.add(item, { now: NOW });
    store.add(item, { now: NOW + 1 }); // already kept: no change, no announcement
    store.remove(kept.id);
    store.remove(kept.id); // already gone
    assert.equal(events.length, 2);
    const html = aiPracticeSection([entry('aip-one', NOW)]);
    assert.match(html, /đồng bộ theo tài khoản/);
    assert.doesNotMatch(html, /chỉ nằm trên máy này|không đồng bộ/);
    assert.match(html, /không vào lịch ôn/);
  } finally {
    delete globalThis.window;
  }
});

test('v99: export/import carries kept questions, merging newest-first without duplicates', () => {
  const here = stored([entry('aip-mine', NOW)]);
  const file = buildExport(stored([entry('aip-theirs', NOW - 1000), entry('aip-dupe', NOW - 2000, { prompt: entry('x', 0).prompt.replace('x', 'aip-mine') })]));
  assert.ok(file.data.n2_ai_practice_v1, 'exported');
  applyImport(file.data, here);
  assert.deepEqual(read(here, 'n2_ai_practice_v1').map((item) => item.id), ['aip-mine', 'aip-theirs']);
  undoImport(here);
  assert.deepEqual(read(here, 'n2_ai_practice_v1').map((item) => item.id), ['aip-mine']);
});
