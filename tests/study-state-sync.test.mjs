// The study state that follows the learner (js/study-state-sync.js): the merge rules
// (shared with public.study_state_merge), change capture and application per key, and
// the runtime against a scripted server through the real supabase-js client: two
// devices of one learner, clock skew, removals, an old schema, offline, an account
// switch mid-request, preview, size caps and the keepalive flush.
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
const { STUDY_STATE_STORAGE_KEY } = await import('../js/account-storage.js');
const { normalizeScheduler } = await import('../js/review-load.js');
const { notebookSyncItems } = await import('../js/mistake-notebook.js');
const { getSettings } = await import('../js/store.js');

const { mergeEntry, mergeDocs, boundChanges, withoutAcknowledged, captureChanges, applyDocument, ADAPTERS } = sync;
const DAY = 86_400_000;

// --- a scripted merge_study_state: the server's rules, its clock and its failures ---------
const remote = { doc: {}, skew: 0, missing: false, refuse: null, hold: null, requests: [] };
const serverNow = () => Date.now() + remote.skew;
server.rpc.merge_study_state = async ({ body }, json) => {
  remote.requests.push(body?.p_changes);
  if (remote.missing) return json({ code: 'PGRST202', message: 'Could not find the function public.merge_study_state(p_changes) in the schema cache' }, 404);
  if (remote.hold) await remote.hold;
  const changes = body?.p_changes || {};
  if (remote.refuse && Object.keys(changes).includes(remote.refuse)) {
    return json({ code: '22023', message: `study_state_invalid: ${remote.refuse}` }, 400);
  }
  remote.doc = mergeDocs(remote.doc, changes, serverNow());
  return json({ doc: remote.doc, now: serverNow() });
};

function device(storage, user = USER) {
  current = storage;
  sync.resetStudyStateSync({ storage });
  return { storage, user };
}
const json = (storage, key, fallback = null) => JSON.parse(storage.getItem(key) || 'null') ?? fallback;
const pendingOf = (storage, userId = USER.id) => json(storage, STUDY_STATE_STORAGE_KEY, { users: {} }).users[userId]?.pending || {};
function resetRemote() {
  Object.assign(remote, { doc: {}, skew: 0, missing: false, refuse: null, hold: null, requests: [] });
  setOnline(true);
}
const ctxFor = (storage, offset = 0) => ({ storage, settings: { get: getSettings, set: (patch) => {
  current = storage;
  const next = { ...json(storage, 'n2_settings_v2', {}), ...patch };
  storage.setItem('n2_settings_v2', JSON.stringify(next));
} }, adapters: ADAPTERS, offset });

// --- the merge ---------------------------------------------------------------------

test('values: the newest time wins, ties go to the larger JSON text in any order, future times are clamped', () => {
  assert.deepEqual(mergeEntry({ t: 5, v: 'old' }, { t: 9, v: 'new' }), { t: 9, v: 'new' });
  assert.deepEqual(mergeEntry({ t: 9, v: 'new' }, { t: 5, v: 'old' }), { t: 9, v: 'new' });
  const tie = [mergeEntry(mergeEntry(undefined, { t: 3, v: 'a' }), { t: 3, v: 'b' }), mergeEntry(mergeEntry(undefined, { t: 3, v: 'b' }), { t: 3, v: 'a' })];
  assert.deepEqual(tie[0], tie[1]);
  // A device a year ahead: stored at the server's now, so an honest later write beats it.
  const now = 1_800_000_000_000;
  const skewed = mergeEntry(undefined, { t: now + 365 * DAY, v: 'skewed' }, now);
  assert.equal(skewed.t, now);
  assert.equal(mergeEntry(skewed, { t: now + 1000, v: 'honest' }, now + 1000).v, 'honest');
  assert.deepEqual(mergeEntry({ t: 1, v: 1 }, { t: 2 }), { t: 2, v: null }, 'a missing value is null (cleared)');
  assert.deepEqual(mergeEntry({ t: 1, v: 1 }, { v: 2 }), { t: 1, v: 1 }, 'an entry without a time is ignored');
  assert.deepEqual(mergeDocs({}, { 'Bad Key': { t: 1, v: 1 }, good: { t: 1, v: 2 } }), { good: { t: 1, v: 2 } });
});

