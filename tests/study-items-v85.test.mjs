// v85: saved sentences ("Câu đã lưu") and shadowing self-ratings ("Nhại theo") follow the account
// to the learner's other devices, a row an item (js/study-state-sync.js, public.user_study_items):
// every request carries only what changed, and brings only what changed since the last one. The
// server is scripted with the rules of 20261223090000_study_items; tests/study-items.db.test.mjs
// runs the real function. Since v86 the mistake notebook travels the same way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFakeStorage } from './helpers/fake-storage.mjs';
import { createFakeSupabase, sessionFor, setOnline } from './helpers/fake-supabase.mjs';

const USER = { id: 'learner-a', email: 'a@example.test', user_metadata: {}, app_metadata: {} };
const deviceStorage = (extra = {}) => createFakeStorage({ n2_sb_session: JSON.stringify(sessionFor(USER)), n2_storage_owner_v1: USER.id, ...extra });
let current = deviceStorage();
Object.defineProperty(globalThis, 'localStorage', { get: () => current, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: createFakeStorage(), configurable: true });
const server = createFakeSupabase();
globalThis.fetch = server.fetch;
setOnline(true);

const sync = await import('../js/study-state-sync.js');
const { STUDY_STATE_STORAGE_KEY, clearUserScopedStorage } = await import('../js/account-storage.js');
const { MINED_KEY, MINED_LIMIT, createMinedStore, minedId } = await import('../js/mined-store.js');
const { SHADOWING_SESSION_KEY, createShadowingStore } = await import('../js/shadowing-store.js');
const { createActivityLog } = await import('../js/activity-log.js');

// --- a scripted server ---------------------------------------------------------------------

const remote = {};
const reset = () => { Object.assign(remote, { doc: {}, rows: new Map(), stamp: 0, missing: false, full: false, requests: [], answers: [] }); setOnline(true); };
reset();
server.rpc.merge_study_state = async ({ body }, json) => {
  remote.doc = sync.mergeDocs(remote.doc, body?.p_changes || {}, Date.now());
  return json({ doc: remote.doc, now: Date.now() });
};
server.rpc.merge_activity_days = async (call, json) => json({ now: Date.now(), written: 0 });
server.rpc.merge_study_items = async ({ body: { p_changes: changes = {}, p_since: since = 0 } }, json) => {
  if (remote.missing) return json({ code: 'PGRST202', message: 'Could not find the function public.merge_study_items(p_changes, p_since) in the schema cache' }, 404);
  remote.requests.push({ changes, since, bytes: Buffer.byteLength(JSON.stringify(changes)) });
  if (remote.full && Object.keys(changes).length) return json({ code: '54000', message: 'study_items_full' }, 400);
  const now = Date.now();
  const stamp = Math.max(now, remote.stamp + 1);
  for (const [kind, { s }] of Object.entries(changes)) {
    for (const [item, { t, v = null }] of Object.entries(s)) {
      const key = `${kind} ${item}`;
      const [mine, stored] = [{ kind, item, t: Math.min(t, now), v, stamp }, remote.rows.get(key)];
      if (stored && (stored.t > mine.t || (stored.t === mine.t && sync.jsonbText(stored.v) >= sync.jsonbText(v)))) continue;
      remote.rows.set(key, mine);
      remote.stamp = stamp;
    }
  }
  const doc = {};
  for (const row of remote.rows.values()) {
    if (row.stamp === stamp || !(row.stamp > since || row.item in (changes[row.kind]?.s || {}))) continue;
    const entry = (doc[row.kind] ||= { t: 0, s: {} });
    entry.t = Math.max(entry.t, row.t);
    entry.s[row.item] = { t: row.t, v: row.v };
  }
  remote.answers.push(doc);
  return json({ doc, now, cursor: remote.stamp });
};
const row = (kind, item) => remote.rows.get(`${kind} ${item}`);
const sentItems = (request, kind) => Object.keys(request.changes[kind]?.s || {});

/** Switches to a device: its storage, and a page that was just opened on it. */
function on(storage) {
  current = storage;
  sync.resetStudyStateSync({ storage, activityLog: createActivityLog(storage, { notify: () => {} }) });
  return storage;
}
const syncOn = async (storage, options) => { on(storage); return sync.syncStudyState(USER.id, options); };
const cards = (storage) => createMinedStore(storage);
const sentence = (text, extra = {}) => ({ kind: 'sentence', text, lessonId: 'r1d1', categoryId: 'reading', ...extra });
const mistakes = (count, from = 0) => Object.fromEntries(Array.from({ length: count }, (_, i) => (
  [`k1d1:q${from + i}`, { s: 0, w: 1, t: new Date(1.7e12 + (from + i) * 60_000).toISOString(), c: null }])));
