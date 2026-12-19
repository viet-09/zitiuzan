// v58 (20261220120000_ai_tutor) against a real Postgres: the shared explanation cache
// (service role only, expiry, replacement, key and size guards), the rollback, and what
// scripts/verify-schema.mjs reports. Skipped without SCHEMA_TEST_PG, so `npm test` stays
// offline:
//
//   SCHEMA_TEST_PG='postgres://postgres@localhost:5432/postgres' node --test tests/ai-tutor.db.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { openSchemaDb, refused, skip } from './helpers/schema-db.mjs';

const DB = `ai_tutor_${process.pid}`;
const A = '00000000-0000-4000-8000-0000000000a8';
const MIGRATION = 'supabase/migrations/20261220120000_ai_tutor.sql';
const key = (text) => createHash('sha256').update(text).digest('hex');

let ctx;
const db = () => ctx.db;

test.before(async () => {
  if (skip) return;
  ctx = await openSchemaDb(DB);
  await db().query(`insert into auth.users (id) values ('${A}')`);
});

test.after(async () => {
  if (skip) return;
  await ctx?.close();
});

test('the service role stores, reads and replaces an explanation; hits are counted', { skip }, async () => {
  const k = key('word');
  await ctx.as('service_role', null, async (q) => {
    const get = () => q('select public.ai_cache_get($1) as body', [k]).then(({ rows: [row] }) => row.body);
    assert.equal(await get(), null, 'a miss is null');
    await q('select public.ai_cache_put($1, $2, $3, $4)', [k, 'explain.word', 'Nghĩa là ...', 86400]);
    assert.equal(await get(), 'Nghĩa là ...');
    assert.equal(await get(), 'Nghĩa là ...');
    const { rows: [row] } = await q('select hits, mode, expires_at > now() + interval \'23 hours\' as day from public.ai_explanation_cache where cache_key = $1', [k]);
    assert.deepEqual(row, { hits: 2, mode: 'explain.word', day: true });
    await q('select public.ai_cache_put($1, $2, $3, $4)', [k, 'explain.word', 'Bản mới', 86400]);
    assert.equal(await get(), 'Bản mới', 'a later answer replaces the old one');
  }, { commit: true });
});

test('an expired explanation is never served and is dropped by the next write', { skip }, async () => {
  const old = key('old');
  await db().query(`insert into public.ai_explanation_cache (cache_key, mode, body, expires_at) values ($1, 'tutor.explain', 'cũ', now() - interval '1 minute')`, [old]);
  await ctx.as('service_role', null, async (q) => {
    assert.equal((await q('select public.ai_cache_get($1) as body', [old])).rows[0].body, null);
    await q('select public.ai_cache_put($1, $2, $3, $4)', [key('new'), 'tutor.explain', 'mới', 3600]);
  }, { commit: true });
  const { rows: [row] } = await db().query('select count(*)::int as n from public.ai_explanation_cache where cache_key = $1', [old]);
  assert.equal(row.n, 0);
});

test('keys must be digests, ttl is bounded, a huge body is refused', { skip }, async () => {
  await ctx.as('service_role', null, async (q) => {
    await refused(q('select public.ai_cache_put($1, $2, $3, $4)', ['user:123', 'x', 'y', 3600]), /sha-256/);
    await refused(q('select public.ai_cache_put($1, $2, $3, $4)', [key('a'), 'x', 'y', 30]), /ttl/);
    await refused(q('select public.ai_cache_put($1, $2, $3, $4)', [key('a'), 'x', 'y', 999999]), /ttl/);
    await refused(q('select public.ai_cache_put($1, $2, $3, $4)', [key('a'), 'x', 'y'.repeat(16001), 3600]), /ai_explanation_cache_body_check/);
    await refused(q('select public.ai_cache_put($1, $2, $3, $4)', [key('a'), 'x', '', 3600]), /ai_explanation_cache_body_check/);
  });
});

test('browsers can neither read the cache nor call its functions', { skip }, async () => {
  for (const [role, sub] of [['authenticated', A], ['anon', null]]) {
    await ctx.as(role, sub, async (q) => {
      await refused(q('select * from public.ai_explanation_cache'), /permission denied/);
      await refused(q('select public.ai_cache_get($1)', [key('word')]), /permission denied/);
      await refused(q('select public.ai_cache_put($1, $2, $3, $4)', [key('x'), 'explain.word', 'poison', 3600]), /permission denied/);
    });
  }
});

test('the migration runs on a v57 database, again cleanly, and the rollback undoes it', { skip }, async () => {
  const before = await openSchemaDb(`${DB}_v57`, { through: '20261220090000_exam_scoring.sql' });
  try {
    const migration = ctx.read(MIGRATION);
    await before.db.query(migration);
    await before.db.query(migration);
    await before.db.query(ctx.read('supabase/rollback/20261220_ai_tutor.sql'));
    const { rows: [gone] } = await before.db.query(`select to_regclass('public.ai_explanation_cache') as t,
      to_regprocedure('public.ai_cache_get(text)') as g, to_regprocedure('public.ai_cache_put(text,text,text,integer)') as p,
      to_regprocedure('public.consume_ai_budget(uuid,integer,integer)') is not null as budget`);
    assert.deepEqual(gone, { t: null, g: null, p: null, budget: true });
    await before.db.query(migration);
  } finally {
    await before.close();
  }
});

test('scripts/verify-schema.mjs finds the v58 schema complete and closed to browsers', { skip }, async () => {
  const script = ctx.read('scripts/verify-schema.mjs');
  const query = /const aiTutorQuery = `([\s\S]*?)`;/.exec(script)[1];
  const { rows: [{ state }] } = await db().query(`select ${query} as state`);
  assert.deepEqual(state, {
    has_cache_table: true, has_cache_get_rpc: true, has_cache_put_rpc: true, cache_rls: true,
    browser_can_read_cache: false, browser_can_use_cache_rpcs: false,
  });
  const before = await openSchemaDb(`${DB}_old`, { through: '20261220090000_exam_scoring.sql' });
  try {
    const { rows: [{ state: old }] } = await before.db.query(`select ${query} as state`);
    assert.deepEqual(old, {
      has_cache_table: false, has_cache_get_rpc: false, has_cache_put_rpc: false, cache_rls: false,
      browser_can_read_cache: false, browser_can_use_cache_rpcs: false,
    });
  } finally {
    await before.close();
  }
});
