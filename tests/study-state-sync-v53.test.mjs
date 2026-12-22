// v53 review of the study state sync (js/study-state-sync.js): the cases the v52 tests left
// open — ties settled exactly as Postgres settles them, the server clock remembered across a
// reload, a full storage that must not turn applied values into fresh edits, one keepalive
// per page close, a store format change that must not stamp old values "now", and the cost
// of noticing changes after every click.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';
import { createFakeSupabase, sessionFor, setOnline } from './helpers/fake-supabase.mjs';

const USER = { id: 'learner-a', email: 'a@example.test', user_metadata: {}, app_metadata: {} };
const deviceStorage = (extra = {}) => createFakeStorage({
  n2_sb_session: JSON.stringify(sessionFor(USER)),
  n2_storage_owner_v1: USER.id,
  ...extra,
});
let current = deviceStorage();
Object.defineProperty(globalThis, 'localStorage', { get: () => current, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: createFakeStorage(), configurable: true });
const server = createFakeSupabase();
globalThis.fetch = server.fetch;
setOnline(true);

const sync = await import('../js/study-state-sync.js');
const { STUDY_STATE_STORAGE_KEY } = await import('../js/account-storage.js');
const { mergeEntry, mergeDocs, jsonbText } = sync;
const DAY = 86_400_000;

const remote = { doc: {}, skew: 0, requests: [] };
const serverNow = () => Date.now() + remote.skew;
server.rpc.merge_study_state = async ({ body }, json) => {
  remote.requests.push(body?.p_changes);
  remote.doc = mergeDocs(remote.doc, body?.p_changes || {}, serverNow());
  return json({ doc: remote.doc, now: serverNow() });
};
function device(storage) {
  current = storage;
  sync.resetStudyStateSync({ storage });
  return storage;
}
const json = (storage, key, fallback = null) => JSON.parse(storage.getItem(key) || 'null') ?? fallback;
const slotOf = (storage) => json(storage, STUDY_STATE_STORAGE_KEY, { users: {} }).users[USER.id] || {};
const reset = () => { Object.assign(remote, { doc: {}, skew: 0, requests: [] }); setOnline(true); };

// --- ties: the same winner as public.study_state_merge -----------------------------------

test('jsonbText writes a value the way Postgres prints jsonb', () => {
  assert.equal(jsonbText({ b: 1, aa: [1, 'x', null, true], a: { z: 0.5, y: -2 } }), '{"a": {"y": -2, "z": 0.5}, "b": 1, "aa": [1, "x", null, true]}');
  assert.equal(jsonbText('a"b\\c\n\u0001é'), '"a\\"b\\\\c\\n\\u0001é"');
  assert.equal(jsonbText([]), '[]');
  assert.equal(jsonbText({}), '{}');
  assert.equal(jsonbText(1e21), '1000000000000000000000');
  assert.equal(jsonbText(1.5e-7), '0.00000015');
  assert.equal(jsonbText(undefined), 'null');
});

test('a tie on time goes to the value Postgres would keep, in any order', () => {
  // JSON.stringify puts "retention" first and calls this one larger; jsonb sorts keys by
  // length, so Postgres compares '{"maxDays": …' and keeps the other value.
  const a = { retention: 0.9, maxDays: 365 };
  const b = { retention: 0.85, maxDays: 400 };
  assert.ok(JSON.stringify(a) > JSON.stringify(b));
  assert.ok(jsonbText(b) > jsonbText(a));
  for (const [first, second] of [[a, b], [b, a]]) {
    assert.deepEqual(mergeEntry(mergeEntry(undefined, { t: 1, v: first }), { t: 1, v: second }).v, b);
    const set = mergeEntry(mergeEntry(undefined, { t: 1, s: { x: { t: 1, v: first } } }), { t: 1, s: { x: { t: 1, v: second } } });
    assert.deepEqual(set.s.x.v, b);
  }
  // Byte order, not UTF-16 order: U+FF5E (3 bytes in UTF-8) sorts before U+1F600 (4 bytes).
  assert.equal(mergeEntry(mergeEntry(undefined, { t: 1, v: '\u{1F600}' }), { t: 1, v: '\uFF5E' }).v, '\u{1F600}');
});

