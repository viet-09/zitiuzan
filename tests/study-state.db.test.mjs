// v52 (20261219150000_study_state) against a real Postgres: the study state that
// follows the learner (RLS, grants, caps, the per-key merge and its clock clamp) and
// the leaderboard's standing streak. Skipped without SCHEMA_TEST_PG, so `npm test`
// stays offline:
//
//   SCHEMA_TEST_PG='postgres://postgres@localhost:5432/postgres' node --test tests/study-state.db.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { openSchemaDb, refused, skip } from './helpers/schema-db.mjs';

const DB = `study_state_${process.pid}`;
const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b1';
const C = '00000000-0000-4000-8000-0000000000c1';
const DAY = 86_400_000;

let ctx;
const db = () => ctx.db;

test.before(async () => {
  if (skip) return;
  ctx = await openSchemaDb(DB);
  await db().query(`insert into auth.users (id) values ('${A}'), ('${B}'), ('${C}')`);
});

test.after(async () => {
  if (skip) return;
  await ctx?.close();
});

const merge = (q, changes) => q('select public.merge_study_state($1::jsonb) as result', [JSON.stringify(changes)])
  .then(({ rows: [row] }) => row.result);
/** The pure merge with a fixed server clock. */
const pure = async (doc, changes, now) => (await db().query('select public.study_state_merge($1::jsonb, $2::jsonb, $3) as doc',
  [JSON.stringify(doc), JSON.stringify(changes), now])).rows[0].doc;
const reset = () => db().query('delete from public.user_study_state');

test('a learner reads and merges only their own study state; browsers cannot write the table', { skip }, async () => {
  await reset();
  await ctx.as('authenticated', A, async (q) => {
    const result = await merge(q, { listeningRate: { t: Date.now(), v: 1.25 } });
    assert.equal(result.doc.listeningRate.v, 1.25);
    assert.ok(Math.abs(result.now - Date.now()) < 60_000, 'the server clock comes back in ms');
  }, { commit: true });
  await ctx.as('authenticated', A, async (q) => {
    const { rows } = await q('select user_id, doc from public.user_study_state');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].doc.listeningRate.v, 1.25);
    await refused(q(`update public.user_study_state set doc = '{}' where user_id = '${A}'`), /permission denied/);
    await refused(q(`delete from public.user_study_state where user_id = '${A}'`), /permission denied/);
    await refused(q(`insert into public.user_study_state (user_id, doc) values ('${B}', '{}')`), /permission denied/);
    await refused(q(`select public.study_state_merge('{}', '{}', 0)`), /permission denied/);
  });
  await ctx.as('authenticated', B, async (q) => {
    const { rows } = await q('select * from public.user_study_state');
    assert.deepEqual(rows, [], 'B sees nothing of A');
    const result = await merge(q, {});
    assert.deepEqual(result.doc, {}, 'B starts empty');
  });
  await ctx.as('anon', null, async (q) => {
    await refused(q('select * from public.user_study_state'), /permission denied/);
    await refused(q(`select public.merge_study_state('{}')`), /permission denied/);
  });
});

test('reading with no changes writes nothing', { skip }, async () => {
  await reset();
  await ctx.as('authenticated', C, (q) => merge(q, {}), { commit: true });
  const { rows } = await db().query(`select 1 from public.user_study_state where user_id = '${C}'`);
  assert.deepEqual(rows, []);
});

test('values merge key by key, newest first; a timestamp from the future is clamped to the server clock', { skip }, async () => {
  await reset();
  const year = 365 * DAY;
  // A device whose clock is a year ahead writes first...
  await ctx.as('authenticated', A, (q) => merge(q, { scheduler: { t: Date.now() + year, v: { retention: 0.95 } } }), { commit: true });
  const { rows: [stored] } = await db().query(`select (doc -> 'scheduler' ->> 't')::bigint as t from public.user_study_state where user_id = '${A}'`);
  assert.ok(Number(stored.t) <= Date.now() + 1000, 'stored at the server time, not a year ahead');
  await new Promise((resolve) => setTimeout(resolve, 30));
  // ...and an honest device that changes it afterwards wins, and keeps the other keys.
  await ctx.as('authenticated', A, (q) => merge(q, { scheduler: { t: Date.now(), v: { retention: 0.85 } }, studyMinutes: { t: Date.now(), v: 60 } }), { commit: true });
  // An older change arriving late loses.
  const result = await ctx.as('authenticated', A, (q) => merge(q, { scheduler: { t: Date.now() - DAY, v: { retention: 0.8 } } }), { commit: true });
  assert.deepEqual(result.doc.scheduler.v, { retention: 0.85 });
  assert.equal(result.doc.studyMinutes.v, 60);
});