const withNotebook = (items, extra = {}) => deviceStorage({ n2_mistake_notebook_v1: JSON.stringify({ v: 1, items }), ...extra });
const notebookOf = (storage) => JSON.parse(storage.getItem('n2_mistake_notebook_v1')).items;
const later = () => new Promise((resolve) => { setTimeout(resolve, 3); });

// --- saved sentences -----------------------------------------------------------------------

test('a sentence saved on the phone is on the laptop, and its review, removal and undo travel back', async () => {
  reset();
  const [phone, laptop] = [deviceStorage(), deviceStorage()];
  const { item } = cards(phone).add(sentence('{有効|ゆうこう}{期限|きげん}に注意。', { track: 'cd1/02.mp3', lineId: '3.0', bounds: [1.5, 4] }), '2026-12-20');
  await syncOn(phone);
  await syncOn(laptop);
  assert.deepEqual(cards(laptop).list(), [item], 'the same card, whole');

  await later();
  cards(laptop).rate(item.id, true, '2026-12-20');
  await syncOn(laptop);
  await syncOn(phone);
  assert.deepEqual([cards(phone).list()[0].reviews, cards(phone).list()[0].dueDay], [1, '2026-12-23']);

  await later();
  const removed = cards(phone).remove(item.id);
  await syncOn(phone);
  await syncOn(laptop);
  assert.deepEqual(cards(laptop).list(), [], 'removed everywhere');

  await later();
  cards(phone).restore(removed);
  await syncOn(phone);
  await syncOn(laptop);
  assert.deepEqual(cards(laptop).list(), [removed], 'and back with its schedule');
});

test('two devices that saved sentences before v85 end up with both sets, in the order they were saved', async () => {
  reset();
  const [phone, laptop] = [deviceStorage(), deviceStorage()];
  cards(phone).add(sentence('一つ目の文です。', { at: 1000 }));
  cards(laptop).add(sentence('二つ目の文です。', { at: 2000 }));
  cards(phone).add(sentence('三つ目の文です。', { at: 3000 }));
  await syncOn(phone);
  await syncOn(laptop);
  await syncOn(phone);
  for (const device of [phone, laptop]) assert.deepEqual(cards(device).list().map(({ at }) => at), [1000, 2000, 3000]);
});

test('the same card reviewed on two devices without a connection: the later review wins on both', async () => {
  reset();
  const [phone, laptop] = [deviceStorage(), deviceStorage()];
  const { item } = cards(phone).add(sentence('同じ文です。'), '2026-12-20');
  await syncOn(phone);
  await syncOn(laptop);
  // Each device notices its own change when it is made; only the sending waits.
  on(phone);
  cards(phone).rate(item.id, true, '2026-12-20');
  sync.captureStudyState(USER.id);
  await later();
  on(laptop);
  cards(laptop).rate(item.id, false, '2026-12-20');
  sync.captureStudyState(USER.id);
  await syncOn(laptop);
  await syncOn(phone);
  await syncOn(laptop);
  for (const device of [phone, laptop]) assert.equal(cards(device).list()[0].dueDay, '2026-12-21', 'the laptop answered last');
});

test('a request carries what changed and brings what others changed, never the whole set again', async () => {
  reset();
  const [phone, laptop] = [deviceStorage(), deviceStorage()];
  for (let i = 0; i < 30; i += 1) cards(phone).add(sentence(`${i}番目の文です。`, { at: i + 1 }));
  await syncOn(phone);
  await syncOn(laptop);
  assert.equal(remote.requests.at(-1).since, 0, 'a new device asks for everything');
  assert.equal(Object.keys(remote.answers.at(-1).savedSentences.s).length, 30);

  await later();
  cards(laptop).add(sentence('新しい文です。'));
  await syncOn(laptop);
  assert.deepEqual(sentItems(remote.requests.at(-1), 'savedSentences'), [minedId(sentence('新しい文です。'))]);
  assert.deepEqual(remote.answers.at(-1), {}, 'its own card is not sent back to it');
  await syncOn(phone);
  assert.deepEqual(remote.requests.at(-1).changes, {});
  assert.deepEqual(Object.keys(remote.answers.at(-1).savedSentences.s), [minedId(sentence('新しい文です。'))]);
  assert.equal(cards(phone).list().length, 31);
  await syncOn(phone);
  assert.deepEqual(remote.answers.at(-1), {}, 'nothing new, nothing sent');
});

