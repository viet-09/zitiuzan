// Static checks of 20261219180000_activity_sync.sql, its mirror in supabase/schema.sql, its
// rollback and scripts/verify-schema.mjs. The behaviour itself runs against a real Postgres
// in tests/activity-sync.db.test.mjs (needs SCHEMA_TEST_PG).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const MIGRATION = 'supabase/migrations/20261219180000_activity_sync.sql';
const migration = read(MIGRATION);
const schema = read('supabase/schema.sql');
const rollback = read('supabase/rollback/20261219_activity_sync.sql');

function fnBody(sql, name) {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} must be defined`);
  return sql.slice(start, sql.indexOf('$$;', sql.indexOf('$$', start) + 2));
}

test('it needs the v52 migration first, and only the v57 exam scoring, v58 AI tutor, v60 exam sittings and v77 exam cards ones come after it', () => {
  const files = fs.readdirSync(path.join(root, 'supabase/migrations')).filter((name) => name.endsWith('.sql')).sort();
  assert.deepEqual(files.slice(files.indexOf(path.basename(MIGRATION)) + 1), ['20261220090000_exam_scoring.sql', '20261220120000_ai_tutor.sql', '20261221090000_exam_sittings.sql', '20261222090000_exam_cards.sql', '20261222120000_drop_unused_tables.sql', '20261222150000_feedback.sql']);
  assert.match(migration, /apply supabase\/migrations\/20261219150000_study_state\.sql before 20261219180000_activity_sync\.sql/);
});

test('every statement is mirrored in schema.sql, function bodies included, each defined once', () => {
  const statements = migration.split('\n').filter((line) => /^(alter|create|revoke|grant|drop) /.test(line));
  assert.ok(statements.length >= 14);
  for (const line of statements) assert.ok(schema.includes(line), `schema.sql lacks: ${line}`);
  for (const name of ['study_state_merge', 'merge_activity_days']) {
    assert.equal(fnBody(schema, name), fnBody(migration, name), `${name} differs`);
    assert.equal(schema.split(`create or replace function public.${name}(`).length, 2, `${name} defined once`);
  }
});

test('it is re-runnable', () => {
  for (const line of migration.split('\n')) {
    if (/^create table /.test(line)) assert.match(line, /create table if not exists/);
    if (/^create index /.test(line)) assert.match(line, /create index if not exists/);
    if (/^create (or replace )?function /.test(line)) assert.match(line, /create or replace function/);
    if (/^create policy /.test(line)) assert.match(migration, new RegExp(`drop policy if exists ${line.match(/create policy ("[^"]+")/)[1]}`));
  }
  for (const name of [...migration.matchAll(/add constraint (\w+)/g)].map((match) => match[1])) {
    assert.match(migration, new RegExp(`drop constraint if exists ${name};`), name);
  }
});

test('browsers read their own activity and write it only through the RPC, within caps', () => {
  for (const [name, sql] of [['migration', migration], ['schema.sql', schema]]) {
    assert.match(sql, /alter table public\.user_activity_days enable row level security;/, name);
    assert.match(sql, /revoke all on public\.user_activity_days from public, anon, authenticated;/, name);
    assert.match(sql, /grant select \(log_id, day, t, data\) on public\.user_activity_days to authenticated;/, name);
    assert.doesNotMatch(sql, /grant (insert|update|delete)[^;]*user_activity_days/i, name);
    assert.match(sql, /"activity days read self"[\s\S]*?using \(auth\.uid\(\) = user_id\)/, name);
    assert.match(sql, /revoke all on function public\.merge_activity_days\(text, jsonb\) from public, anon;/, name);
    assert.match(sql, /grant execute on function public\.merge_activity_days\(text, jsonb\) to authenticated;/, name);
  }
  const rpc = fnBody(migration, 'merge_activity_days');
  assert.match(rpc, /security definer set search_path = public, pg_temp/);
  assert.match(rpc, /v_user\s+uuid := auth\.uid\(\)/);
  assert.match(rpc, /> 62 then/);
  assert.match(rpc, /octet_length\(\(entry\.value -> 'v'\)::text\) > 1024/);
  assert.match(rpc, /least\(greatest\(floor\(\(entry\.value ->> 't'\)::numeric\), 0\), v_now\)/, 'times clamped to the server clock');
  assert.match(rpc, /v_rows > 1200/);
  assert.match(migration, /octet_length\(data::text\) <= 1024/);
});

test('the set merge is one pass and keeps removals', () => {
  const merge = fnBody(migration, 'study_state_merge');
  assert.doesNotMatch(merge, /7776000000/, 'removals are not forgotten by age');
  assert.doesNotMatch(merge, /v_items := v_items \|\|/, 'no copy of the whole set per item');
  assert.match(merge, /full join/);
  assert.match(merge, /octet_length\(v_items::text\) > 40000/);
  assert.match(merge, /octet_length\(v_doc::text\) > 65536/);
});

test('the rollback drops the activity table and RPC and restores the v52 merge', () => {
  assert.match(rollback, /drop function if exists public\.merge_activity_days\(text, jsonb\);/);
  assert.match(rollback, /drop table if exists public\.user_activity_days;/);
  assert.equal(fnBody(rollback, 'study_state_merge'), fnBody(read('supabase/migrations/20261219150000_study_state.sql'), 'study_state_merge'));
  assert.match(read('supabase/rollback/20261219_study_state.sql'), /20261219_activity_sync\.sql\s*\n-- \(roll that one back first\)/);
});

test('scripts/verify-schema.mjs reports the v53 schema', () => {
  const script = read('scripts/verify-schema.mjs');
  assert.match(script, /const activitySyncQuery = `/);
  assert.match(script, /'activity_sync', \$\{activitySyncQuery\}/);
  assert.match(script, /ACTIVITY SYNC \(20261219180000\)/);
  assert.equal((script.match(/reportActivitySync\(/g) || []).length, 3, 'defined once, called on both paths');
});
