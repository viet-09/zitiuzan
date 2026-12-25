// v98: the leech-clinic plan and confusable-pair evidence follow the account
// (issue #13), through the same study-state document as bookmarks/notebook.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-25T03:00:00Z');
let current = createFakeStorage();
Object.defineProperty(globalThis, 'localStorage', { get: () => current, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: createFakeStorage(), configurable: true });

const sync = await import('../js/study-state-sync.js');
const { ADAPTERS, SYNCED_KEYS, captureChanges, applyDocument } = sync;
const adapter = (key) => ADAPTERS.find((entry) => entry.key === key);
const ctxFor = (storage, offset = 0) => ({
  storage,
  settings: { get: () => ({}), set: () => {} },
  adapters: ADAPTERS,
  offset,
});
const read = (storage, key) => JSON.parse(storage.getItem(key) || 'null');

test('v98: clinicPlan and confusableEvidence are synced keys', () => {
  assert.ok(SYNCED_KEYS.includes('clinicPlan'));
  assert.ok(SYNCED_KEYS.includes('confusableEvidence'));
});

test('v98: a clinic plan seeds with the time each action was taken, hide included', () => {
  const storage = createFakeStorage({
    n2_leech_clinic_v1: JSON.stringify({
      v: 1,
      items: {
        'g1d1:q1': { until: NOW + 7 * DAY, mode: 'slow' },
        'k2d3:q4': { until: NOW + 14 * DAY, mode: 'shelve' },
        broken: { until: 'soon', mode: 'slow' },
        odd: { until: NOW + DAY, mode: 'pause' },
      },
      hideUntil: NOW + 14 * DAY,
    }),
  });
  const items = adapter('clinicPlan').readItems(ctxFor(storage));
  assert.deepEqual([items['g1d1:q1'].t, items['g1d1:q1'].v], [NOW, [NOW + 7 * DAY, 'slow']]);
  assert.deepEqual([items['k2d3:q4'].t, items['k2d3:q4'].v], [NOW, [NOW + 14 * DAY, 'shelve']]);
  assert.deepEqual([items.__hide.t, items.__hide.v], [NOW, [NOW + 14 * DAY, 'hide']]);
  assert.equal(items.broken, undefined);
  assert.equal(items.odd, undefined);
});

test('v98: another device\'s shelve, hide and removals apply here; older ones do not undo newer local actions', () => {
  const storage = createFakeStorage({
    n2_leech_clinic_v1: JSON.stringify({
      v: 1,
      items: { 'g1d1:q1': { until: NOW + 14 * DAY, mode: 'shelve' } },
      hideUntil: 0,
    }),
  });
  const clinic = adapter('clinicPlan');
  const changed = clinic.applyItems(ctxFor(storage), {
    // Older removal of q1 (taken before the local shelve): ignored.
    'g1d1:q1': { t: NOW - DAY, v: null },
    'v2d1:q2': { t: NOW, v: [NOW + 7 * DAY, 'slow'] },
    __hide: { t: NOW, v: [NOW + 14 * DAY, 'hide'] },
    junk: { t: NOW, v: ['later', 'slow'] },
  });
  assert.equal(changed, true);
  assert.deepEqual(read(storage, 'n2_leech_clinic_v1'), {
    v: 1,
    items: {
      'g1d1:q1': { until: NOW + 14 * DAY, mode: 'shelve' },
      'v2d1:q2': { until: NOW + 7 * DAY, mode: 'slow' },
    },
    hideUntil: NOW + 14 * DAY,
  });
  // Newer removals (keep / unhide on the other device) clear them here.
  clinic.applyItems(ctxFor(storage), {
    'g1d1:q1': { t: NOW + DAY, v: null },
    __hide: { t: NOW + DAY, v: null },
  });
  assert.deepEqual(read(storage, 'n2_leech_clinic_v1'), {
    v: 1,
    items: { 'v2d1:q2': { until: NOW + 7 * DAY, mode: 'slow' } },
    hideUntil: 0,
  });
  // The local slow is newer than the account's copy: it stays unseen, to go out next.
  const mine = clinic.readItems(ctxFor(storage))['v2d1:q2'];
  assert.equal(clinic.ahead(mine, { t: NOW - DAY, v: null }), true);
  assert.equal(clinic.ahead(mine, { t: NOW, v: [NOW + 7 * DAY, 'slow'] }), false);
});