test('a first upload of 500 cards leaves in one sync, in requests of a size the server takes', async () => {
  reset();
  const [phone, laptop] = [deviceStorage(), deviceStorage()];
  const long = '{有効|ゆうこう}{期限|きげん}に{注意|ちゅうい}して{手続|てつづ}きを{済|す}ませてください。'.repeat(2);
  phone.setItem(MINED_KEY, JSON.stringify({ v: 1, items: Array.from({ length: MINED_LIMIT }, (_, i) => sentence(`${i}${long}`, { at: i + 1 })) }));
  assert.equal(cards(phone).list().length, MINED_LIMIT);
  await syncOn(phone);
  assert.equal(remote.rows.size, MINED_LIMIT);
  assert.ok(remote.requests.length > 3 && remote.requests.every(({ bytes }) => bytes <= sync.REQUEST_BYTES_LIMIT), `${remote.requests.length} requests`);
  assert.equal(sync.studyStatePendingCount(USER.id), 0);
  await syncOn(laptop);
  assert.deepEqual(cards(laptop).list(), cards(phone).list());
});

test('three full devices merge without losing a card; saving more waits until some are removed', async () => {
  reset();
  const devices = [deviceStorage(), deviceStorage(), deviceStorage()];
  const fill = (storage, from) => storage.setItem(MINED_KEY, JSON.stringify({ v: 1, items: Array.from({ length: MINED_LIMIT }, (_, i) => sentence(`文${from + i}です。`, { at: from + i })) }));
  devices.forEach((device, i) => fill(device, 1 + 1000 * i));
  for (const device of [...devices, ...devices]) await syncOn(device);
  for (const device of devices) assert.equal(cards(device).list().length, 3 * MINED_LIMIT);
  assert.equal(cards(devices[0]).add(sentence('もう一つの文です。')).status, 'full');
  assert.equal([...remote.rows.values()].filter(({ v }) => v === null).length, 0, 'nothing was taken for removed');
});

test('what is not a card is not written, whatever the server holds', async () => {
  reset();
  const phone = deviceStorage();
  const good = sentence('正しい文です。', { at: 5 });
  const put = (item, v) => remote.rows.set(`savedSentences ${item}`, { kind: 'savedSentences', item, t: 10, v, stamp: 7 });
  remote.stamp = 7;
  put(minedId(good), good);
  put('mined:00000000', good);
  put('mined:11111111', 'junk');
  put('mined:22222222', { text: '' });
  remote.rows.set('shadowing cd1/02.mp3|1.0', { kind: 'shadowing', item: 'cd1/02.mp3|1.0', t: 10, v: 'perfect', stamp: 7 });
  remote.rows.set('shadowing nothing', { kind: 'shadowing', item: 'nothing', t: 10, v: 'ok', stamp: 7 });
  await syncOn(phone);
  assert.deepEqual(cards(phone).list().map(({ id }) => id), [minedId(good)]);
  assert.deepEqual(createShadowingStore(phone).read().tracks, {});
  await syncOn(phone);
  assert.deepEqual(remote.requests.at(-1).changes, {}, 'and nothing is sent back about it');
});

// --- shadowing -----------------------------------------------------------------------------

test('shadowing ratings travel line by line; an unfinished session stays on its device', async () => {
  reset();
  const [phone, laptop] = [deviceStorage(), deviceStorage()];
  const track = 'cd1/02.mp3';
  createShadowingStore(phone).rate(track, '1.0', 'hard', Date.now() - 5000);
  createShadowingStore(laptop).rate(track, '7.0', 'ok', Date.now() - 4000);
  createShadowingStore(laptop).rate(track, '1.0', 'near', Date.now() - 3000);
  createShadowingStore(phone).saveProgress(track, ['1.0', '2.0'], 1);
  await syncOn(phone);
  await syncOn(laptop);
  await syncOn(phone);
  for (const device of [phone, laptop]) {
    const { ratings } = createShadowingStore(device).track(track);
    assert.deepEqual([ratings['1.0'][0], ratings['7.0'][0]], ['near', 'ok'], 'each line as it was last rated');
  }
  assert.deepEqual(createShadowingStore(phone).track(track).current, { ids: ['1.0', '2.0'], index: 1 });
  assert.equal(createShadowingStore(laptop).track(track).current, null);

  // "Xóa tiến độ track này" on one device clears it on the other; a line rated after that counts.
  await later();
  createShadowingStore(laptop).clearTrack(track);
  await syncOn(laptop);
  await syncOn(phone);
  assert.deepEqual(createShadowingStore(phone).track(track).ratings, {});
  await later();
  createShadowingStore(phone).rate(track, '2.0', 'ok');
  await syncOn(phone);
  await syncOn(laptop);
  assert.deepEqual(Object.keys(createShadowingStore(laptop).track(track).ratings), ['2.0']);
});

