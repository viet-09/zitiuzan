// Static checks of 20261220120000_ai_tutor.sql (v58), its mirror in supabase/schema.sql,
// its rollback and scripts/verify-schema.mjs. The behaviour runs against a real Postgres
// in tests/ai-tutor.db.test.mjs (needs SCHEMA_TEST_PG).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const MIGRATION = 'supabase/migrations/20261220120000_ai_tutor.sql';
const migration = read(MIGRATION);
const schema = read('supabase/schema.sql');
const rollback = read('supabase/rollback/20261220_ai_tutor.sql');

function fnBody(sql, name) {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} must be defined`);
  return sql.slice(start, sql.indexOf('$$;', sql.indexOf('$$', start) + 2));
}

test('only the v60 exam sittings and v77 exam cards migrations come after it, and it needs the AI budget one first', () => {
  const files = fs.readdirSync(path.join(root, 'supabase/migrations')).filter((name) => name.endsWith('.sql')).sort();
  assert.deepEqual(files.slice(files.indexOf(path.basename(MIGRATION)) + 1), ['20261221090000_exam_sittings.sql', '20261222090000_exam_cards.sql', '20261222120000_drop_unused_tables.sql', '20261222150000_feedback.sql']);
  assert.match(migration, /apply supabase\/migrations\/20261218090000_abuse_limits\.sql before 20261220120000_ai_tutor\.sql/);
});

test('every statement is mirrored in schema.sql, function bodies included, each defined once', () => {
  const statements = migration.split('\n').filter((line) => /^(alter|create|revoke|grant|drop|update) /.test(line));
  assert.ok(statements.length >= 9);
  for (const line of statements) assert.ok(schema.includes(line), `schema.sql lacks: ${line}`);
  for (const name of ['ai_cache_get', 'ai_cache_put']) {
    assert.equal(fnBody(schema, name), fnBody(migration, name), `${name} differs`);
    assert.equal(schema.split(`create or replace function public.${name}(`).length, 2, `${name} defined once`);
  }
});

test('it is re-runnable', () => {
  for (const line of migration.split('\n')) {
    if (/^create table /.test(line)) assert.match(line, /create table if not exists/);
    if (/^create index /.test(line)) assert.match(line, /create index if not exists/);
    if (/^create (or replace )?function /.test(line)) assert.match(line, /create or replace function/);
  }
});

test('the cache is closed to browsers and holds no user id', () => {
  for (const [name, sql] of [['migration', migration], ['schema.sql', schema]]) {
    assert.match(sql, /alter table public\.ai_explanation_cache enable row level security;/, name);
    assert.match(sql, /revoke all on public\.ai_explanation_cache from public, anon, authenticated;/, name);
    for (const fn of ['ai_cache_get\\(text\\)', 'ai_cache_put\\(text, text, text, integer\\)']) {
      assert.match(sql, new RegExp(`revoke all on function public\\.${fn} from public, anon, authenticated;`), `${name} ${fn}`);
      assert.match(sql, new RegExp(`grant execute on function public\\.${fn} to service_role;`), `${name} ${fn}`);
    }
  }
  const table = migration.slice(migration.indexOf('create table if not exists public.ai_explanation_cache'), migration.indexOf(');', migration.indexOf('create table if not exists public.ai_explanation_cache')));
  assert.doesNotMatch(table, /user_id|auth\.users/);
  assert.match(table, /cache_key ~ '\^\[0-9a-f\]\{64\}\$'/, 'keys are digests, not free text');
  assert.doesNotMatch(migration, /create policy/);
  for (const name of ['ai_cache_get', 'ai_cache_put']) assert.match(fnBody(migration, name), /security definer set search_path = public, pg_temp/);
});

test('the rollback drops only the v58 objects', () => {
  for (const pattern of [
    /drop function if exists public\.ai_cache_put\(text, text, text, integer\);/,
    /drop function if exists public\.ai_cache_get\(text\);/,
    /drop table if exists public\.ai_explanation_cache;/,
  ]) assert.match(rollback, pattern);
  assert.doesNotMatch(rollback, /ai_call_ledger|consume_ai_budget/);
});

test('scripts/verify-schema.mjs reports the v58 schema', () => {
  const script = read('scripts/verify-schema.mjs');
  assert.match(script, /const aiTutorQuery = `/);
  assert.match(script, /'ai_tutor', \$\{aiTutorQuery\}/);
  assert.match(script, /AI TUTOR \(20261220120000\)/);
  assert.equal((script.match(/reportAiTutor\(/g) || []).length, 3, 'defined once, called on both paths');
});