test('v98: confusable evidence seeds by day and only ever grows', () => {
  const storage = createFakeStorage({
    n2_confusable_evidence_v1: JSON.stringify({
      v: 1,
      pairs: {
        'kanji-suteru-hirou': { n: 3, lastDay: '2026-12-24' },
        broken: { n: 0, lastDay: '2026-12-24' },
        nodate: { n: 2, lastDay: 'yesterday' },
      },
    }),
  });
  const evidence = adapter('confusableEvidence');
  const items = evidence.readItems(ctxFor(storage));
  assert.deepEqual(items['kanji-suteru-hirou'].v, [3, '2026-12-24']);
  assert.ok(items['kanji-suteru-hirou'].t > Date.parse('2026-12-24T00:00:00Z'));
  assert.equal(items.broken, undefined);
  assert.equal(items.nodate, undefined);

  // The other device saw more confusions; a smaller count never shrinks ours.
  evidence.applyItems(ctxFor(storage), {
    'kanji-suteru-hirou': { t: NOW, v: [5, '2026-12-25'] },
    'grammar-a-b': { t: NOW, v: [2, '2026-12-25'] },
    junk: { t: NOW, v: ['many', '2026-12-25'] },
  });
  assert.deepEqual(read(storage, 'n2_confusable_evidence_v1').pairs, {
    'kanji-suteru-hirou': { n: 5, lastDay: '2026-12-25' },
    'grammar-a-b': { n: 2, lastDay: '2026-12-25' },
  });
  evidence.applyItems(ctxFor(storage), { 'kanji-suteru-hirou': { t: NOW + DAY, v: [4, '2026-12-25'] } });
  assert.equal(read(storage, 'n2_confusable_evidence_v1').pairs['kanji-suteru-hirou'].n, 5);
  const mine = evidence.readItems(ctxFor(storage))['kanji-suteru-hirou'];
  assert.equal(evidence.ahead(mine, { t: NOW, v: [4, '2026-12-25'] }), true);
  assert.equal(evidence.ahead(mine, { t: NOW, v: [5, '2026-12-25'] }), false);
});

test('v98: capture queues both keys and a fresh device applies the document', () => {
  const phone = createFakeStorage({
    n2_leech_clinic_v1: JSON.stringify({ v: 1, items: { 'g1d1:q1': { until: NOW + 14 * DAY, mode: 'shelve' } }, hideUntil: 0 }),
    n2_confusable_evidence_v1: JSON.stringify({ v: 1, pairs: { 'kanji-suteru-hirou': { n: 2, lastDay: '2026-12-25' } } }),
  });
  const slot = { pending: {}, seen: {}, notebookRows: true, format: undefined };
  const changed = captureChanges(slot, ctxFor(phone), NOW);
  assert.ok(changed.includes('clinicPlan'));
  assert.ok(changed.includes('confusableEvidence'));
  assert.deepEqual(slot.pending.clinicPlan.s['g1d1:q1'].v, [NOW + 14 * DAY, 'shelve']);
  assert.deepEqual(slot.pending.confusableEvidence.s['kanji-suteru-hirou'].v, [2, '2026-12-25']);

  const pc = createFakeStorage();
  const applied = applyDocument(
    { clinicPlan: slot.pending.clinicPlan, confusableEvidence: slot.pending.confusableEvidence },
    { seen: {} },
    ctxFor(pc),
  );
  assert.ok(applied.includes('clinicPlan'));
  assert.ok(applied.includes('confusableEvidence'));
  assert.deepEqual(read(pc, 'n2_leech_clinic_v1').items, { 'g1d1:q1': { until: NOW + 14 * DAY, mode: 'shelve' } });
  assert.deepEqual(read(pc, 'n2_confusable_evidence_v1').pairs, { 'kanji-suteru-hirou': { n: 2, lastDay: '2026-12-25' } });
});