test('a session that is open while ratings arrive goes on from them instead of writing them over', async () => {
  reset();
  const [phone, laptop] = [deviceStorage(), deviceStorage()];
  createShadowingStore(laptop).rate('cd1/02.mp3', '1.0', 'ok', Date.now() - 1000);
  await syncOn(laptop);
  const open = createShadowingStore(phone);
  assert.deepEqual(open.track('cd1/02.mp3').ratings, {});
  await syncOn(phone);
  open.rate('cd1/02.mp3', '2.0', 'hard');
  assert.deepEqual(Object.keys(createShadowingStore(phone).track('cd1/02.mp3').ratings).sort(), ['1.0', '2.0']);
});

// --- when it cannot be sent ------------------------------------------------------------------

test('offline, a saved sentence waits, is counted before a sign-out, and survives a session that ends', async () => {
  reset();
  const phone = on(deviceStorage());
  setOnline(false);
  cards(phone).add(sentence('あとで送る文です。'));
  await sync.syncStudyState(USER.id);
  assert.equal(sync.studyStatePendingCount(USER.id), 1);
  clearUserScopedStorage(phone, { keepQueues: true });
  assert.equal(phone.getItem(MINED_KEY), null);
  setOnline(true);
  await syncOn(phone);
  assert.equal(remote.rows.size, 1, 'sent when its owner is back');
  assert.deepEqual(cards(phone).list().map(({ text }) => text), ['あとで送る文です。'], 'and on the device again');
  assert.equal(sync.studyStatePendingCount(USER.id), 0);
});

test('closing the page sends what is new in a request that outlives it', async () => {
  reset();
  const phone = on(deviceStorage());
  await sync.syncStudyState(USER.id);
  phone.setItem('n2_supabase_config_v1', JSON.stringify(server.config));
  cards(phone).add(sentence('閉じる前の文です。'));
  const posts = [];
  sync.flushWithKeepalive(USER.id, { fetchImpl: async (url, init) => { posts.push({ url, body: JSON.parse(init.body), keepalive: init.keepalive }); return new Response('{}'); } });
  assert.deepEqual(posts.map(({ url }) => url.split('/').at(-1)), ['merge_study_items']);
  assert.equal(posts[0].keepalive, true);
  assert.deepEqual(Object.keys(posts[0].body.p_changes.savedSentences.s), [minedId(sentence('閉じる前の文です。'))]);
});

test('a database without the function keeps both sets on the device, quietly, and takes them once it has it', async () => {
  reset();
  remote.missing = true;
  const phone = on(deviceStorage());
  const { item } = cards(phone).add(sentence('この端末だけの文です。'));
  const status = await sync.syncStudyState(USER.id);
  assert.equal(status.state, 'synced', 'the rest of the study state is in sync');
  assert.equal(status.pending, 0, 'nothing the learner could wait for');
  const calls = server.calls.length;
  await sync.syncStudyState(USER.id);
  assert.ok(!server.calls.slice(calls).some(({ path }) => path.endsWith('merge_study_items')), 'not asked again at once');
  remote.missing = false;
  await sync.flushStudyState(USER.id);
  assert.ok(row('savedSentences', item.id));
});

test('a full account: the card stays on its device, the others still arrive, and nothing is asked in a loop', async () => {
  reset();
  const [phone, laptop] = [deviceStorage(), deviceStorage()];
  cards(laptop).add(sentence('もうある文です。', { at: 1 }));
  await syncOn(laptop);
  remote.full = true;
  cards(phone).add(sentence('入らない文です。', { at: 2 }));
  const before = remote.requests.length;
  await syncOn(phone);
  assert.deepEqual(cards(phone).list().map(({ at }) => at), [1, 2]);
  assert.equal(remote.requests.length - before, 2, 'refused once, then read');
  await sync.syncStudyState(USER.id);
  assert.deepEqual(remote.requests.at(-1).changes, {});
});

