// v60 (20261221090000_exam_sittings) against a real Postgres: a real mock-exam sitting the
// server started, marked when an answer is shown during it, judged and spent at hand-in;
// service role only; the rollback; and what scripts/verify-schema.mjs reports. Skipped
// without SCHEMA_TEST_PG, so `npm test` stays offline:
//
//   SCHEMA_TEST_PG='postgres://postgres@localhost:5432/postgres' node --test tests/exam-sittings.db.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { openSchemaDb, refused, skip } from './helpers/schema-db.mjs';

const DB = `exam_sittings_${process.pid}`;
const A = '00000000-0000-4000-8000-0000000000a9';
const B = '00000000-0000-4000-8000-0000000000b9';
const MIGRATION = 'supabase/migrations/20261221090000_exam_sittings.sql';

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

const one = (q, sql, params) => q(sql, params).then(({ rows: [row] }) => Object.values(row)[0]);

test('a clean sitting is "clean" once, a peeked one "checked", anything else "unknown"', { skip }, async () => {
  await ctx.as('service_role', null, async (q) => {
    const start = (user = A, sitting = '2019-12') => one(q, 'select public.start_exam_sitting($1, $2, $3)', [user, 'N2', sitting]);
    const verdict = (id, user = A, sitting = '2019-12') => one(q, 'select public.exam_sitting_verdict($1, $2, $3, $4)', [user, id, 'N2', sitting]);
    const clean = await start();
    assert.match(clean, /^[0-9a-f-]{36}$/);
    assert.equal(await verdict(clean), 'clean');
    assert.equal(await verdict(clean), 'clean', 'reading changes nothing');
    // Another learner, another exam, a made-up id or none: unknown.
    assert.equal(await verdict(clean, B), 'unknown');
    assert.equal(await verdict(clean, A, '2020-07'), 'unknown');
    assert.equal(await verdict('00000000-0000-4000-8000-000000000000'), 'unknown');
    assert.equal(await verdict(null), 'unknown');
    // Handed in: the id is spent.
    await q('select public.close_exam_sitting($1, $2)', [A, clean]);
    assert.equal(await verdict(clean), 'unknown');

    // An answer shown during an open sitting of that exam marks it (and only it).
    const peeked = await start();
    const other = await start(A, '2020-07');
    const theirs = await start(B);
    assert.equal(await one(q, 'select public.mark_exam_sittings_checked($1, $2, $3)', [A, 'N2', '2019-12']), 1, 'the spent one is not marked again');
    assert.equal(await verdict(peeked), 'checked');
    assert.equal(await verdict(other, A, '2020-07'), 'clean');
    assert.equal(await verdict(theirs, B), 'clean');
    // Older than 12 hours: no longer a sitting in progress.
    await q(`update public.exam_sittings set started_at = now() - interval '13 hours' where id = $1`, [other]);
    assert.equal(await verdict(other, A, '2020-07'), 'unknown');
    await refused(q('select public.start_exam_sitting(null, $1, $2)', ['N2', '2019-12']), /user id required/);
  });
});

test('at most 30 sittings a day, and rows older than two days go', { skip }, async () => {
  await ctx.as('service_role', null, async (q) => {
    await q(`delete from public.exam_sittings where user_id = $1`, [B]);
    await q(`insert into public.exam_sittings (user_id, jlpt_level, sitting, started_at) values ($1, 'N2', 'old', now() - interval '3 days')`, [B]);
    for (let i = 0; i < 30; i += 1) assert.ok(await one(q, 'select public.start_exam_sitting($1, $2, $3)', [B, 'N2', '2019-12']));
    assert.equal(await one(q, 'select public.start_exam_sitting($1, $2, $3)', [B, 'N2', '2019-12']), null);
    assert.equal(await one(q, `select count(*)::int from public.exam_sittings where user_id = $1 and sitting = 'old'`, [B]), 0);
  });
});

test('browsers can neither read the sittings nor call their functions', { skip }, async () => {
  for (const role of ['authenticated', 'anon']) {
    await ctx.as(role, role === 'anon' ? null : A, async (q) => {
      await refused(q('select * from public.exam_sittings'), /permission denied/);
      await refused(q('select public.start_exam_sitting($1, $2, $3)', [A, 'N2', '2019-12']), /permission denied/);
      await refused(q('select public.mark_exam_sittings_checked($1, $2, $3)', [A, 'N2', '2019-12']), /permission denied/);
      await refused(q('select public.exam_sitting_verdict($1, null, $2, $3)', [A, 'N2', '2019-12']), /permission denied/);
      await refused(q('select public.close_exam_sitting($1, null)', [A]), /permission denied/);
    });
  }
});

test('the migration runs on a v58 database, again cleanly, and the rollback undoes it', { skip }, async () => {
  const before = await openSchemaDb(`${DB}_v58`, { through: '20261220120000_ai_tutor.sql' });
  try {
    const migration = ctx.read(MIGRATION);
    await before.db.query(migration);
    await before.db.query(migration);
    await before.db.query(ctx.read('supabase/rollback/20261221_exam_sittings.sql'));
    const { rows: [gone] } = await before.db.query(`select to_regclass('public.exam_sittings') as t,
      to_regprocedure('public.start_exam_sitting(uuid,text,text)') as s, to_regprocedure('public.exam_sitting_verdict(uuid,uuid,text,text)') as v,
      to_regclass('public.exam_attempts') is not null as attempts, to_regprocedure('public.consume_exam_checks(uuid,integer)') is not null as checks`);
    assert.deepEqual(gone, { t: null, s: null, v: null, attempts: true, checks: true });
    await before.db.query(migration);
  } finally {
    await before.close();
  }
  // Before v57 (no exam_attempts.mode) it refuses to run.
  const older = await openSchemaDb(`${DB}_v56`, { through: '20261219180000_activity_sync.sql' });
  try {
    await refused(older.db.query(ctx.read(MIGRATION)), /apply supabase\/migrations\/20261220090000_exam_scoring\.sql before/);
  } finally {
    await older.close();
  }
});

test('scripts/verify-schema.mjs finds the v60 schema complete and closed to browsers', { skip }, async () => {
  const script = ctx.read('scripts/verify-schema.mjs');
  const query = /const examSittingsQuery = `([\s\S]*?)`;/.exec(script)[1];
  const { rows: [{ state }] } = await db().query(`select ${query} as state`);
  assert.deepEqual(state, {
    has_sittings_table: true, has_sitting_rpcs: true, sittings_rls: true,
    browser_can_read_sittings: false, browser_can_use_sitting_rpcs: false,
  });
  const before = await openSchemaDb(`${DB}_old`, { through: '20261220120000_ai_tutor.sql' });
  try {
    const { rows: [{ state: old }] } = await before.db.query(`select ${query} as state`);
    assert.deepEqual(old, {
      has_sittings_table: false, has_sitting_rpcs: false, sittings_rls: false,
      browser_can_read_sittings: false, browser_can_use_sitting_rpcs: false,
    });
  } finally {
    await before.close();
  }
});