test('sets: items merge one by one, a removal beats an older add and is not forgotten with age, kinds replace by time', () => {
  const now = 1_000;
  let entry = mergeEntry(undefined, { t: 10, s: { k1: { t: 10, v: 1 }, k2: { t: 10, v: 1 } } }, now);
  entry = mergeEntry(entry, { t: 20, s: { k1: { t: 20, v: null }, k3: { t: 20, v: 1 } } }, now);
  entry = mergeEntry(entry, { t: 15, s: { k1: { t: 15, v: 1 } } }, now);
  assert.deepEqual(entry.s, { k1: { t: 20, v: null }, k2: { t: 10, v: 1 }, k3: { t: 20, v: 1 } });
  assert.equal(entry.t, 20);
  const later = mergeEntry(entry, { t: now, s: {} }, 20 + 91 * DAY);
  assert.deepEqual(later.s.k1, { t: 20, v: null }, 'since v53 a removal is kept until the set runs out of room');
  assert.deepEqual(mergeEntry({ t: 1, v: 5 }, { t: 2, s: { a: { t: 2, v: 1 } } }), { t: 2, s: { a: { t: 2, v: 1 } } });
  assert.deepEqual(mergeEntry({ t: 1, s: { a: { t: 1, v: 1 } } }, { t: 2, v: 'x' }), { t: 2, v: 'x' });
});

test('a request stays within the caps: a big set keeps its newest items, an oversized value waits', () => {
  const items = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`item-${i}`, { t: i, v: [1, 2, 3] }]));
  const { changes, skipped } = boundChanges({ notebook: { t: 1999, s: items }, huge: { t: 1, v: 'x'.repeat(50_000) }, small: { t: 1, v: 1 } });
  assert.deepEqual(skipped, ['huge']);
  assert.ok(JSON.stringify(changes.notebook).length <= sync.KEY_BYTES_LIMIT);
  assert.ok(changes.notebook.s['item-1999'] && !changes.notebook.s['item-0']);
  assert.deepEqual(changes.small, { t: 1, v: 1 });
  const total = boundChanges(Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`k${i}`, { t: 1, v: 'y'.repeat(20_000) }])));
  assert.equal(Object.keys(total.changes).length, 2, 'the request as a whole stays under 60 KB');
});

test('what the server confirmed leaves the queue; what changed again meanwhile stays', () => {
  const sent = { a: { t: 1, v: 1 }, b: { t: 2, s: { x: { t: 2, v: 1 }, y: { t: 2, v: 1 } } } };
  const pending = { a: { t: 1, v: 1 }, b: { t: 3, s: { x: { t: 2, v: 1 }, y: { t: 3, v: null } } }, c: { t: 4, v: 2 } };
  assert.deepEqual(withoutAcknowledged(pending, sent), { b: { t: 3, s: { y: { t: 3, v: null } } }, c: { t: 4, v: 2 } });
});

// --- capture and apply, one device ------------------------------------------------------

test('first sight seeds what the device holds with an old time; later changes are stamped now; removals become tombstones', () => {
  const storage = deviceStorage(USER, {
    n2_bookmarks_v1: '["k1d1","g1d2"]',
    n2_settings_v2: JSON.stringify({ studyMinutes: 30, scheduler: normalizeScheduler({ retention: 0.95 }),
      resume: { lessonId: 'k1d1', part: 'lesson-practice', heading: '', ratio: 0.2, at: '2026-12-01T00:00:00.000Z' } }),
  });
  current = storage;
  const slot = {};
  captureChanges(slot, ctxFor(storage), 5_000);
  assert.deepEqual(slot.pending.bookmarks, { t: 1, s: { k1d1: { t: 1, v: 1 }, g1d2: { t: 1, v: 1 } } });
  assert.equal(slot.pending.scheduler.t, 1);
  assert.equal(slot.pending.scheduler.v.retention, 0.95);
  assert.equal(slot.pending.resume.t, Date.parse('2026-12-01T00:00:00.000Z'), 'a resume point seeds with its own time');
  assert.equal('studyMinutes' in slot.pending, false, 'a default is not sent');
  assert.equal('listeningRate' in slot.pending, false);

  slot.pending = {};
  storage.setItem('n2_bookmarks_v1', '["g1d2","v3d1"]');
  storage.setItem('n2_learning_prefs_v1', JSON.stringify({ listeningRate: 0.75, recentSearch: ['k:日', 'g:のに'] }));
  captureChanges(slot, ctxFor(storage), 9_000);
  assert.deepEqual(slot.pending.bookmarks.s, { v3d1: { t: 9_000, v: 1 }, k1d1: { t: 9_000, v: null } });
  assert.deepEqual(slot.pending.listeningRate, { t: 9_000, v: 0.75 });
  assert.deepEqual(slot.pending.recentSearch, { t: 9_000, v: ['k:日', 'g:のに'] });
  slot.pending = {};
  captureChanges(slot, ctxFor(storage), 10_000);
  assert.deepEqual(slot.pending, {}, 'nothing changed, nothing to send');
});

