// v68: leech clinic definition, plan actions and suggestion priority.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CLINIC_MAX_ITEMS, CLINIC_STORAGE_KEY, applyClinicAction, clinicCandidates,
  createClinicStore, normalizeClinicPlan, visibleClinicCandidates,
} from '../js/leech-clinic.js';
import { USER_SCOPED_STORAGE_KEYS } from '../js/account-storage.js';
import { buildPetCoachState } from '../js/pet.js';
import { parseHash } from '../js/router.js';

const NOW = new Date('2026-12-21T10:00:00');
const entry = (extra = {}) => ({
  key: 'g1d1:q0', lessonId: 'g1d1', categoryId: 'grammar', learned: false, drill: 'choice',
  wrongTimes: 5, streak: 0, lastAt: NOW.getTime() - 86_400_000,
  review: { key: 'g1d1:q0', lastResult: 'wrong', dueAt: '2026-12-22T09:00:00' },
  ...extra,
});

test('v68: clinic candidates are deterministic, explained and capped', () => {
  const entries = [
    entry(),
    entry({ key: 'a', wrongTimes: 3 }),
    entry({ key: 'b', wrongTimes: 3, lastAt: NOW.getTime() - 40 * 86_400_000 }),
    entry({ key: 'c', wrongTimes: 9, learned: true }),
    entry({ key: 'd', wrongTimes: 9, drill: '' }),
    entry({ key: 'e', wrongTimes: 2 }),
    entry({ key: 'f', wrongTimes: 3, streak: 1, review: { lastResult: 'correct' } }),
    ...Array.from({ length: 6 }, (_, i) => entry({ key: `x${i}`, wrongTimes: 4 + i })),
  ];
  const candidates = clinicCandidates(entries, NOW);
  assert.equal(candidates.length, CLINIC_MAX_ITEMS);
  assert.ok(candidates.every((c) => c.reason.includes('Sai')));
  assert.ok(!candidates.some((c) => ['b', 'c', 'd', 'e', 'f'].includes(c.key)));
  assert.equal(candidates[0].wrongTimes, 9);
  const three = clinicCandidates([entry({ key: 'a', wrongTimes: 3 })], NOW);
  assert.match(three[0].reason, /Sai 3 lần/);
  assert.match(three[0].reason, /vẫn sai/);
});

test('v68: slow/shelve/hide are time-boxed, reversible and never touch the review', () => {
  const review = { key: 'g1d1:q0', dueAt: '2026-12-22T09:00:00', intervalDays: 7, fsrs: { stability: 9 } };
  const before = JSON.stringify(review);
  let plan = applyClinicAction(normalizeClinicPlan(null), { type: 'shelve', key: review.key }, NOW);
  assert.equal(JSON.stringify(review), before, 'clinic action does not mutate the FSRS record');
  assert.equal(visibleClinicCandidates([entry()], plan, NOW).length, 0);
  const later = new Date(NOW.getTime() + 15 * 86_400_000);
  assert.equal(visibleClinicCandidates([entry()], plan, later).length, 1, 'shelve expires');
  plan = applyClinicAction(plan, { type: 'keep', key: review.key }, NOW);
  assert.equal(visibleClinicCandidates([entry()], plan, NOW).length, 1, 'keep undoes shelve');
  plan = applyClinicAction(plan, { type: 'slow', key: review.key }, NOW);
  assert.equal(visibleClinicCandidates([entry()], plan, new Date(NOW.getTime() + 6 * 86_400_000)).length, 0);
  assert.equal(visibleClinicCandidates([entry()], plan, new Date(NOW.getTime() + 8 * 86_400_000)).length, 1);
  plan = applyClinicAction(plan, { type: 'hide' }, NOW);
  assert.ok(plan.hideUntil > NOW.getTime());
  plan = applyClinicAction(plan, { type: 'unhide' }, NOW);
  assert.equal(plan.hideUntil, 0);
  assert.deepEqual(normalizeClinicPlan({ items: { x: { until: 'junk', mode: 'evil' } }, hideUntil: 'x' }), { v: 1, items: {}, hideUntil: 0 });
});

test('v68: clinic plan is account-scoped and stored through its store', () => {
  assert.ok(USER_SCOPED_STORAGE_KEYS.includes(CLINIC_STORAGE_KEY));
  const map = new Map();
  const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
  const store = createClinicStore(storage);
  store.act({ type: 'shelve', key: 'g1d1:q0' }, NOW);
  assert.equal(visibleClinicCandidates([entry()], store.read(), NOW).length, 0);
});

test('v68: pet suggests clinic only after due review, and never when hidden', () => {
  const due = buildPetCoachState({ weaknessProfile: { due: 3 }, miniTest: [{ categoryId: 'grammar' }], clinic: { count: 2, hidden: false } });
  assert.equal(due.quest.route, '#/review');
  const clinic = buildPetCoachState({ clinic: { count: 2, hidden: false } });
  assert.equal(clinic.quest.route, '#/mistakes/clinic');
  assert.doesNotMatch(clinic.quest.reason, /phải|ngay lập tức|kẻo/);
  const hidden = buildPetCoachState({ clinic: { count: 2, hidden: true } });
  assert.notEqual(hidden.quest.route, '#/mistakes/clinic');
});

test('v68: route and notebook UI expose the clinic with reasons and actions', () => {
  assert.deepEqual(parseHash('#/mistakes/clinic'), { name: 'mistakes', params: ['clinic'] });
  const page = fs.readFileSync(new URL('../js/notebook-page.js', import.meta.url), 'utf8');
  assert.match(page, /data-nb-clinic/);
  assert.match(page, /Tạm gác/);
  assert.match(page, /Lịch ôn chính không đổi/);
});