test('cards that do not fit in the browser\'s storage are asked for again, not skipped', async () => {
  reset();
  const [phone, laptop] = [deviceStorage(), deviceStorage()];
  cards(laptop).add(sentence('大切な文です。'));
  await syncOn(laptop);
  const setItem = phone.setItem;
  phone.setItem = (key, value) => {
    if (key === MINED_KEY) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    setItem(key, value);
  };
  await syncOn(phone);
  assert.equal(cards(phone).list().length, 0);
  phone.setItem = setItem;
  await syncOn(phone);
  assert.equal(cards(phone).list().length, 1);
  assert.equal([...remote.rows.values()].filter(({ v }) => v === null).length, 0, 'what never fitted was not taken for removed');
});

// --- text ------------------------------------------------------------------------------------

test('the migration is mirrored in schema.sql, and opens nothing but the function', () => {
  const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const migration = read('supabase/migrations/20261223090000_study_items.sql');
  const block = migration.slice(migration.indexOf('create table if not exists public.user_study_items')).trim();
  assert.ok(read('supabase/schema.sql').includes(block), 'schema.sql carries the same statements');
  assert.match(block, /revoke all on public\.user_study_items from public, anon, authenticated;/);
  assert.deepEqual([...block.matchAll(/^grant .*$/gm)].map(([line]) => line), ['grant execute on function public.merge_study_items(jsonb, bigint) to authenticated;']);
  const rollback = read('supabase/rollback/20261223_study_items.sql');
  assert.match(rollback, /drop function if exists public\.merge_study_items\(jsonb, bigint\);\s+drop table if exists public\.user_study_items;/);
  const verify = read('scripts/verify-schema.mjs');
  assert.equal((verify.match(/reportStudyItems\(/g) || []).length, 3, 'defined once, called on both paths');
});

test('the stored key names stay as they were, so nothing saved before v85 is lost', () => {
  assert.deepEqual([MINED_KEY, SHADOWING_SESSION_KEY, STUDY_STATE_STORAGE_KEY], ['n2_mined_sentences_v1', 'n2_shadowing_session_v1', 'n2_study_state_v1']);
});

// --- the mistake notebook (v86) ------------------------------------------------------------

test('the whole mistake notebook follows the account, not only its newest entries', async () => {
  reset();
  const [phone, laptop] = [withNotebook(mistakes(1500)), withNotebook(mistakes(10, 2000))];
  for (const device of [phone, laptop, phone]) await syncOn(device);
  for (const device of [phone, laptop]) assert.equal(Object.keys(notebookOf(device)).length, 1510);
  assert.equal(remote.doc.notebook, undefined, 'none of it in the one document');
  // An answer on the laptop: one entry goes out, one comes in.
  await later();
  laptop.setItem('n2_mistake_notebook_v1', JSON.stringify({ v: 1, items: { ...notebookOf(laptop), 'k1d1:q7': { s: 1, w: 1, t: new Date().toISOString(), c: null } } }));
  await syncOn(laptop);
  assert.deepEqual(sentItems(remote.requests.at(-1), 'notebook'), ['k1d1:q7']);
  await syncOn(phone);
  assert.deepEqual(Object.keys(remote.answers.at(-1).notebook.s), ['k1d1:q7']);
  assert.equal(notebookOf(phone)['k1d1:q7'].s, 1);
});

test('a device coming from v85 sends its whole notebook once', async () => {
  reset();
  const items = mistakes(600);
  const synced = Object.fromEntries(Object.entries(items).slice(-400).map(([key, { s, w, t }]) => [key, { t: Date.parse(t), v: [s, w, 0] }]));
  const seen = Object.fromEntries(Object.entries(synced).map(([key, { t, v }]) => [key, JSON.stringify([t, v])]));
  const phone = withNotebook(items, { [STUDY_STATE_STORAGE_KEY]: JSON.stringify({ v: 1, users: { [USER.id]: { format: sync.SLOT_FORMAT, seen: { notebook: seen }, pending: {} } } }) });
  // Until the migration runs, the document still holds what v85 kept there, some of it from a
  // device this one has not met: that comes with the rows, and is not taken for sent.
  remote.doc = { notebook: { t: 2e12, s: { ...synced, 'v1d1:q0': { t: 1.7e12, v: [0, 1, 0] } } } };
  await syncOn(phone);
  assert.equal(remote.rows.size, 600);
  assert.equal(notebookOf(phone)['v1d1:q0'], undefined);
  const { length } = remote.requests;
  await syncOn(phone);
  assert.deepEqual(remote.requests.slice(length).map(({ changes }) => changes), [{}], 'and only once');
});