test('the notebook syncs its newest entries with their own answer times, corrected to the server clock', () => {
  const at = '2026-12-10T10:00:00.000Z';
  const storage = deviceStorage(USER, { n2_mistake_notebook_v1: JSON.stringify({ v: 1, items: {
    'k1d1:q0': { s: 3, w: 2, t: at, c: at },
    'k1d1:q1': { s: 1, w: 1, t: '2026-12-09T00:00:00.000Z', c: null },
  } }) });
  const slot = { seen: {} };
  captureChanges(slot, ctxFor(storage, 500), 1);
  assert.deepEqual(slot.pending.notebook.s['k1d1:q0'], { t: Date.parse(at) + 500, v: [3, 2, Math.floor(Date.parse(at) / 1000)] });
  // At most the newest NOTEBOOK_SYNC_LIMIT entries.
  const many = { v: 1, items: Object.fromEntries(Array.from({ length: 450 }, (_, i) => [`x:${i}`, { s: 0, w: 1, t: new Date(1e12 + i * 1000).toISOString(), c: null }])) };
  assert.equal(Object.keys(notebookSyncItems(many)).length, 400);
  assert.ok(notebookSyncItems(many)['x:449'] && !notebookSyncItems(many)['x:0']);
});

test('applying the account document: sets add and remove, the notebook only moves forward, values are checked, nothing echoes back', () => {
  const storage = deviceStorage(USER, {
    n2_bookmarks_v1: '["k1d1","g1d1"]',
    n2_mistake_notebook_v1: JSON.stringify({ v: 1, items: { 'k1d1:q0': { s: 1, w: 1, t: '2026-12-12T00:00:00.000Z', c: null } } }),
    n2_settings_v2: JSON.stringify({ onboarding: 'again' }),
  });
  current = storage;
  const ctx = ctxFor(storage);
  const slot = { seen: {} };
  captureChanges(slot, ctx, 1);
  slot.pending = {};
  const learnedAt = Date.parse('2026-12-11T00:00:00.000Z');
  const doc = {
    bookmarks: { t: 50, s: { g1d1: { t: 50, v: null }, v2d3: { t: 40, v: 1 }, 'bad id!': { t: 40, v: 1 } } },
    notebook: { t: 60, s: {
      'k1d1:q0': { t: learnedAt, v: [3, 1, learnedAt / 1000] }, // older than this device's answer: kept as is
      'k1d1:q9': { t: learnedAt, v: [3, 2, learnedAt / 1000] },
      'k1d1:junk': { t: learnedAt, v: 'nope' },
    } },
    scheduler: { t: 70, v: { retention: 0.85, reviewsPerDay: 'lots' } },
    studyMinutes: { t: 70, v: 45 }, // not an option: ignored
    onboarding: { t: 70, v: 'done' }, // this device asked to see the guide again: kept
    listeningRate: { t: 70, v: 1.25 },
    unknownKey: { t: 70, v: 1 },
  };
  const changed = applyDocument(doc, slot, ctx);
  assert.deepEqual(json(storage, 'n2_bookmarks_v1'), ['k1d1', 'v2d3']);
  const notebook = json(storage, 'n2_mistake_notebook_v1');
  assert.equal(notebook.items['k1d1:q0'].s, 1, 'the local answer is newer');
  assert.deepEqual([notebook.items['k1d1:q9'].s, notebook.items['k1d1:q9'].c], [3, new Date(learnedAt).toISOString()]);
  assert.equal(notebook.items['k1d1:junk'], undefined);
  const settings = json(storage, 'n2_settings_v2');
  assert.deepEqual(settings.scheduler, normalizeScheduler({ retention: 0.85 }));
  assert.equal(settings.studyMinutes, undefined);
  assert.equal(settings.onboarding, 'again');
  assert.equal(json(storage, 'n2_learning_prefs_v1').listeningRate, 1.25);
  assert.deepEqual(changed.sort(), ['bookmarks', 'listeningRate', 'notebook', 'scheduler']);
  slot.pending = {};
  captureChanges(slot, ctx, 99);
  assert.deepEqual(slot.pending, {}, 'what was applied is not sent back as a local change');
  // A device with no answer of its own takes the account's.
  storage.setItem('n2_settings_v2', '{}');
  applyDocument({ onboarding: { t: 70, v: 'done' } }, slot, ctx);
  assert.equal(json(storage, 'n2_settings_v2').onboarding, 'done');
  // Asking to see it again is never sent as a removal.
  storage.setItem('n2_settings_v2', JSON.stringify({ onboarding: 'again' }));
  slot.pending = {};
  captureChanges(slot, ctx, 100);
  assert.equal('onboarding' in slot.pending, false);
});

