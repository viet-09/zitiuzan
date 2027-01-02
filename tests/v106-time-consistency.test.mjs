// v106 (prep): clinicPlan clock-offset handling like the other adapters, and
// the streak-day boundary shown in local time outside Asia/Tokyo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = Date.parse('2027-01-01T03:00:00Z');
let current = createFakeStorage();
Object.defineProperty(globalThis, 'localStorage', { get: () => current, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: createFakeStorage(), configurable: true });

const sync = await import('../js/study-state-sync.js');
const { ADAPTERS, captureChanges } = sync;
const clinic = ADAPTERS.find((entry) => entry.key === 'clinicPlan');
const ctxFor = (storage, offset = 0) => ({
  storage,
  settings: { get: () => ({}), set: () => {} },
  adapters: ADAPTERS,
  offset,
});
const readPlan = (storage) => JSON.parse(storage.getItem('n2_leech_clinic_v1') || 'null');
const planStorage = (plan) => createFakeStorage({ n2_leech_clinic_v1: JSON.stringify(plan) });

// offset = server clock minus this device's clock. Document times (item.t and
// until/hideUntil) live on the server clock; the stored plan lives on this
// device's clock, so applying subtracts ctx.offset, like notebook/dictation.

test('v106: clinic apply subtracts a +2h offset from item.t, until and hideUntil', () => {
  const offset = 2 * HOUR;
  const storage = planStorage({
    v: 1,
    items: { 'g1d1:q1': { until: NOW + 14 * DAY, mode: 'shelve' } }, // local t = NOW
    hideUntil: 0,
  });
  // Another device acted 1h later (real time): document t/until are server-clock.
  const changed = clinic.applyItems(ctxFor(storage, offset), {
    'g1d1:q1': { t: NOW + HOUR + offset, v: [NOW + HOUR + 7 * DAY + offset, 'slow'] },
    __hide: { t: NOW + HOUR + offset, v: [NOW + HOUR + 14 * DAY + offset, 'hide'] },
  });
  assert.equal(changed, true);
  assert.deepEqual(readPlan(storage), {
    v: 1,
    items: { 'g1d1:q1': { until: NOW + HOUR + 7 * DAY, mode: 'slow' } },
    hideUntil: NOW + HOUR + 14 * DAY,
  });
});

test('v106: with a +2h offset an older document item does not undo a newer local action', () => {
  const offset = 2 * HOUR;
  const storage = planStorage({
    v: 1,
    // Local action at NOW+2.5h (shelve); the document removal is from NOW+1h
    // real time, but its server-clock t (NOW+3h) looks newer without the offset.
    items: { 'g1d1:q1': { until: NOW + 2.5 * HOUR + 14 * DAY, mode: 'shelve' } },
    hideUntil: NOW + 2.5 * HOUR + 14 * DAY,
  });
  const changed = clinic.applyItems(ctxFor(storage, offset), {
    'g1d1:q1': { t: NOW + HOUR + offset, v: null },
    __hide: { t: NOW + HOUR + offset, v: null },
  });
  assert.equal(changed, false);
  assert.equal(readPlan(storage).items['g1d1:q1'].mode, 'shelve');
  assert.equal(readPlan(storage).hideUntil, NOW + 2.5 * HOUR + 14 * DAY);
});

test('v106: clinic apply subtracts a -2h offset, so a newer item is not ignored', () => {
  const offset = -2 * HOUR;
  const storage = planStorage({
    v: 1,
    items: { 'g1d1:q1': { until: NOW + 14 * DAY, mode: 'shelve' } }, // local t = NOW
    hideUntil: 0,
  });
  // Acted 1h later in real time; server-clock t (NOW-1h) looks older locally.
  const changed = clinic.applyItems(ctxFor(storage, offset), {
    'g1d1:q1': { t: NOW + HOUR + offset, v: [NOW + HOUR + 7 * DAY + offset, 'slow'] },
    __hide: { t: NOW + HOUR + offset, v: [NOW + HOUR + 14 * DAY + offset, 'hide'] },
  });
  assert.equal(changed, true);
  assert.deepEqual(readPlan(storage), {
    v: 1,
    items: { 'g1d1:q1': { until: NOW + HOUR + 7 * DAY, mode: 'slow' } },
    hideUntil: NOW + HOUR + 14 * DAY,
  });
  // And a genuinely newer removal (real NOW+2h) still clears both.
  clinic.applyItems(ctxFor(storage, offset), {
    'g1d1:q1': { t: NOW + 2 * HOUR + offset, v: null },
    __hide: { t: NOW + 2 * HOUR + offset, v: null },
  });
  assert.deepEqual(readPlan(storage), { v: 1, items: {}, hideUntil: 0 });
});

