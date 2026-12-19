// v54 review of the study state sync: Nghe chép records follow the learner to their other
// devices (per track: best score, attempts and when it was last practised), and the study
// time a device had not sent yet survives a session that ends on its own (an expired or
// revoked sign-in): it waits with the other offline queues and goes out when its owner
// signs back in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';
import { createFakeSupabase, sessionFor, setOnline } from './helpers/fake-supabase.mjs';

const USER = { id: 'learner-a', email: 'a@example.test', user_metadata: {}, app_metadata: {} };
const OTHER = { id: 'learner-b', email: 'b@example.test', user_metadata: {}, app_metadata: {} };
const deviceStorage = (user = USER, extra = {}) => createFakeStorage({
  n2_sb_session: JSON.stringify(sessionFor(user)),
  n2_storage_owner_v1: user.id,
  ...extra,
});
let current = deviceStorage();
Object.defineProperty(globalThis, 'localStorage', { get: () => current, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: createFakeStorage(), configurable: true });
const server = createFakeSupabase();
globalThis.fetch = server.fetch;
setOnline(true);

const sync = await import('../js/study-state-sync.js');
const accountStorage = await import('../js/account-storage.js');
const { STUDY_STATE_STORAGE_KEY, clearUserScopedStorage, claimUserScopedStorage } = accountStorage;
const dictation = await import('../js/dictation.js');
const { createActivityLog } = await import('../js/activity-log.js');
const { dayKey } = await import('../js/local-days.js');
const { getSettings } = await import('../js/store.js');
const { captureChanges, applyDocument, ADAPTERS, mergeDocs } = sync;

const remote = { doc: {}, rows: new Map(), missing: false, requests: [], skew: 0 };
const serverNow = () => Date.now() + remote.skew;
server.rpc.merge_study_state = async ({ body }, json) => {
  remote.requests.push(body?.p_changes);
  remote.doc = mergeDocs(remote.doc, body?.p_changes || {}, serverNow());
  return json({ doc: remote.doc, now: serverNow() });
};
server.rpc.merge_activity_days = async ({ body }, json) => {
  if (remote.missing) return json({ code: 'PGRST202', message: 'Could not find the function public.merge_activity_days' }, 404);
  for (const [day, { t, v }] of Object.entries(body.p_days)) {
    const key = `${body.p_log}|${day}`;
    const stored = remote.rows.get(key);
    if (!stored || t > stored.t) remote.rows.set(key, { log_id: body.p_log, day, t, data: v });
  }
  return json({ now: Date.now() });
};
server.tables.user_activity_days = async ({ query }, json) => {
  if (remote.missing) return json({ code: '42P01', message: 'relation "public.user_activity_days" does not exist' }, 404);
  const since = (query.get('day') || '').replace(/^gte\./, '');
  return json([...remote.rows.values()].filter((row) => row.day >= since).map(({ log_id, day, data }) => ({ log_id, day, data })));
};
const reset = () => { Object.assign(remote, { doc: {}, rows: new Map(), missing: false, requests: [], skew: 0 }); setOnline(true); };

function device(storage) {
  current = storage;
  const log = createActivityLog(storage, { notify: () => {} });
  sync.resetStudyStateSync({ storage, activityLog: log });
  return { storage, log };
}
const json = (storage, key, fallback = null) => JSON.parse(storage.getItem(key) || 'null') ?? fallback;
const DICT = dictation.DICTATION_STORAGE_KEY;
const records = (storage) => dictation.normalizeRecords(json(storage, DICT));
const record = (storage, attempt, at) => {
  storage.setItem(DICT, JSON.stringify(dictation.recordAttempt(json(storage, DICT), attempt, at)));
};
const ctxFor = (storage, offset = 0) => ({ storage, settings: { get: getSettings, set: () => {} }, adapters: ADAPTERS, offset });

// --- Nghe chép records ------------------------------------------------------------------------

test('the dictation key mirrors js/dictation.js (the sync module does not load the scorer)', () => {
  assert.ok(sync.SYNCED_KEYS.includes('dictation'));
  assert.equal(sync.DICTATION_SYNC_KEYS.storage, dictation.DICTATION_STORAGE_KEY);
  assert.equal(sync.DICTATION_SYNC_KEYS.event, dictation.DICTATION_CHANGED_EVENT);
  assert.equal(sync.DICTATION_SYNC_KEYS.capacity, dictation.DICTATION_CAPACITY);
});