// --- the runtime: two devices of one learner -------------------------------------------

test('a bookmark and notebook progress made on one device appear on the other, and a removal follows', async () => {
  resetRemote();
  const phone = device(deviceStorage());
  phone.storage.setItem('n2_bookmarks_v1', '["k1d1"]');
  const learnedAt = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000).toISOString();
  phone.storage.setItem('n2_mistake_notebook_v1', JSON.stringify({ v: 1, items: { 'k1d1:q0': { s: 3, w: 1, t: learnedAt, c: learnedAt } } }));
  await sync.syncStudyState(USER.id);
  assert.deepEqual(Object.keys(remote.doc.bookmarks.s), ['k1d1']);
  assert.deepEqual(pendingOf(phone.storage), {}, 'confirmed changes leave the queue');
  assert.equal(sync.getStudySyncStatus().state, 'synced');

  const laptop = device(deviceStorage(USER, { n2_bookmarks_v1: '["g2d1"]' }));
  await sync.pullStudyState(USER.id);
  assert.deepEqual(json(laptop.storage, 'n2_bookmarks_v1'), ['g2d1', 'k1d1'], 'a set merges: nothing of either device is lost');
  assert.equal(json(laptop.storage, 'n2_mistake_notebook_v1').items['k1d1:q0'].c, learnedAt);

  // The laptop removes k1d1; the phone hears of it.
  laptop.storage.setItem('n2_bookmarks_v1', '["g2d1"]');
  await sync.syncStudyState(USER.id);
  device(phone.storage);
  await sync.pullStudyState(USER.id);
  assert.deepEqual(json(phone.storage, 'n2_bookmarks_v1'), ['g2d1']);
});

test('the resume point and study settings follow the learner; the newest wins', async () => {
  resetRemote();
  const phone = device(deviceStorage(USER, { n2_settings_v2: JSON.stringify({ studyMinutes: 60 }) }));
  await sync.syncStudyState(USER.id);
  phone.storage.setItem('n2_settings_v2', JSON.stringify({ studyMinutes: 60, resume: {
    lessonId: 'g3d2', part: 'lesson-practice', heading: '文法', ratio: 0.4, at: new Date().toISOString(), device: { id: 'phone-device-1', kind: 'phone' },
  } }));
  await sync.syncStudyState(USER.id);
  const laptop = device(deviceStorage(USER, { n2_settings_v2: JSON.stringify({ studyMinutes: 15 }) }));
  await sync.pullStudyState(USER.id);
  const settings = json(laptop.storage, 'n2_settings_v2');
  assert.equal(settings.resume.lessonId, 'g3d2');
  assert.equal(settings.resume.device.kind, 'phone');
  assert.equal(settings.studyMinutes, 60, "a device's choice from before it synced does not override the account's");
  const { resumePlaceLabel } = await import('../js/resume.js');
  assert.equal(resumePlaceLabel(settings.resume, { id: 'laptop-device-1', kind: 'computer' }), 'Luyện tập · 文法 trên điện thoại');
});

