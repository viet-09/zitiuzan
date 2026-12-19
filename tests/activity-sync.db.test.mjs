// v53 (20261219180000_activity_sync) against a real Postgres: the one-pass study state merge
// (removals kept, cost of a large request, the same winner as the client on ties) and the
// activity of every device (RLS, grants, caps, newest version per row, the row cap). Skipped
// without SCHEMA_TEST_PG, so `npm test` stays offline:
//
//   SCHEMA_TEST_PG='postgres://postgres@localhost:5432/postgres' node --test tests/activity-sync.db.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { openSchemaDb, refused, skip } from './helpers/schema-db.mjs';

const DB = `activity_sync_${process.pid}`;
const A = '00000000-0000-4000-8000-0000000000a3';
const B = '00000000-0000-4000-8000-0000000000b3';
const DAY = 86_400_000;
const LOG = 'log-phone-0001';

let ctx;
const db = () => ctx.db;

test.before(async () => {
  if (skip) return;
  ctx = await openSchemaDb(DB);
  await db().query(`insert into auth.users (id) values ('${A}'), ('${B}')`);
});

test.after(async () => {
  if (skip) return;
  await ctx?.close();
});

const pure = async (doc, changes, now) => (await db().query('select public.study_state_merge($1::jsonb, $2::jsonb, $3) as doc',
  [JSON.stringify(doc), JSON.stringify(changes), now])).rows[0].doc;
const mergeDays = (q, log, days) => q('select public.merge_activity_days($1, $2::jsonb) as result', [log, JSON.stringify(days)])
  .then(({ rows: [row] }) => row.result);
const utcDay = (offset = 0) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
const day = (s, a = 0, c = 0, l = [], n = {}, w = {}) => ({ s, a, c, l, n, w });

// --- the study state merge -----------------------------------------------------------------

test('a removal is kept past 90 days, so a device seeding an old bookmark cannot bring it back', { skip }, async () => {
  const now = 1_800_000_000_000;
  let doc = await pure({}, { bookmarks: { t: now - 200 * DAY, s: { k1: { t: now - 200 * DAY, v: null }, k2: { t: now - 300 * DAY, v: 1 } } } }, now - 200 * DAY);
  doc = await pure(doc, { bookmarks: { t: now, s: { k3: { t: now, v: 1 } } } }, now);
  assert.deepEqual(doc.bookmarks.s.k1, { t: now - 200 * DAY, v: null });
  doc = await pure(doc, { bookmarks: { t: 1, s: { k1: { t: 1, v: 1 } } } }, now);
  assert.equal(doc.bookmarks.s.k1.v, null);
});

test('a large set merges in one pass: a 60 KB request of small items stays cheap', { skip }, async () => {
  const items = Object.fromEntries(Array.from({ length: 3300 }, (_, i) => [i.toString(36), { t: 1, v: 1 }]));
  await db().query('delete from public.user_study_state');
  const started = performance.now();
  await ctx.as('authenticated', A, (q) => q('select public.merge_study_state($1::jsonb)', [JSON.stringify({ a: { t: 1, s: items } })]), { commit: true });
  await ctx.as('authenticated', A, (q) => q('select public.merge_study_state($1::jsonb)', [JSON.stringify({ a: { t: 2, s: items } })]), { commit: true });
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 300, `two merges of 3,300 items took ${elapsed.toFixed(0)} ms (v52: about 1,600 ms)`);
  // Over the key's cap, as before: the newest items stay within 40,000 bytes.
  const { rows: [{ count, bytes }] } = await db().query(`select (select count(*)::int from jsonb_object_keys(doc -> 'a' -> 's')) as count,
    octet_length((doc -> 'a' -> 's')::text) as bytes from public.user_study_state`);
  assert.ok(count > 1000 && count < 3300 && bytes <= 40000, `${count} items, ${bytes} bytes`);
});

