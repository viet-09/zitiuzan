// v53: every device's study activity (js/activity-log.js combineLogs, js/study-state-sync.js
// syncActivity) — two devices of one learner see the same days, nothing is counted twice
// (a sign-out starts a new log; a log never adds its own rows), only changed days go out, an
// old database keeps each device's own activity, and a goal met with another device's
// minutes is not celebrated as if it just happened.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';
import { createFakeSupabase, sessionFor, setOnline } from './helpers/fake-supabase.mjs';

const USER = { id: 'learner-a', email: 'a@example.test', user_metadata: {}, app_metadata: {} };
const deviceStorage = (extra = {}) => createFakeStorage({
  n2_sb_session: JSON.stringify(sessionFor(USER)),
  n2_storage_owner_v1: USER.id,
  n2_supabase_config_v1: '',
  ...extra,
});
let current = deviceStorage();
Object.defineProperty(globalThis, 'localStorage', { get: () => current, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: createFakeStorage(), configurable: true });
const server = createFakeSupabase();
globalThis.fetch = server.fetch;
setOnline(true);

const sync = await import('../js/study-state-sync.js');
const { createActivityLog, combineLogs, normalizeLog, emptyDay, ACTIVITY_STORAGE_KEY, ACTIVITY_REMOTE_KEY } = await import('../js/activity-log.js');
const { dayKey, addDays } = await import('../js/local-days.js');
const { dailySeries, buildHeatmap } = await import('../js/study-stats.js');
const { STUDY_STATE_STORAGE_KEY, USER_SCOPED_STORAGE_KEYS, clearUserScopedStorage } = await import('../js/account-storage.js');

// --- a scripted server: merge_study_state and the activity table ----------------------------
const remote = { doc: {}, rows: new Map(), missing: false, calls: [] };
server.rpc.merge_study_state = async ({ body }, json) => {
  remote.calls.push('merge_study_state');
  remote.doc = sync.mergeDocs(remote.doc, body?.p_changes || {}, Date.now());
  return json({ doc: remote.doc, now: Date.now() });
};
server.rpc.merge_activity_days = async ({ body }, json) => {
  remote.calls.push(`merge_activity_days:${Object.keys(body.p_days).length}`);
  if (remote.missing) return json({ code: 'PGRST202', message: 'Could not find the function public.merge_activity_days' }, 404);
  let written = 0;
  for (const [day, { t, v }] of Object.entries(body.p_days)) {
    const key = `${body.p_log}|${day}`;
    const stored = remote.rows.get(key);
    if (!stored || t > stored.t) { remote.rows.set(key, { log_id: body.p_log, day, t: Math.min(t, Date.now()), data: v }); written += 1; }
  }
  return json({ now: Date.now(), written });
};
server.tables.user_activity_days = async ({ query }, json) => {
  remote.calls.push('read_activity');
  if (remote.missing) return json({ code: '42P01', message: 'relation "public.user_activity_days" does not exist' }, 404);
  const since = (query.get('day') || '').replace(/^gte\./, '');
  return json([...remote.rows.values()].filter((row) => row.day >= since).map(({ log_id, day, data }) => ({ log_id, day, data })));
};
const reset = () => Object.assign(remote, { doc: {}, rows: new Map(), missing: false, calls: [] });

const today = dayKey();
function device(storage, clock) {
  current = storage;
  const log = createActivityLog(storage, clock ? { clock, notify: () => {} } : { notify: () => {} });
  sync.resetStudyStateSync({ storage, activityLog: log });
  return { storage, log };
}
const json = (storage, key) => JSON.parse(storage.getItem(key) || 'null');

// --- the sum -------------------------------------------------------------------------------

test('combineLogs adds other logs day by day, lessons once, never its own rows, and reaches back', () => {
  const local = normalizeLog({ id: 'log-laptop-01', since: '2026-12-10', days: {
    '2026-12-18': { s: 300, l: ['k1d1'], a: 4, c: 3, n: { kanji: 4 }, w: { kanji: 1 } },
  } });
  const combined = combineLogs(local, { logs: {
    'log-phone-001': {
      '2026-12-18': { s: 600, l: ['k1d1', 'g1d1'], a: 10, c: 9, n: { kanji: 6, grammar: 4 }, w: { grammar: 1 } },
      '2026-11-01': { s: 120, l: [], a: 2, c: 2, n: { kanji: 2 }, w: {} },
    },
    'log-laptop-01': { '2026-12-18': { s: 999, l: [], a: 99, c: 0, n: {}, w: {} } },
  } });
  assert.deepEqual(combined.days['2026-12-18'], { s: 900, l: ['k1d1', 'g1d1'], a: 14, c: 12, n: { kanji: 10, grammar: 4 }, w: { kanji: 1, grammar: 1 } });
  assert.equal(combined.days['2026-11-01'].s, 120);
  assert.equal(combined.since, '2026-11-01');
  assert.equal(combined.id, 'log-laptop-01');
});