test('the pure merge: ties settle the same way in any order; kinds and bad input', { skip }, async () => {
  const now = 1_800_000_000_000;
  const one = { x: { t: 5, v: 'apple' } };
  const two = { x: { t: 5, v: 'banana' } };
  assert.deepEqual(await pure(await pure({}, one, now), two, now), await pure(await pure({}, two, now), one, now));
  // A null value is a value too (a cleared setting).
  assert.equal((await pure({ x: { t: 1, v: 3 } }, { x: { t: 2, v: null } }, now)).x.v, null);
  // A set replaces a value of the same key and vice versa, newest by the key's time.
  const set = await pure({ x: { t: 1, v: 3 } }, { x: { t: 2, s: { a: { t: 2, v: 1 } } } }, now);
  assert.deepEqual(set.x, { t: 2, s: { a: { t: 2, v: 1 } } });
  for (const bad of [[], { 'Bad-Key': { t: 1, v: 1 } }, { x: { v: 1 } }, { x: { t: 'soon', v: 1 } }, { x: { t: 1, s: [] } }, { x: { t: 1, s: { a: { v: 1 } } } }]) {
    await assert.rejects(pure({}, bad, now), /study_state_invalid/, JSON.stringify(bad));
  }
  await assert.rejects(pure({}, { x: { t: 1, v: 'x'.repeat(40_001) } }, now), /study_state_too_large/);
  const many = Object.fromEntries(Array.from({ length: 33 }, (_, index) => [`k${index}`, { t: 1, v: index }]));
  await assert.rejects(pure({}, many, now), /too many keys/);
  const big = Object.fromEntries(['a', 'b'].map((key) => [key, { t: 1, v: 'y'.repeat(35_000) }]));
  await assert.rejects(pure({}, big, now), /study_state_too_large/, 'the row as a whole stays under 64 KB');
});

test('sets merge item by item with removals; removals are kept; over the cap the newest items stay', { skip }, async () => {
  const now = 1_800_000_000_000;
  // Device A bookmarks k1 and k2; device B, offline, removes k1 later and adds k3.
  let doc = await pure({}, { bookmarks: { t: now - 50, s: { k1: { t: now - 60, v: 1 }, k2: { t: now - 50, v: 1 } } } }, now);
  doc = await pure(doc, { bookmarks: { t: now - 10, s: { k1: { t: now - 20, v: null }, k3: { t: now - 10, v: 1 } } } }, now);
  // A's stale re-send of k1 (older than the removal) does not bring it back.
  doc = await pure(doc, { bookmarks: { t: now - 60, s: { k1: { t: now - 60, v: 1 } } } }, now);
  assert.deepEqual(doc.bookmarks.s, { k1: { t: now - 20, v: null }, k2: { t: now - 50, v: 1 }, k3: { t: now - 10, v: 1 } });
  // A future item time is clamped too.
  doc = await pure(doc, { bookmarks: { t: now, s: { k4: { t: now + 10 * DAY, v: 1 } } } }, now);
  assert.equal(doc.bookmarks.s.k4.t, now);
  // 91 days later the removal of k1 is still there (since v53: kept until the set is full).
  const later = now + 91 * DAY;
  doc = await pure(doc, { bookmarks: { t: later, s: { k5: { t: later, v: 1 } } } }, later);
  assert.deepEqual(Object.keys(doc.bookmarks.s).sort(), ['k1', 'k2', 'k3', 'k4', 'k5']);
  assert.equal(doc.bookmarks.s.k1.v, null);
  // Over 40,000 bytes, the oldest items go first.
  const items = Object.fromEntries(Array.from({ length: 900 }, (_, index) => [`item-${String(index).padStart(4, '0')}`, { t: now - 1000 + index, v: [1, 2, 3, 'x'.repeat(20)] }]));
  const capped = await pure({}, { notebook: { t: now, s: items } }, now);
  const kept = Object.keys(capped.notebook.s);
  assert.ok(kept.length < 900 && kept.length > 500, `kept ${kept.length}`);
  assert.ok(kept.includes('item-0899') && !kept.includes('item-0000'), 'the newest are kept');
  assert.ok(Buffer.byteLength(JSON.stringify(capped.notebook)) <= 41_000);
});

test('the RPC refuses an oversized or malformed change without storing anything', { skip }, async () => {
  await reset();
  await ctx.as('authenticated', B, async (q) => {
    await refused(merge(q, { x: { t: Date.now(), v: 'z'.repeat(100_000) } }), /study_state_invalid|study_state_too_large/);
    await refused(q(`select public.merge_study_state('[1]'::jsonb)`), /study_state_invalid/);
    await refused(merge(q, { 'drop table': { t: 1, v: 1 } }), /study_state_invalid/);
  }, { commit: true });
  const { rows } = await db().query('select 1 from public.user_study_state');
  assert.deepEqual(rows, []);
});