test('the client merge agrees with the server, ties on objects and odd characters included', { skip }, async () => {
  const { mergeDocs, jsonbText } = await import('../js/study-state-sync.js');
  // jsonb prints exactly as the client predicts.
  for (const value of [{ b: 1, aa: [1, 'x', null, true], a: { z: 0.5, y: -2 } }, 'a"b\\c\n\u0001é😀', 1e21, 1.5e-7, [], {}, { 'é': 1, z: 2 }]) {
    const { rows: [{ text }] } = await db().query('select $1::jsonb::text as text', [JSON.stringify(value)]);
    assert.equal(jsonbText(value), text, JSON.stringify(value));
  }
  const now = 1_800_000_000_000;
  let seed = 53;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const values = [
    { retention: 0.9, maxDays: 365 }, { retention: 0.85, maxDays: 400 }, { b: 1, aa: 2 }, { aa: 1, b: 3 },
    ['k:日', 'g:のに'], ['k:日'], 'ア', '～', '😀', 0.75, 1.25, null, true, 3,
  ];
  const value = () => values[random(values.length)];
  const change = () => {
    const changes = {};
    for (const key of ['alpha', 'beta', 'gamma'].filter(() => random(2))) {
      changes[key] = random(3)
        ? { t: now - random(3), v: value() }
        : { t: now - random(3), s: Object.fromEntries(['x', 'y', 'z'].filter(() => random(2)).map((id) => [id, { t: now - random(3), v: value() }])) };
    }
    return changes;
  };
  let client = {};
  let server = {};
  for (let round = 0; round < 120; round += 1) {
    const changes = change();
    client = mergeDocs(client, changes, now);
    server = await pure(server, changes, now);
    assert.deepEqual(client, server, `round ${round}: ${JSON.stringify(changes)}`);
  }
});

// --- the activity of every device -----------------------------------------------------------

test('a learner reads only their own activity and writes it only through the RPC', { skip }, async () => {
  await db().query('delete from public.user_activity_days');
  await ctx.as('authenticated', A, async (q) => {
    const result = await mergeDays(q, LOG, { [utcDay()]: { t: Date.now(), v: day(600, 10, 8, ['k1d1'], { kanji: 10 }, { kanji: 2 }) } });
    assert.equal(result.written, 1);
    assert.ok(Math.abs(result.now - Date.now()) < 60_000);
  }, { commit: true });
  await ctx.as('authenticated', A, async (q) => {
    const { rows } = await q('select log_id, day::text, data from public.user_activity_days');
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0].data.l, ['k1d1']);
    await refused(q(`update public.user_activity_days set data = '{}'`), /permission denied/);
    await refused(q(`delete from public.user_activity_days`), /permission denied/);
    await refused(q(`insert into public.user_activity_days (user_id, log_id, day, t, data) values ('${B}', 'log-xxxxxxxx', current_date, 1, '{}')`), /permission denied/);
    await refused(q('select user_id from public.user_activity_days'), /permission denied/);
  });
  await ctx.as('authenticated', B, async (q) => {
    const { rows } = await q('select log_id from public.user_activity_days');
    assert.deepEqual(rows, [], 'B sees nothing of A');
    // B writing under A's log id only ever writes B's own rows.
    await mergeDays(q, LOG, { [utcDay()]: { t: Date.now(), v: day(1) } });
  }, { commit: true });
  const { rows: owners } = await db().query(`select user_id::text from public.user_activity_days where log_id = '${LOG}' order by user_id`);
  assert.deepEqual(owners.map((row) => row.user_id), [A, B]);
  await ctx.as('anon', null, async (q) => {
    await refused(q('select log_id from public.user_activity_days'), /permission denied/);
    await refused(mergeDays(q, LOG, {}), /permission denied/);
  });
});

test('the newest version of a day wins; times are clamped; days outside the window are skipped', { skip }, async () => {
  await db().query('delete from public.user_activity_days');
  const today = utcDay();
  const read = async () => (await db().query(`select day::text, t, data from public.user_activity_days where user_id = '${A}' and log_id = '${LOG}' order by day`)).rows;
  await ctx.as('authenticated', A, (q) => mergeDays(q, LOG, { [today]: { t: Date.now() - 1000, v: day(300, 5, 4) } }), { commit: true });
  // A keepalive sent earlier arrives late: its older version does not win.
  await ctx.as('authenticated', A, (q) => mergeDays(q, LOG, { [today]: { t: Date.now() - 5000, v: day(100, 1, 1) } }), { commit: true });
  assert.equal((await read())[0].data.s, 300);
  // A device a year ahead: stored at the server's now, so the next honest write wins.
  await ctx.as('authenticated', A, (q) => mergeDays(q, LOG, { [today]: { t: Date.now() + 365 * DAY, v: day(400, 6, 5) } }), { commit: true });
  assert.ok(Number((await read())[0].t) <= Date.now() + 1000);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await ctx.as('authenticated', A, (q) => mergeDays(q, LOG, { [today]: { t: Date.now(), v: day(450, 7, 6) } }), { commit: true });
  assert.equal((await read())[0].data.s, 450);
  const result = await ctx.as('authenticated', A, (q) => mergeDays(q, LOG, {
    [utcDay(-500)]: { t: Date.now(), v: day(60) }, [utcDay(5)]: { t: Date.now(), v: day(60) }, [utcDay(-30)]: { t: Date.now(), v: day(60) },
  }), { commit: true });
  assert.equal(result.written, 1, 'only the day inside the window');
  assert.deepEqual((await read()).map((row) => row.day), [utcDay(-30), today]);
});