test('a device whose clock is wrong is corrected by the server clock it hears', async () => {
  resetRemote();
  remote.skew = -3 * 3_600_000; // this device runs three hours ahead of the server
  const phone = device(deviceStorage());
  await sync.syncStudyState(USER.id);
  assert.ok(Math.abs(sync.serverClockOffset() + 3 * 3_600_000) < 5_000);
  phone.storage.setItem('n2_learning_prefs_v1', JSON.stringify({ listeningRate: 0.75 }));
  sync.captureStudyState(USER.id);
  const stamped = pendingOf(phone.storage).listeningRate.t;
  assert.ok(Math.abs(stamped - serverNow()) < 5_000, 'stamped on the server clock, not three hours ahead');
  await sync.syncStudyState(USER.id);
  // The honest laptop changes it a moment later and wins.
  const laptop = device(deviceStorage());
  await sync.syncStudyState(USER.id);
  laptop.storage.setItem('n2_learning_prefs_v1', JSON.stringify({ listeningRate: 1.25 }));
  await sync.syncStudyState(USER.id);
  assert.equal(remote.doc.listeningRate.v, 1.25);
});

test('changes made while a request is out are kept and sent next', async () => {
  resetRemote();
  const phone = device(deviceStorage(USER, { n2_bookmarks_v1: '["k1d1"]' }));
  let release;
  remote.hold = new Promise((resolve) => { release = resolve; });
  const running = sync.syncStudyState(USER.id);
  await new Promise((resolve) => setTimeout(resolve, 20));
  phone.storage.setItem('n2_bookmarks_v1', '["k1d1","k2d2"]');
  release();
  await running;
  assert.deepEqual(json(phone.storage, 'n2_bookmarks_v1'), ['k1d1', 'k2d2'], 'the server answer does not undo it');
  assert.deepEqual(Object.keys(pendingOf(phone.storage).bookmarks.s), ['k2d2']);
  remote.hold = null;
  await sync.syncStudyState(USER.id);
  assert.deepEqual(Object.keys(remote.doc.bookmarks.s).sort(), ['k1d1', 'k2d2']);
});

test('an old database (no merge_study_state): everything stays on the device, quietly, and syncs once it exists', async () => {
  resetRemote();
  remote.missing = true;
  const phone = device(deviceStorage(USER, { n2_bookmarks_v1: '["k1d1"]' }));
  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    const status = await sync.syncStudyState(USER.id);
    assert.equal(status.state, 'local');
    assert.equal(status.serverSupportsState, false);
    const requests = remote.requests.length;
    await sync.syncStudyState(USER.id);
    assert.equal(remote.requests.length, requests, 'no second request until the back-off ends');
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(warnings, [], 'nothing is reported as an error');
  assert.ok(pendingOf(phone.storage).bookmarks, 'kept for later');
  assert.equal(sync.studyStatePendingCount(USER.id), 0, 'a sign-out does not warn about what the server cannot take');
  assert.equal(sync.syncStatusText(sync.getStudySyncStatus()), 'Chưa đồng bộ trên máy này');
  remote.missing = false;
  await sync.flushStudyState(USER.id);
  assert.deepEqual(Object.keys(remote.doc.bookmarks.s), ['k1d1']);
});

test('offline: nothing is sent and nothing is lost; back online it goes', async () => {
  resetRemote();
  const phone = device(deviceStorage(USER, { n2_bookmarks_v1: '["k1d1"]' }));
  setOnline(false);
  const status = await sync.syncStudyState(USER.id);
  assert.equal(status.state, 'offline');
  assert.equal(remote.requests.length, 0);
  assert.match(sync.syncStatusText(status), /^Ngoại tuyến · 1 thay đổi được giữ trên máy này/);
  assert.equal(sync.flushWithKeepalive(USER.id, { fetchImpl: () => assert.fail('no request offline') }), false);
  setOnline(true);
  await sync.syncStudyState(USER.id);
  assert.deepEqual(Object.keys(remote.doc.bookmarks.s), ['k1d1']);
  assert.deepEqual(pendingOf(phone.storage), {});
});

test('another account taking the device mid-request gets none of the first learner\'s state', async () => {
  resetRemote();
  remote.doc = { bookmarks: { t: 5, s: { secret: { t: 5, v: 1 } } } };
  const shared = device(deviceStorage(USER));
  let release;
  remote.hold = new Promise((resolve) => { release = resolve; });
  const running = sync.syncStudyState(USER.id);
  await new Promise((resolve) => setTimeout(resolve, 20));
  shared.storage.setItem('n2_storage_owner_v1', OTHER.id);
  shared.storage.setItem('n2_sb_session', JSON.stringify(sessionFor(OTHER)));
  release();
  await running;
  assert.equal(shared.storage.getItem('n2_bookmarks_v1'), null);
  assert.equal(sync.canSyncFor(USER.id), false);
});