test('v106: clinic round-trip between oppositely skewed devices does not drift until', () => {
  const a = planStorage({
    v: 1,
    items: { 'g1d1:q1': { until: NOW + 7 * DAY, mode: 'slow' } },
    hideUntil: NOW + 14 * DAY,
  });
  const slotA = { pending: {}, seen: {} };
  captureChanges(slotA, ctxFor(a, 2 * HOUR), NOW + 2 * HOUR);
  const doc = slotA.pending.clinicPlan;
  assert.equal(doc.s['g1d1:q1'].t, NOW + 2 * HOUR, 'item.t on the server clock');
  assert.deepEqual(doc.s['g1d1:q1'].v, [NOW + 7 * DAY + 2 * HOUR, 'slow'], 'until on the server clock');
  assert.deepEqual(doc.s.__hide.v, [NOW + 14 * DAY + 2 * HOUR, 'hide']);

  // Device B's clock runs 4h ahead of A's (offset -2h against the same server).
  const b = createFakeStorage();
  clinic.applyItems(ctxFor(b, -2 * HOUR), doc.s);
  assert.deepEqual(readPlan(b), {
    v: 1,
    items: { 'g1d1:q1': { until: NOW + 7 * DAY + 4 * HOUR, mode: 'slow' } },
    hideUntil: NOW + 14 * DAY + 4 * HOUR,
  });

  // B sends it back; A gets exactly its own plan again, no drift.
  const slotB = { pending: {}, seen: {} };
  captureChanges(slotB, ctxFor(b, -2 * HOUR), NOW + 2 * HOUR);
  assert.deepEqual(slotB.pending.clinicPlan.s['g1d1:q1'].v, doc.s['g1d1:q1'].v);
  const a2 = createFakeStorage();
  clinic.applyItems(ctxFor(a2, 2 * HOUR), slotB.pending.clinicPlan.s);
  assert.deepEqual(readPlan(a2), readPlan(a));
});

test('v106: clinic ahead() compares on the same clock', () => {
  const mine = { t: NOW, v: [NOW + 7 * DAY, 'slow'] };
  // Their document t is 1h ahead on paper, but with offset +2h it is 1h older.
  assert.equal(clinic.ahead(mine, { t: NOW + HOUR, v: null }, { offset: 2 * HOUR }), true);
  assert.equal(clinic.ahead(mine, { t: NOW + HOUR, v: null }, { offset: 0 }), false);
  assert.equal(clinic.ahead(mine, { t: NOW - HOUR, v: null }, { offset: -2 * HOUR }), false);
  assert.equal(clinic.ahead(mine, null, { offset: 2 * HOUR }), true);
});

const { streakBoundaryText, streakStatMarkup, streakView, statusFromServer } = await import('../js/streak.js');
const { profileStreakMarkup } = await import('../js/streak-view.js');

test('v106: streak boundary copy names the local time the Tokyo day starts', () => {
  const now = new Date(NOW); // 2027-01-01 12:00 Tokyo
  const boundary = (timeZone) => streakBoundaryText({ timeZone: 'Asia/Tokyo' }, { now, timeZone });
  assert.match(boundary('Asia/Ho_Chi_Minh'), /22:00/);
  assert.match(boundary('Asia/Ho_Chi_Minh'), /Tokyo/);
  assert.equal(boundary('Asia/Tokyo'), '');
  assert.equal(boundary('Asia/Seoul'), '', 'same offset as Tokyo: no extra line');
  assert.match(boundary('Asia/Kolkata'), /20:30/);
  assert.match(boundary('America/Los_Angeles'), /07:00/);
  assert.match(boundary('Australia/Sydney'), /02:00/);
  assert.match(boundary('Europe/London'), /15:00/);
});

test('v114: no boundary line when the account counts on this device\'s clock, or before its status is known', () => {
  const options = { now: new Date(NOW), timeZone: 'Asia/Ho_Chi_Minh' };
  assert.equal(streakBoundaryText({ timeZone: 'Asia/Saigon' }, options), '', 'two names of one zone');
  assert.equal(streakBoundaryText({}, options), '');
  assert.equal(streakBoundaryText({ timeZone: 'Asia/Saigon' }, { ...options, timeZone: 'Asia/Tokyo' }),
    'Ngày chuỗi học theo múi giờ đã lưu trên tài khoản — ngày mới bắt đầu lúc 02:00 giờ trên máy này.');
});

test('v106: streak cards show the boundary only for account streaks outside Tokyo', () => {
  const now = new Date(NOW);
  const status = statusFromServer({
    streak: 5, last_study_date: '2027-01-01', covered_through: '2027-01-01', freezes: 1,
    freeze_progress: 3, freeze_used_on: null, today: '2027-01-01', studied_today: true,
    goal_met_today: false, daily_goal_unit: 'minutes', daily_goal_value: 20,
  }, { userId: 'u1', fetchedAt: now });
  const view = streakView({ status, ownerId: 'u1', now });
  assert.match(streakStatMarkup(view, { now, timeZone: 'Asia/Ho_Chi_Minh' }), /22:00/);
  assert.doesNotMatch(streakStatMarkup(view, { now, timeZone: 'Asia/Tokyo' }), /giờ trên máy/);
  const device = streakView({ status: null, ownerId: '', deviceStreak: 3, now });
  assert.doesNotMatch(streakStatMarkup(device, { now, timeZone: 'Asia/Ho_Chi_Minh' }), /22:00/,
    'device streak follows local days, no Tokyo boundary');
  assert.match(profileStreakMarkup(view, { now, timeZone: 'Asia/Ho_Chi_Minh' }), /22:00/);
  assert.doesNotMatch(profileStreakMarkup(view, { now, timeZone: 'Asia/Tokyo' }), /giờ trên máy/);
});