test('malformed or oversized requests are refused without storing anything', { skip }, async () => {
  await db().query('delete from public.user_activity_days');
  await ctx.as('authenticated', A, async (q) => {
    await refused(mergeDays(q, 'short', {}), /activity_invalid/);
    await refused(mergeDays(q, 'bad id with spaces', {}), /activity_invalid/);
    await refused(q(`select public.merge_activity_days('${LOG}', '[]'::jsonb)`), /activity_invalid/);
    await refused(mergeDays(q, LOG, { yesterday: { t: 1, v: day(1) } }), /activity_invalid/);
    await refused(mergeDays(q, LOG, { [utcDay()]: { t: 1, v: [1, 2] } }), /activity_invalid/);
    await refused(mergeDays(q, LOG, { [utcDay()]: { v: day(1) } }), /activity_invalid/);
    await refused(mergeDays(q, LOG, { [utcDay()]: { t: 1, v: day(1, 0, 0, Array.from({ length: 80 }, (_, i) => `lesson-${i}`)) } }), /activity_invalid/);
    const many = Object.fromEntries(Array.from({ length: 63 }, (_, i) => [utcDay(-i), { t: 1, v: day(1) }]));
    await refused(mergeDays(q, LOG, many), /activity_too_large/);
  }, { commit: true });
  const { rows } = await db().query('select 1 from public.user_activity_days');
  assert.deepEqual(rows, []);
});

test('a learner keeps at most 1,200 rows: the oldest days go first', { skip }, async () => {
  await db().query('delete from public.user_activity_days');
  // 20 logs (sign-ins) over the same 62 days: 1,240 rows offered.
  for (let log = 0; log < 20; log += 1) {
    const days = Object.fromEntries(Array.from({ length: 62 }, (_, i) => [utcDay(-i), { t: Date.now(), v: day(60) }]));
    await ctx.as('authenticated', A, (q) => mergeDays(q, `log-device-${String(log).padStart(4, '0')}`, days), { commit: true });
  }
  const { rows: [{ count, oldest }] } = await db().query(`select count(*)::int as count, min(day)::text as oldest from public.user_activity_days where user_id = '${A}'`);
  assert.equal(count, 1200);
  assert.equal(oldest, utcDay(-59), 'the 40 rows of the two oldest days went');
  const { rows: [{ today }] } = await db().query(`select count(*)::int as today from public.user_activity_days where user_id = '${A}' and day = $1`, [utcDay()]);
  assert.equal(today, 20, "today's rows stay");
});

test('the v53 migration runs again cleanly, and its rollback restores the v52 schema', { skip }, async () => {
  const migration = ctx.read('supabase/migrations/20261219180000_activity_sync.sql');
  const rollback = ctx.read('supabase/rollback/20261219_activity_sync.sql');
  await db().query(migration);
  await db().query('begin');
  try {
    await db().query(rollback);
    const { rows: [gone] } = await db().query(`select to_regclass('public.user_activity_days') as t, to_regprocedure('public.merge_activity_days(text,jsonb)') as f`);
    assert.deepEqual(gone, { t: null, f: null });
    const now = 1_800_000_000_000;
    const doc = await pure({ bookmarks: { t: 1, s: { k1: { t: now - 100 * DAY, v: null } } } }, { bookmarks: { t: now, s: {} } }, now);
    assert.deepEqual(doc.bookmarks.s, {}, 'the v52 merge forgets old removals again');
    // And the migration applies again on top of the rollback.
    await db().query(migration);
    const { rows: [back] } = await db().query(`select to_regclass('public.user_activity_days') is not null as t`);
    assert.equal(back.t, true);
  } finally {
    await db().query('rollback');
  }
});

test('scripts/verify-schema.mjs finds the v53 schema complete and closed to browsers', { skip }, async () => {
  const script = ctx.read('scripts/verify-schema.mjs');
  const query = /const activitySyncQuery = `([\s\S]*?)`;/.exec(script)[1];
  const { rows: [{ state }] } = await db().query(`select ${query} as state`);
  assert.deepEqual(state, {
    has_activity_table: true, has_activity_rpc: true, activity_rls: true, browser_can_write_activity: [],
    anon_can_read_activity: false, anon_can_merge_activity: false, study_state_merge_keeps_removals: true,
  });
  const before = await openSchemaDb(`${DB}_old`, { through: '20261219150000_study_state.sql' });
  try {
    const { rows: [{ state: old }] } = await before.db.query(`select ${query} as state`);
    assert.deepEqual(old, {
      has_activity_table: false, has_activity_rpc: false, activity_rls: false, browser_can_write_activity: [],
      anon_can_read_activity: false, anon_can_merge_activity: false, study_state_merge_keeps_removals: false,
    });
  } finally {
    await before.close();
  }
});