test('a track practised on this device goes out as [best, attempts] at the time it was practised', () => {
  const storage = createFakeStorage();
  const at = new Date('2026-12-18T09:00:00Z');
  record(storage, { lessonId: 'l2d2', track: 'cd1/24.mp3', line: '1.0', score: 60 }, at);
  record(storage, { lessonId: 'l2d2', track: 'cd1/24.mp3', line: '2.0', score: 95 }, new Date(at.getTime() + 60_000));
  const slot = { pending: {}, seen: {}, format: sync.SLOT_FORMAT };
  // First sight: what the device holds is seeded with its own times.
  captureChanges(slot, ctxFor(storage, 5_000), 1_800_000_000_000);
  assert.deepEqual(slot.pending.dictation.s['l2d2|cd1/24.mp3'], { t: at.getTime() + 60_000 + 5_000, v: [95, 2] });
  // Nothing new: nothing pending again.
  slot.pending = {};
  captureChanges(slot, ctxFor(storage, 5_000), 1_800_000_000_000);
  assert.equal(slot.pending.dictation, undefined);
});

test('a track from another device is laid over this one: best and attempts never go down, lines stay', () => {
  const storage = createFakeStorage();
  record(storage, { lessonId: 'l2d2', track: 'cd1/24.mp3', line: '1.0', score: 80 }, new Date('2026-12-17T09:00:00Z'));
  const slot = { pending: {}, seen: {}, format: sync.SLOT_FORMAT };
  const changed = applyDocument({ dictation: { t: 10, s: {
    'l2d2|cd1/24.mp3': { t: Date.parse('2026-12-18T09:00:00Z'), v: [70, 5] },
    'l3d1|cd1/30.mp3': { t: Date.parse('2026-12-18T10:00:00Z'), v: [100, 1] },
    'l3d1|bad': { t: 5, v: 'junk' },
  } } }, slot, ctxFor(storage));
  assert.deepEqual(changed, ['dictation']);
  const items = records(storage).items;
  assert.deepEqual([items['l2d2|cd1/24.mp3'].best, items['l2d2|cd1/24.mp3'].n, items['l2d2|cd1/24.mp3'].t], [80, 5, '2026-12-18T09:00:00.000Z']);
  assert.deepEqual(items['l2d2|cd1/24.mp3'].lines['1.0'], [80, 1, 80], 'the per-line record of this device is kept');
  assert.deepEqual([items['l3d1|cd1/30.mp3'].best, items['l3d1|cd1/30.mp3'].n], [100, 1]);
  assert.equal(items['l3d1|bad'], undefined, 'a malformed value is not written');
  // What was applied is not sent back as an edit of this device.
  slot.pending = {};
  captureChanges(slot, ctxFor(storage), 1_800_000_000_000);
  assert.equal(slot.pending.dictation, undefined);
  // The same document again changes nothing.
  assert.deepEqual(applyDocument({ dictation: { t: 10, s: { 'l3d1|cd1/30.mp3': { t: Date.parse('2026-12-18T10:00:00Z'), v: [100, 1] } } } }, slot, ctxFor(storage)), []);
});

test('only the newest tracks travel, so the account document keeps room for everything else', () => {
  const storage = createFakeStorage();
  let value = dictation.emptyRecords();
  const base = Date.parse('2026-01-01T00:00:00Z');
  for (let i = 0; i < 200; i += 1) value = dictation.recordAttempt(value, { lessonId: `l${i}d1`, track: `cd1/${i}.mp3`, line: '1.0', score: 50 }, new Date(base + i * 60_000));
  storage.setItem(DICT, JSON.stringify(value));
  const slot = { pending: {}, seen: {}, format: sync.SLOT_FORMAT };
  captureChanges(slot, ctxFor(storage), 1_800_000_000_000);
  const sent = Object.keys(slot.pending.dictation.s);
  assert.equal(sent.length, sync.DICTATION_SYNC_LIMIT);
  assert.ok(sent.includes('l199d1|cd1/199.mp3') && !sent.includes('l0d1|cd1/0.mp3'));
  assert.ok(JSON.stringify(slot.pending.dictation).length < 9_000, 'a few KB at most');
});