test('a key the server refuses does not hold the others back, and is not sent again', async () => {
  resetRemote();
  remote.refuse = 'recentSearch';
  const phone = device(deviceStorage(USER, {
    n2_bookmarks_v1: '["k1d1"]',
    n2_learning_prefs_v1: JSON.stringify({ recentSearch: ['k:日'] }),
  }));
  const warn = console.warn;
  console.warn = () => {};
  try { await sync.syncStudyState(USER.id); } finally { console.warn = warn; }
  assert.deepEqual(Object.keys(remote.doc), ['bookmarks']);
  assert.deepEqual(pendingOf(phone.storage), {});
});

test('the keepalive flush sends what is pending with the session, and only when there is something', async () => {
  resetRemote();
  const phone = device(deviceStorage(USER, {
    n2_supabase_config_v1: JSON.stringify(server.config),
  }));
  await sync.syncStudyState(USER.id);
  const sent = [];
  const fetchImpl = (url, init) => { sent.push({ url, init }); return Promise.resolve(new Response('{}')); };
  assert.equal(sync.flushWithKeepalive(USER.id, { fetchImpl }), false, 'nothing pending');
  phone.storage.setItem('n2_bookmarks_v1', '["k9d9"]');
  assert.equal(sync.flushWithKeepalive(USER.id, { fetchImpl }), true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, `${server.config.url}/rest/v1/rpc/merge_study_state`);
  assert.equal(sent[0].init.keepalive, true);
  assert.equal(sent[0].init.headers.Authorization, 'Bearer fixture-access');
  assert.deepEqual(Object.keys(JSON.parse(sent[0].init.body).p_changes.bookmarks.s), ['k9d9']);
  assert.ok(pendingOf(phone.storage).bookmarks, 'still pending: the answer is never read');
});

test('the status line is calm and plain', () => {
  const now = new Date('2026-12-19T12:00:00Z');
  assert.equal(sync.syncStatusText({ state: 'synced', syncedAt: now.getTime() - 2 * 60_000, pending: 0 }, { now }), 'Đã đồng bộ · 2 phút trước');
  assert.equal(sync.syncStatusText({ state: 'synced', syncedAt: now.getTime() - 10_000, pending: 0 }, { now }), 'Đã đồng bộ · vừa xong');
  assert.equal(sync.syncStatusText({ state: 'pending', syncedAt: 1, pending: 2 }, { queued: 1, now }), 'Còn 3 thay đổi chờ đồng bộ');
  assert.equal(sync.syncStatusText({ state: 'offline', pending: 0 }), 'Ngoại tuyến · thay đổi mới sẽ tự đồng bộ khi có mạng');
  assert.equal(sync.syncStatusText({ state: 'error', pending: 1 }), 'Chưa đồng bộ được 1 thay đổi · sẽ tự thử lại');
  assert.equal(sync.syncStatusText({ state: 'syncing' }), 'Đang đồng bộ…');
  assert.equal(sync.syncStatusText({ state: 'preview' }), '');
});

test('signed out or in preview, nothing syncs', async () => {
  resetRemote();
  const signedOut = device(createFakeStorage({ n2_storage_owner_v1: USER.id, n2_bookmarks_v1: '["k1d1"]' }));
  await sync.syncStudyState(USER.id);
  assert.equal(remote.requests.length, 0);
  assert.equal(signedOut.storage.getItem(STUDY_STATE_STORAGE_KEY), null);
  // Preview (last: it lasts until the page reloads).
  device(deviceStorage(USER, { n2_bookmarks_v1: '["k1d1"]' }));
  const { enterPreview } = await import('../js/preview-mode.js');
  enterPreview();
  await sync.syncStudyState(USER.id);
  assert.equal(sync.flushWithKeepalive(USER.id, { fetchImpl: () => assert.fail('no request in preview') }), false);
  assert.equal(remote.requests.length, 0);
  assert.equal(sync.getStudySyncStatus().state, 'preview');
});