test('the leaderboard shows a streak only while it covers yesterday or today (Tokyo), and writes nothing', { skip }, async () => {
  const tokyoToday = (await db().query(`select (now() at time zone 'Asia/Tokyo')::date::text as d`)).rows[0].d;
  const shift = (days) => {
    const date = new Date(`${tokyoToday}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };
  await db().query(`insert into public.learning_progress (user_id, lesson_id, category_id) values ('${C}', 'k1d1', 'kanji') on conflict do nothing`);
  const board = async (last, frozen = null) => {
    await db().query(`update public.user_profiles set display_name = 'C', streak = 5, last_study_date = $1, streak_frozen_through = $2 where user_id = '${C}'`, [last, frozen]);
    return ctx.as('authenticated', A, async (q) => {
      const { rows } = await q('select user_id, streak from public.get_leaderboard(100)');
      const avatar = await q(`select * from public.get_leaderboard_avatar('${B}')`);
      return { row: rows.find((row) => row.user_id === C), board: rows, avatarB: avatar.rows.length };
    });
  };
  assert.equal((await board(tokyoToday)).row.streak, 5, 'studied today');
  assert.equal((await board(shift(-1))).row.streak, 5, 'studied yesterday: today is still open');
  assert.equal((await board(shift(-2))).row.streak, 0, 'the day before yesterday: the streak has lapsed');
  assert.equal((await board(shift(-3), shift(-1))).row.streak, 5, 'a rest day covered yesterday');
  const { rows: [stored] } = await db().query(`select streak from public.user_profiles where user_id = '${C}'`);
  assert.equal(stored.streak, 5, 'the read changed nothing');

  // A learner shown only for a lapsed streak (no lessons) leaves the board, and their photo with it.
  await db().query(`update public.user_profiles set display_name = 'B', streak = 3, last_study_date = $1 where user_id = '${B}'`, [shift(-5)]);
  let result = await board(tokyoToday);
  assert.equal(result.board.some((row) => row.user_id === B), false);
  assert.equal(result.avatarB, 0);
  await db().query(`update public.user_profiles set last_study_date = $1 where user_id = '${B}'`, [tokyoToday]);
  result = await board(tokyoToday);
  assert.equal(result.board.find((row) => row.user_id === B)?.streak, 3);
  assert.equal(result.avatarB, 1);
});

test('the v52 migration runs again cleanly, and its rollback restores the previous schema', { skip }, async () => {
  const migration = ctx.read('supabase/migrations/20261219150000_study_state.sql');
  const rollback = ctx.read('supabase/rollback/20261219_study_state.sql');
  await db().query(migration);
  await db().query('begin');
  try {
    await db().query(rollback);
    const { rows: [gone] } = await db().query(`select to_regclass('public.user_study_state') as t, to_regprocedure('public.merge_study_state(jsonb)') as f`);
    assert.deepEqual(gone, { t: null, f: null });
    await db().query(`update public.user_profiles set streak = 4, last_study_date = current_date - 30 where user_id = '${C}'`);
    await db().query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: A, role: 'authenticated' })]);
    await db().query('set local role authenticated');
    const { rows } = await db().query('select user_id, streak from public.get_leaderboard(100)');
    assert.equal(rows.find((row) => row.user_id === C)?.streak, 4, 'the previous board shows the stored streak');
  } finally {
    await db().query('rollback');
  }
});

test('scripts/verify-schema.mjs finds the v52 schema complete and closed to browsers', { skip }, async () => {
  const script = ctx.read('scripts/verify-schema.mjs');
  const query = /const studyStateQuery = `([\s\S]*?)`;/.exec(script)[1];
  const { rows: [{ state }] } = await db().query(`select ${query} as state`);
  assert.deepEqual(state, {
    has_study_state_table: true, has_merge_rpc: true, study_state_rls: true, browser_can_write_study_state: [],
    anon_can_read_study_state: false, browser_can_run_internal_merge: false, leaderboard_streak_standing: true,
  });
  // And before the migration it reports what is missing, without failing.
  const before = await openSchemaDb(`${DB}_old`, { through: '20261219120000_fsrs_streak.sql' });
  try {
    const { rows: [{ state: old }] } = await before.db.query(`select ${query} as state`);
    assert.deepEqual(old, {
      has_study_state_table: false, has_merge_rpc: false, study_state_rls: false, browser_can_write_study_state: [],
      anon_can_read_study_state: false, browser_can_run_internal_merge: false, leaderboard_streak_standing: false,
    });
  } finally {
    await before.close();
  }
});

test('the client merge (js/study-state-sync.js mergeDocs) agrees with the server on random changes', { skip }, async () => {
  const { mergeDocs } = await import('../js/study-state-sync.js');
  const now = 1_800_000_000_000;
  let seed = 52;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const value = () => [random(5), `s${random(4)}`, null, true][random(4)];
  const change = () => {
    const changes = {};
    for (const key of ['alpha', 'beta', 'gamma'].filter(() => random(2))) {
      changes[key] = random(3)
        ? { t: now - 10_000 + random(20_000), v: value() }
        : { t: now - random(5000), s: Object.fromEntries(['x', 'y', 'z'].filter(() => random(2)).map((id) => [id, { t: now - 10_000 + random(20_000), v: random(3) ? value() : null }])) };
    }
    return changes;
  };
  let client = {};
  let serverDoc = {};
  for (let round = 0; round < 60; round += 1) {
    const changes = change();
    client = mergeDocs(client, changes, now);
    serverDoc = await pure(serverDoc, changes, now);
    assert.deepEqual(client, serverDoc, `round ${round}: ${JSON.stringify(changes)}`);
  }
});
