// Static checks of 20261220090000_exam_scoring.sql, its mirror in supabase/schema.sql, its
// rollback and scripts/verify-schema.mjs. The behaviour runs against a real Postgres in
// tests/exam-scoring.db.test.mjs (needs SCHEMA_TEST_PG).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const MIGRATION = 'supabase/migrations/20261220090000_exam_scoring.sql';
const migration = read(MIGRATION);
const schema = read('supabase/schema.sql');
const rollback = read('supabase/rollback/20261220_exam_scoring.sql');

function fnBody(sql, name) {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} must be defined`);
  return sql.slice(start, sql.indexOf('$$;', sql.indexOf('$$', start) + 2));
}

test('it comes after the v53 migration and needs it first', () => {
  const files = fs.readdirSync(path.join(root, 'supabase/migrations')).filter((name) => name.endsWith('.sql')).sort();
  // v58's 20261220120000_ai_tutor.sql is newer (tests/ai-tutor-schema.test.mjs).
  assert.ok(files.indexOf(path.basename(MIGRATION)) > files.indexOf('20261219180000_activity_sync.sql'));
  assert.match(migration, /apply supabase\/migrations\/20261219180000_activity_sync\.sql before 20261220090000_exam_scoring\.sql/);
});

test('every statement is mirrored in schema.sql, function bodies included, each defined once', () => {
  const statements = migration.split('\n').filter((line) => /^(alter|create|revoke|grant|drop|update) /.test(line));
  assert.ok(statements.length >= 16);
  for (const line of statements) assert.ok(schema.includes(line), `schema.sql lacks: ${line}`);
  for (const name of ['exam_estimate_from_score', 'consume_exam_checks']) {
    assert.equal(fnBody(schema, name), fnBody(migration, name), `${name} differs`);
    assert.equal(schema.split(`create or replace function public.${name}(`).length, 2, `${name} defined once`);
  }
  // The mirror comes after exam_attempts is created.
  assert.ok(schema.indexOf('add column if not exists estimate jsonb') > schema.indexOf('create table if not exists public.exam_attempts'));
});

test('it is re-runnable', () => {
  for (const line of migration.split('\n')) {
    if (/^create table /.test(line)) assert.match(line, /create table if not exists/);
    if (/^create (or replace )?function /.test(line)) assert.match(line, /create or replace function/);
    if (/add column /.test(line)) assert.match(line, /add column if not exists/);
  }
  for (const name of [...migration.matchAll(/add constraint (\w+)/g)].map((match) => match[1])) {
    assert.match(migration, new RegExp(`drop constraint if exists ${name};`), name);
  }
  assert.match(migration, /where estimate is null and jsonb_typeof\(score -> 'bySection'\) = 'object';/, 'the backfill only fills what is missing');
});

test('browsers can neither write an attempt nor spend or read practice checks', () => {
  for (const [name, sql] of [['migration', migration], ['schema.sql', schema]]) {
    assert.doesNotMatch(sql, /grant (insert|update|delete)[^;]*exam_attempts/i, name);
    assert.match(sql, /alter table public\.exam_check_ledger enable row level security;/, name);
    assert.match(sql, /revoke all on public\.exam_check_ledger from public, anon, authenticated;/, name);
    assert.match(sql, /revoke all on function public\.consume_exam_checks\(uuid, integer\) from public, anon, authenticated;/, name);
    assert.match(sql, /grant execute on function public\.consume_exam_checks\(uuid, integer\) to service_role;/, name);
  }
  const rpc = fnBody(migration, 'consume_exam_checks');
  assert.match(rpc, /security definer set search_path = public, pg_temp/);
  assert.match(rpc, /\(now\(\) at time zone 'Asia\/Tokyo'\)::date/);
  assert.match(rpc, /where public\.exam_check_ledger\.check_count < p_max/);
  const estimate = fnBody(migration, 'exam_estimate_from_score');
  assert.match(estimate, /language sql immutable set search_path = public, pg_temp/);
  assert.doesNotMatch(estimate, /security definer/);
});

test('the rollback drops every v57 object and keeps the attempts', () => {
  for (const pattern of [
    /drop function if exists public\.consume_exam_checks\(uuid, integer\);/,
    /drop table if exists public\.exam_check_ledger;/,
    /drop column if exists estimate;/, /drop column if exists mode;/, /drop column if exists section_ms;/,
    /drop function if exists public\.exam_estimate_from_score\(jsonb\);/,
  ]) assert.match(rollback, pattern);
  assert.doesNotMatch(rollback, /drop table if exists public\.exam_attempts|delete from/);
});

test('scripts/verify-schema.mjs reports the v57 schema', () => {
  const script = read('scripts/verify-schema.mjs');
  assert.match(script, /const examScoringQuery = `/);
  assert.match(script, /'exam_scoring', \$\{examScoringQuery\}/);
  assert.match(script, /EXAM SCORING \(20261220090000\)/);
  assert.equal((script.match(/reportExamScoring\(/g) || []).length, 3, 'defined once, called on both paths');
});

test('exam-check is deployed with the other functions', () => {
  assert.match(read('scripts/link-and-deploy.mjs'), /'exam-review', 'exam-check', 'exam-review-explain'/);
});