test('dictation practised on the phone shows on the laptop, and the session step picks another lesson there', async () => {
  reset();
  const phone = device(deviceStorage());
  record(phone.storage, { lessonId: 'l2d2', track: 'cd1/24.mp3', line: '1.0', score: 90 }, new Date());
  await sync.syncStudyState(USER.id);
  assert.deepEqual(remote.doc.dictation.s['l2d2|cd1/24.mp3'].v, [90, 1]);

  const laptop = device(deviceStorage());
  await sync.pullStudyState(USER.id);
  const item = records(laptop.storage).items['l2d2|cd1/24.mp3'];
  assert.deepEqual([item.best, item.n], [90, 1]);
  const lessons = { categories: [{ id: 'listening', weeks: [{ lessons: [{ id: 'l2d1' }, { id: 'l2d2' }] }] }] };
  const plan = dictation.addDictationStep({ day: '2026-12-19', steps: [{ kind: 'summary' }] }, {
    lessons, progress: { l2d1: true, l2d2: true }, records: records(laptop.storage),
  });
  assert.equal(plan.steps[0].lessonId, 'l2d1', 'the lesson dictated on the phone today is not picked again');
  // The laptop practises too; the phone hears of the higher count.
  record(laptop.storage, { lessonId: 'l2d2', track: 'cd1/24.mp3', line: '2.0', score: 40 }, new Date(Date.now() + 1000));
  await sync.syncStudyState(USER.id);
  device(phone.storage);
  await sync.pullStudyState(USER.id);
  const back = records(phone.storage).items['l2d2|cd1/24.mp3'];
  assert.deepEqual([back.best, back.n], [90, 2]);
  assert.deepEqual(Object.keys(back.lines), ['1.0'], 'each device keeps its own per-line record');
});

// --- study time when a session ends on its own -------------------------------------------------

test('study time not yet sent survives a session that ends without a sign-out, and goes out on the next sign-in', async () => {
  reset();
  const phone = device(deviceStorage());
  phone.log.addSeconds(60);
  await sync.syncStudyState(USER.id);
  const oldLog = phone.log.readLocal().id;
  assert.equal(remote.rows.get(`${oldLog}|${dayKey()}`).data.s, 60);
  // Studied 45 s more; the minute-long push delay has not run out when the session ends.
  phone.log.addSeconds(45);
  phone.storage.removeItem('n2_sb_session');
  clearUserScopedStorage(phone.storage, { keepQueues: true });
  assert.equal(phone.storage.getItem('n2_activity_log_v1'), null, 'the log itself goes with the account data');
  const kept = json(phone.storage, STUDY_STATE_STORAGE_KEY).users[USER.id];
  assert.deepEqual(Object.keys(kept.activityPending), [oldLog]);
  assert.equal(kept.activityPending[oldLog][dayKey()].s, 105);

  // The same learner signs back in.
  phone.storage.setItem('n2_sb_session', JSON.stringify(sessionFor(USER)));
  claimUserScopedStorage(USER.id, phone.storage);
  device(phone.storage);
  assert.equal(sync.studyStatePendingCount(USER.id), 1, 'counted as waiting');
  await sync.syncStudyState(USER.id);
  assert.equal(remote.rows.get(`${oldLog}|${dayKey()}`).data.s, 105, 'the old log is completed, under its own id');
  assert.equal(json(phone.storage, STUDY_STATE_STORAGE_KEY).users[USER.id].activityPending, undefined);
  // The new log counts on top, once.
  phone.log.addSeconds(10);
  await sync.syncStudyState(USER.id);
  assert.equal(phone.log.today().s, 115);
});

test('another account signing in keeps the first learner\'s unsent time for them, and never sends it as its own', async () => {
  reset();
  const phone = device(deviceStorage());
  phone.log.addSeconds(30);
  const firstLog = phone.log.ensureId();
  phone.storage.setItem('n2_sb_session', JSON.stringify(sessionFor(OTHER)));
  claimUserScopedStorage(OTHER.id, phone.storage);
  assert.deepEqual(Object.keys(json(phone.storage, STUDY_STATE_STORAGE_KEY).users[USER.id].activityPending), [firstLog]);
  const other = device(phone.storage);
  other.log.addSeconds(5);
  await sync.syncStudyState(OTHER.id);
  assert.equal([...remote.rows.keys()].some((key) => key.startsWith(`${firstLog}|`)), false, 'never under another account');
  assert.equal(json(phone.storage, STUDY_STATE_STORAGE_KEY).users[USER.id].activityPending[firstLog][dayKey()].s, 30, 'still waiting for its owner');
});

test('an explicit sign-out (the learner was told what had not synced) drops the waiting time too', () => {
  const storage = deviceStorage();
  const phone = device(storage);
  phone.log.addSeconds(30);
  clearUserScopedStorage(storage);
  assert.equal(storage.getItem(STUDY_STATE_STORAGE_KEY), null);
});