test('a removal is kept until the set runs out of room, so a device that comes back late cannot bring it back', () => {
  const now = 1_800_000_000_000;
  let entry = mergeEntry(undefined, { t: now - 200 * DAY, s: { k1: { t: now - 200 * DAY, v: null }, k2: { t: now - 300 * DAY, v: 1 } } }, now);
  entry = mergeEntry(entry, { t: now, s: { k3: { t: now, v: 1 } } }, now);
  assert.deepEqual(entry.s.k1, { t: now - 200 * DAY, v: null }, 'still remembered after 200 days');
  // A device that last synced a year ago seeds k1 with its old time: it stays removed.
  entry = mergeEntry(entry, { t: 1, s: { k1: { t: 1, v: 1 } } }, now);
  assert.equal(entry.s.k1.v, null);
});

// --- the runtime ---------------------------------------------------------------------------

test('checking after a click with nothing changed reads the stores and writes nothing', async () => {
  reset();
  const items = {};
  for (let i = 0; i < 1500; i += 1) items[`g${i % 9}d${i % 7}:q${i}`] = { s: i % 3, w: 1, t: new Date(1.7e12 + i * 60_000).toISOString(), c: null };
  const storage = device(deviceStorage({ n2_mistake_notebook_v1: JSON.stringify({ v: 1, items }), n2_bookmarks_v1: '["k1d1"]' }));
  await sync.syncStudyState(USER.id);
  let writes = 0;
  const setItem = storage.setItem.bind(storage);
  storage.setItem = (key, value) => { writes += 1; setItem(key, value); };
  // Measured against reading the notebook itself, turn by turn: the other test files share the
  // machine, so a limit in milliseconds would fail whenever they keep it busy.
  const notebook = storage.getItem('n2_mistake_notebook_v1');
  const spent = { check: [], read: [] };
  const timed = (name, work) => { const started = performance.now(); work(); spent[name].push(performance.now() - started); };
  for (let i = 0; i < 100; i += 1) {
    timed('check', () => assert.deepEqual(sync.captureStudyState(USER.id), []));
    timed('read', () => JSON.parse(notebook));
  }
  const median = (times) => times.sort((a, b) => a - b)[times.length / 2];
  const cost = median(spent.check) / median(spent.read);
  assert.equal(writes, 0, 'no storage write when nothing changed');
  // About 1; 8 when every check works the notebook's items out again.
  if (process.env.SHOW_COST) console.log('COST', cost.toFixed(2));
  assert.ok(cost < 5, `a check costs ${cost.toFixed(1)} times reading the notebook`);
  storage.setItem('n2_bookmarks_v1', '["k1d1","k2d2"]');
  writes = 0;
  assert.deepEqual(sync.captureStudyState(USER.id), ['bookmarks']);
  assert.equal(writes, 1, 'a real change is written once');
});

test('the server clock offset survives a reload, so changes made offline afterwards are stamped on it', async () => {
  reset();
  remote.skew = -2 * 3_600_000; // the device runs two hours ahead
  const storage = device(deviceStorage());
  await sync.syncStudyState(USER.id);
  assert.ok(Math.abs(sync.serverClockOffset() + 2 * 3_600_000) < 5_000);
  // The page reloads offline; the learner changes the listening speed.
  device(storage);
  setOnline(false);
  storage.setItem('n2_learning_prefs_v1', JSON.stringify({ listeningRate: 0.75 }));
  sync.captureStudyState(USER.id);
  const stamped = slotOf(storage).pending.listeningRate.t;
  assert.ok(Math.abs(stamped - serverNow()) < 5_000, `stamped ${Math.round((stamped - serverNow()) / 60_000)} min off the server clock`);
});