test('read() sums, today() sums, writes touch only this log, and a caller cannot change the memo', () => {
  const storage = createFakeStorage();
  const log = createActivityLog(storage, { notify: () => {} });
  log.recordAnswer({ categoryId: 'kanji', correct: true });
  const id = json(storage, ACTIVITY_STORAGE_KEY).id;
  assert.match(id, /^[A-Za-z0-9-]{8,40}$/, 'a log gets an id on its first write');
  log.writeRemote({ 'log-phone-001': { [today]: { s: 600, l: ['k1d1'], a: 10, c: 9, n: { kanji: 10 }, w: { kanji: 1 } } } });
  assert.equal(log.today().a, 11);
  assert.equal(log.today().s, 600);
  assert.equal(log.readLocal().days[today].a, 1);
  log.recordAnswer({ categoryId: 'kanji', correct: false });
  assert.equal(log.today().a, 12);
  assert.equal(json(storage, ACTIVITY_STORAGE_KEY).days[today].a, 2, 'the other device is never written into this log');
  const first = log.read();
  first.days[today].a = 1000;
  assert.equal(log.read().days[today].a, 12);
  assert.ok(USER_SCOPED_STORAGE_KEYS.includes(ACTIVITY_REMOTE_KEY), 'the other devices\' days go with the account');
});

// --- two devices -----------------------------------------------------------------------------

test('two devices of one learner see the same days, and syncing again counts nothing twice', async () => {
  reset();
  const phone = device(deviceStorage());
  phone.log.addSeconds(50);
  for (let i = 0; i < 10; i += 1) phone.log.recordAnswer({ categoryId: 'kanji', correct: i > 0 });
  phone.log.noteLessonToggle('k1d1', true);
  await sync.syncStudyState(USER.id);

  const laptop = device(deviceStorage());
  laptop.log.addSeconds(30);
  laptop.log.recordAnswer({ categoryId: 'grammar', correct: true });
  laptop.log.noteLessonToggle('k1d1', true);
  await sync.syncStudyState(USER.id);
  await sync.syncStudyState(USER.id);
  const onLaptop = laptop.log.today();

  device(phone.storage, undefined);
  sync.resetStudyStateSync({ storage: phone.storage, activityLog: phone.log });
  await sync.syncStudyState(USER.id);
  await sync.syncStudyState(USER.id);
  const onPhone = phone.log.today();
  assert.deepEqual(onPhone, onLaptop);
  assert.deepEqual([onPhone.s, onPhone.a, onPhone.c, onPhone.l], [80, 11, 10, ['k1d1']]);
  // The stats page draws the same heatmap on both.
  const series = (log) => buildHeatmap(dailySeries(log.read(), [], { days: 112 }), { weeks: 16 }).totals;
  assert.deepEqual(series(phone.log), series(laptop.log));
});

test('a sign-out starts a new log: what the old one sent still counts, once', async () => {
  reset();
  const phone = device(deviceStorage());
  phone.log.addSeconds(60);
  phone.log.recordAnswer({ categoryId: 'kanji', correct: true });
  await sync.syncStudyState(USER.id);
  const oldId = phone.log.readLocal().id;
  // Signed out and back in on the same phone: the account's local data is cleared.
  clearUserScopedStorage(phone.storage);
  phone.storage.setItem('n2_sb_session', JSON.stringify(sessionFor(USER)));
  phone.storage.setItem('n2_storage_owner_v1', USER.id);
  sync.resetStudyStateSync({ storage: phone.storage, activityLog: phone.log });
  phone.log.recordAnswer({ categoryId: 'kanji', correct: false });
  assert.notEqual(phone.log.readLocal().id, oldId);
  await sync.syncStudyState(USER.id);
  const day = phone.log.today();
  assert.deepEqual([day.s, day.a, day.c], [60, 2, 1]);
  assert.equal(remote.rows.size, 2, 'one row per log for today');
});

