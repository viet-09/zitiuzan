// v105 (issue #27): a question pushed out of the 24 KB sync window must not
// be tombstoned; only a real deletion travels, as an explicit sentinel, and a
// legacy v:null tombstone never deletes a question still kept on a device.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';

const NOW = Date.parse('2027-01-01T03:00:00Z');
let current = createFakeStorage();
Object.defineProperty(globalThis, 'localStorage', { get: () => current, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: createFakeStorage(), configurable: true });

const sync = await import('../js/study-state-sync.js');
const { ADAPTERS, captureChanges, applyDocument, mergeDocs } = sync;
const { createAiPracticeStore } = await import('../js/ai-practice.js');
const adapter = ADAPTERS.find((entry) => entry.key === 'aiPractice');
const ctxFor = (storage, offset = 0) => ({
  storage, settings: { get: () => ({}), set: () => {} }, adapters: ADAPTERS, offset,
});
const read = (storage, key) => JSON.parse(storage.getItem(key) || 'null');
const big = (i, at) => ({
  id: `aip-${i}`, prompt: i + 'あ'.repeat(399),
  options: ['い'.repeat(120), 'う'.repeat(120), 'え'.repeat(120), 'お'.repeat(120)],
  answerIndex: 0, explanationVi: 'か'.repeat(400), lessonId: 'g1d1',
  about: 'き'.repeat(120), addedAt: new Date(at).toISOString(), source: 'ai',
});
const stored = (list) => createFakeStorage({ n2_ai_practice_v1: JSON.stringify(list) });

test('v105: absence from the sync window never becomes a tombstone (round trip)', () => {
  const list = Array.from({ length: 12 }, (_, i) => big(i, NOW - i * 1000));
  const phone = stored(list);
  const slot = { pending: {}, seen: {}, notebookRows: true, format: 2 };
  captureChanges(slot, ctxFor(phone), NOW);
  const sent = slot.pending.aiPractice.s;
  assert.ok(Object.keys(sent).length < 12, 'window really cuts the oldest questions');
  assert.ok(Object.values(sent).every((item) => item.v !== null), 'no tombstone from the window');

  // The merged document comes back to the device that created them.
  const doc = mergeDocs({}, slot.pending, NOW);
  applyDocument(doc, slot, ctxFor(phone));
  assert.deepEqual(read(phone, 'n2_ai_practice_v1').map((item) => item.id),
    list.map((item) => item.id), 'oldest question survives on its own device');

  // Adding a newer big question pushes another out; still no tombstone.
  createAiPracticeStore(phone).add(
    { prompt: '新'.repeat(400), options: ['a'.repeat(120), 'b'.repeat(120)], answerIndex: 0, explanationVi: 'x'.repeat(400) },
    { now: NOW + 1000 });
  captureChanges(slot, ctxFor(phone), NOW + 1000);
  const again = slot.pending.aiPractice?.s || {};
  assert.ok(Object.values(again).every((item) => item.v !== null), 'still no window tombstone');
  applyDocument(mergeDocs(doc, slot.pending, NOW + 1000), slot, ctxFor(phone));
  assert.equal(read(phone, 'n2_ai_practice_v1').length, 13);
});

test('v105: a legacy v:null tombstone does not delete, and the question heals the document', () => {
  const mine = { ...big(1, NOW - 10_000), prompt: '疲れ（　）だ。', options: ['ぎみ', 'がち'] };
  const phone = stored([mine]);
  const slot = { pending: {}, seen: {}, notebookRows: true, format: 2 };
  const infected = { aiPractice: { t: NOW, s: { 'aip-1': { t: NOW, v: null } } } };
  applyDocument(infected, slot, ctxFor(phone));
  assert.deepEqual(read(phone, 'n2_ai_practice_v1').map((item) => item.id), ['aip-1'],
    'legacy tombstone must not delete a kept question');
  captureChanges(slot, ctxFor(phone), NOW + 1000);
  const resent = slot.pending.aiPractice?.s?.['aip-1'];
  assert.ok(resent && resent.v !== null && resent.t > NOW,
    'question is re-sent newer than the legacy tombstone');
  const healed = mergeDocs(infected, slot.pending, NOW + 1000);
  assert.notEqual(healed.aiPractice.s['aip-1'].v, null);
  // addedAt on the device is untouched by the rescue stamp.
  assert.equal(read(phone, 'n2_ai_practice_v1')[0].addedAt, mine.addedAt);
});

test('v105: a real deletion travels as a sentinel and deletes on the other device', () => {
  const list = [big(1, NOW - 2000), big(2, NOW - 1000)];
  const phone = stored(list);
  const pc = stored(list);
  const slot = { pending: {}, seen: {}, notebookRows: true, format: 2 };
  captureChanges(slot, ctxFor(phone), NOW);
  slot.pending = {};
  createAiPracticeStore(phone).remove('aip-1', NOW + 5000);
  captureChanges(slot, ctxFor(phone), NOW + 5000);
  const change = slot.pending.aiPractice.s['aip-1'];
  assert.deepEqual(change.v, ['__deleted__'], 'explicit deletion sentinel, not v:null');
  applyDocument({ aiPractice: slot.pending.aiPractice }, { seen: {} }, ctxFor(pc));
  assert.deepEqual(read(pc, 'n2_ai_practice_v1').map((item) => item.id), ['aip-2']);
  // A question kept again after the deletion (newer) is not deleted by it.
  const rekept = stored([{ ...big(1, NOW + 9000) }]);
  adapter.applyItems(ctxFor(rekept), { 'aip-1': change });
  assert.deepEqual(read(rekept, 'n2_ai_practice_v1').map((item) => item.id), ['aip-1']);
});

test('v105: other tombstone adapters have no byte window cutting their lists', () => {
  for (const key of ['bookmarks', 'savedSentences', 'shadowing', 'clinicPlan']) {
    assert.equal(ADAPTERS.find((entry) => entry.key === key).tombstones, true, key);
  }
  assert.equal(adapter.tombstones, false, 'aiPractice absence is not a deletion');
});
