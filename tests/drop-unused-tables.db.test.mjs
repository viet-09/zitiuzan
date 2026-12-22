// 20261222120000_drop_unused_tables: four tables of the first schema that nothing used are gone.
// The first test reads the files and runs everywhere; the second needs a real Postgres:
//
//   SCHEMA_TEST_PG='postgres://postgres@localhost:5432/postgres' node --test tests/drop-unused-tables.db.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openSchemaDb, refused, skip } from './helpers/schema-db.mjs';

const TABLES = ['kanji_gloss_cache', 'lesson_content_cache', 'tutor_messages', 'voice_messages'];
const A = '00000000-0000-4000-8000-0000000000da';
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const migration = read('supabase/migrations/20261222120000_drop_unused_tables.sql');
const schema = read('supabase/schema.sql');

/** Everything the catalog says about the tables: columns, checks, indexes, policies, triggers, access. */
const SHAPE = `
  select 'column' as kind, table_name || '.' || column_name as name,
         concat_ws(' ', ordinal_position, data_type, is_nullable, column_default) as def
    from information_schema.columns where table_schema = 'public' and table_name = any($1::name[])
  union all
  select 'constraint', c.relname || '.' || k.conname, pg_get_constraintdef(k.oid)
    from pg_constraint k join pg_class c on c.oid = k.conrelid
    where c.relnamespace = 'public'::regnamespace and c.relname = any($1::name[])
  union all
  select 'index', tablename || '.' || indexname, indexdef
    from pg_indexes where schemaname = 'public' and tablename = any($1::name[])
  union all
  select 'policy', tablename || '.' || policyname, concat_ws(' ', cmd, roles::text, qual, with_check)
    from pg_policies where schemaname = 'public' and tablename = any($1::name[])
  union all
  select 'trigger', c.relname || '.' || t.tgname, pg_get_triggerdef(t.oid)
    from pg_trigger t join pg_class c on c.oid = t.tgrelid
    where not t.tgisinternal and c.relnamespace = 'public'::regnamespace and c.relname = any($1::name[])
  union all
  select 'access', c.relname, concat_ws(' ', c.relrowsecurity, (select string_agg(a::text, ' ' order by a::text) from unnest(c.relacl) a))
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname = any($1::name[])
  order by 1, 2`;

test('schema.sql drops them the same way, and nothing in it brings them or the audio buckets back', () => {
  const block = migration.slice(migration.indexOf('do $$')).trim();
  assert.ok(schema.includes(block));
  const rest = schema.replace(block, '');
  for (const name of [...TABLES, 'insert into storage.buckets']) assert.ok(!rest.includes(name), `schema.sql still has: ${name}`);
});

test('a row in one table keeps all four; empty, they go; the rollback brings them back as they were', { skip }, async () => {
  const { db, close } = await openSchemaDb(`drop_unused_${process.pid}`, { through: '20261222090000_exam_cards.sql' });
  const shape = async () => (await db.query(SHAPE, [[...TABLES, 'tutor_messages_id_seq', 'voice_messages_id_seq']])).rows;
  const left = async () => (await db.query(`select tablename from pg_tables
    where schemaname = 'public' and tablename = any($1::name[]) order by 1`, [TABLES])).rows.map((row) => row.tablename);
  try {
    const before = await shape();
    assert.deepEqual(await left(), TABLES);

    await db.query(`insert into auth.users (id) values ('${A}')`);
    // voice_messages is the last one checked: by then the other three are dropped, and must come back.
    await db.query(`insert into public.voice_messages (user_id, topic, role, text) values ('${A}', 'free', 'user', 'x')`);
    await refused(db.query(migration), /public\.voice_messages is not empty: nothing was dropped/);
    assert.deepEqual(await left(), TABLES);

    await db.query('delete from public.voice_messages');
    await db.query(migration);
    assert.deepEqual(await shape(), []);
    await db.query(migration); // again: nothing left to do

    await db.query(read('supabase/rollback/20261222_drop_unused_tables.sql'));
    assert.deepEqual(await shape(), before);

    await db.query(schema);
    assert.deepEqual(await left(), []);
    // Rollbacks run newest first. The older one names the four tables too.
    await db.query(read('supabase/rollback/20261222_feedback.sql'));
    await db.query(read('supabase/rollback/20261219_security_hardening.sql'));
  } finally {
    await close();
  }
});