test('a full storage: values applied from another device are not sent back later as new edits', async () => {
  reset();
  const earlier = Date.now() - 10 * 60_000;
  remote.doc = { listeningRate: { t: earlier, v: 1.25 } };
  const storage = device(deviceStorage());
  await sync.syncStudyState(USER.id);
  assert.equal(json(storage, 'n2_learning_prefs_v1').listeningRate, 1.25);
  // Storage fills up: the study state record can no longer be written.
  const setItem = storage.setItem.bind(storage);
  storage.setItem = (key, value) => {
    if (key === STUDY_STATE_STORAGE_KEY) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    setItem(key, value);
  };
  // The other device moves to 0.75; this one pulls it.
  remote.doc = mergeDocs(remote.doc, { listeningRate: { t: Date.now() - 60_000, v: 0.75 } }, serverNow());
  await sync.pullStudyState(USER.id);
  assert.equal(json(storage, 'n2_learning_prefs_v1').listeningRate, 0.75);
  // A later click: 0.75 is what this device last applied, not a new choice of its own.
  assert.deepEqual(sync.captureStudyState(USER.id), []);
  assert.equal(sync.studyStatePendingCount(USER.id), 0);
  // The other device, later still, picks 1.5; this device's next sync must not undo it.
  remote.doc = mergeDocs(remote.doc, { listeningRate: { t: Date.now(), v: 1.5 } }, serverNow());
  await sync.syncStudyState(USER.id);
  assert.equal(remote.doc.listeningRate.v, 1.5);
  assert.equal(json(storage, 'n2_learning_prefs_v1').listeningRate, 1.5);
});

test('a page close sends one keepalive request, not one per event', async () => {
  reset();
  const storage = device(deviceStorage({ n2_supabase_config_v1: JSON.stringify(server.config) }));
  await sync.syncStudyState(USER.id);
  const sent = [];
  const fetchImpl = (url, init) => { sent.push(init); return Promise.resolve(new Response('{}')); };
  storage.setItem('n2_bookmarks_v1', '["k9d9"]');
  assert.equal(sync.flushWithKeepalive(USER.id, { fetchImpl }), true); // visibilitychange → hidden
  assert.equal(sync.flushWithKeepalive(USER.id, { fetchImpl }), true); // pagehide, a moment later
  assert.equal(sent.length, 1);
  storage.setItem('n2_bookmarks_v1', '["k9d9","k8d8"]');
  assert.equal(sync.flushWithKeepalive(USER.id, { fetchImpl }), true, 'something new goes out');
  assert.equal(sent.length, 2);
});

test('a slot written by an older app is re-read as it is, not sent as fresh edits', async () => {
  reset();
  // v52 wrote this slot; a store format change since makes the same scheduler read differently.
  const storage = device(deviceStorage({
    n2_settings_v2: JSON.stringify({ studyMinutes: 60 }),
    n2_bookmarks_v1: '["k1d1"]',
    [STUDY_STATE_STORAGE_KEY]: JSON.stringify({ v: 1, users: { [USER.id]: {
      pending: {}, seen: { studyMinutes: '"sixty"', bookmarks: { k1d1: '"one"' } }, syncedAt: 1,
    } } }),
  }));
  assert.deepEqual(sync.captureStudyState(USER.id), []);
  assert.deepEqual(slotOf(storage).pending, {});
  // From now on, real edits are noticed as usual.
  storage.setItem('n2_settings_v2', JSON.stringify({ studyMinutes: 90 }));
  assert.deepEqual(sync.captureStudyState(USER.id), ['studyMinutes']);
  assert.ok(slotOf(storage).pending.studyMinutes.t > 1);
});

test('coming back to the tab: after 10 minutes away everything is fetched again, after a minute the study state', () => {
  const { returnAction } = sync;
  assert.equal(returnAction(11 * 60_000, 11 * 60_000, { full: true }), 'full');
  assert.equal(returnAction(5 * 60_000, 5 * 60_000, { full: true }), 'state');
  assert.equal(returnAction(0, 61_000, { full: true }), 'state', 'a window focused again after a minute');
  assert.equal(returnAction(0, 10_000, { full: true }), '');
  assert.equal(returnAction(11 * 60_000, 11 * 60_000, { full: false }), 'state', 'without js/sync.js, the study state alone');
});