test('only changed days go out, 62 at most a request, newest first; the rest follow', async () => {
  reset();
  const days = {};
  for (let i = 0; i < 100; i += 1) days[addDays(today, -i)] = { ...emptyDay(), s: 60, a: 1, c: 1, n: { kanji: 1 } };
  const phone = device(deviceStorage({ [ACTIVITY_STORAGE_KEY]: JSON.stringify({ v: 1, since: addDays(today, -99), days, meta: {} }) }));
  await sync.syncStudyState(USER.id);
  assert.ok(remote.calls.includes('merge_activity_days:62'));
  assert.equal(remote.rows.size, 62);
  assert.ok([...remote.rows.values()].some((row) => row.day === today), 'newest first');
  assert.equal(sync.studyStatePendingCount(USER.id), 1, 'the rest is still waiting');
  await sync.syncStudyState(USER.id);
  assert.equal(remote.rows.size, 100);
  assert.equal(sync.studyStatePendingCount(USER.id), 0);
  remote.calls = [];
  await sync.syncStudyState(USER.id);
  assert.equal(remote.calls.filter((call) => call.startsWith('merge_activity_days')).length, 0, 'nothing changed, nothing sent');
  phone.log.recordAnswer({ categoryId: 'kanji', correct: true });
  await sync.syncStudyState(USER.id);
  assert.ok(remote.calls.includes('merge_activity_days:1'), 'only today');
  assert.equal(json(phone.storage, STUDY_STATE_STORAGE_KEY).users[USER.id].activity.log, phone.log.readLocal().id);
});

test('a push of activity alone does not read the whole study state back', async () => {
  reset();
  const phone = device(deviceStorage());
  await sync.syncStudyState(USER.id);
  phone.log.addSeconds(20);
  remote.calls = [];
  await sync.syncStudyState(USER.id, { reason: 'activity' });
  assert.deepEqual(remote.calls, ['merge_activity_days:1']);
});

test('an old database: each device keeps its own activity, quietly, and the stats page says so', async () => {
  reset();
  remote.missing = true;
  const phone = device(deviceStorage());
  phone.log.addSeconds(45);
  const warn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    await sync.syncStudyState(USER.id);
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(warnings, []);
  assert.equal(sync.activitySyncAvailable(), false);
  assert.equal(sync.studyStatePendingCount(USER.id), 0, 'nothing reported as waiting for a server that cannot take it');
  assert.equal(phone.log.today().s, 45);
  remote.missing = false;
  await sync.flushStudyState(USER.id);
  assert.equal(sync.activitySyncAvailable(), true);
  assert.equal(remote.rows.size, 1);
});

test('a goal met with another device\'s minutes is marked, not celebrated here', async () => {
  reset();
  const phone = device(deviceStorage({ n2_settings_v2: JSON.stringify({ dailyGoal: { unit: 'minutes', value: 10 } }) }));
  phone.log.addSeconds(60);
  for (let i = 0; i < 15; i += 1) phone.log.addSeconds(60);
  await sync.syncStudyState(USER.id);
  const laptop = device(deviceStorage({ n2_settings_v2: JSON.stringify({ dailyGoal: { unit: 'minutes', value: 10 } }) }));
  laptop.log.addSeconds(10);
  await sync.syncStudyState(USER.id);
  assert.ok(laptop.log.today().s >= 600);
  assert.equal(laptop.log.getMeta('celebrated'), today);
});

test('the keepalive on page close carries today\'s activity too, once', async () => {
  reset();
  const config = { url: 'https://fixture.supabase.test', anonKey: 'fixture-publishable-key' };
  const phone = device(deviceStorage({ n2_supabase_config_v1: JSON.stringify(config) }));
  await sync.syncStudyState(USER.id);
  phone.log.addSeconds(40);
  const sent = [];
  const fetchImpl = (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return Promise.resolve(new Response('{}')); };
  assert.equal(sync.flushWithKeepalive(USER.id, { fetchImpl }), true);
  assert.equal(sync.flushWithKeepalive(USER.id, { fetchImpl }), true);
  assert.equal(sent.length, 1);
  assert.match(sent[0].url, /\/rest\/v1\/rpc\/merge_activity_days$/);
  assert.equal(sent[0].body.p_log, phone.log.readLocal().id);
  assert.equal(sent[0].body.p_days[today].v.s, 40);
});

test('the stats page says whose activity it adds up', async () => {
  const { activityScope } = await import('../js/stats-page.js');
  assert.deepEqual(activityScope({ state: 'synced', available: true }), { everyDevice: true, lede: '16 tuần gần nhất, trên mọi thiết bị bạn đăng nhập.', where: 'trên mọi thiết bị của bạn' });
  assert.equal(activityScope({ state: 'local', available: false }).lede, '16 tuần gần nhất, chỉ gồm việc học trên thiết bị này.');
  assert.equal(activityScope({ state: 'preview', available: true }).lede, '16 tuần gần nhất, trên thiết bị này.');
  assert.equal(activityScope({ state: 'signed-out', available: true }).everyDevice, false);
});
