// Static checks of 20261219150000_study_state.sql, its mirror in supabase/schema.sql, its
// rollback and scripts/verify-schema.mjs. The behaviour itself runs against a real
// Postgres in tests/study-state.db.test.mjs (needs SCHEMA_TEST_PG).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const MIGRATION = 'supabase/migrations/20261219150000_study_state.sql';
const migration = read(MIGRATION);
const schema = read('supabase/schema.sql');
const rollback = read('supabase/rollback/20261219_study_state.sql');

function fnBody(sql, name) {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} must be defined`);
  return sql.slice(start, sql.indexOf('$$;', sql.indexOf('$$', start) + 2));
}

test('it runs after the v51 migration, and only the v53, v57, v58, v60 and v77 migrations come after it', () => {
  const files = fs.readdirSync(path.join(root, 'supabase/migrations')).filter((name) => name.endsWith('.sql')).sort();
  const index = files.indexOf(path.basename(MIGRATION));
  assert.ok(index > files.indexOf('20261219120000_fsrs_streak.sql'));
  assert.deepEqual(files.slice(index + 1), ['20261219180000_activity_sync.sql', '20261220090000_exam_scoring.sql', '20261220120000_ai_tutor.sql', '20261221090000_exam_sittings.sql', '20261222090000_exam_cards.sql', '20261222120000_drop_unused_tables.sql', '20261222150000_feedback.sql']);
});

test('every statement of the migration is mirrored in schema.sql, function bodies included', () => {
  const statements = migration.split('\n').filter((line) => /^(alter|create|revoke|grant|drop) /.test(line));
  assert.ok(statements.length >= 15);
  for (const line of statements) assert.ok(schema.includes(line), `schema.sql lacks: ${line}`);
  for (const name of ['merge_study_state', 'get_leaderboard', 'get_leaderboard_avatar']) {
    assert.equal(fnBody(schema, name), fnBody(migration, name), `${name} differs`);
  }
  // study_state_merge is redefined by 20261219180000_activity_sync.sql; schema.sql holds that one.
  assert.equal(fnBody(schema, 'study_state_merge'), fnBody(read('supabase/migrations/20261219180000_activity_sync.sql'), 'study_state_merge'));
  // schema.sql defines the leaderboard once, after the rest-day column it reads.
  assert.equal(schema.split('create or replace function public.get_leaderboard(').length, 2);
  assert.ok(schema.indexOf('add column if not exists streak_frozen_through') < schema.indexOf('create or replace function public.get_leaderboard('));
});

test('it is re-runnable and refuses to run before the v51 migration', () => {
  for (const line of migration.split('\n')) {
    if (/^create table /.test(line)) assert.match(line, /create table if not exists/);
    if (/^create (or replace )?function /.test(line)) assert.match(line, /create or replace function/);
    if (/^create policy /.test(line)) assert.match(migration, new RegExp(`drop policy if exists ${line.match(/create policy ("[^"]+")/)[1]}`));
  }
  for (const name of [...migration.matchAll(/add constraint (\w+)/g)].map((match) => match[1])) {
    assert.match(migration, new RegExp(`drop constraint if exists ${name};`), name);
  }
  assert.match(migration, /apply supabase\/migrations\/20261219120000_fsrs_streak\.sql before/);
});

test('browsers read their own row and write only through the merge RPC', () => {
  for (const [name, sql] of [['migration', migration], ['schema.sql', schema]]) {
    assert.match(sql, /alter table public\.user_study_state enable row level security;/, name);
    assert.match(sql, /revoke all on public\.user_study_state from public, anon, authenticated;/, name);
    assert.match(sql, /grant select \(user_id, doc, updated_at\) on public\.user_study_state to authenticated;/, name);
    assert.doesNotMatch(sql, /grant (insert|update|delete)[^;]*user_study_state/i, name);
    assert.match(sql, /for select to authenticated using \(auth\.uid\(\) = user_id\)/, name);
    assert.match(sql, /revoke all on function public\.study_state_merge\(jsonb, jsonb, bigint\) from public, anon, authenticated;/, name);
    assert.match(sql, /grant execute on function public\.merge_study_state\(jsonb\) to authenticated;/, name);
  }
  const rpc = fnBody(migration, 'merge_study_state');
  assert.match(rpc, /security definer set search_path = public, pg_temp/);
  assert.match(rpc, /v_user uuid := auth\.uid\(\)/);
  assert.match(rpc, /where state\.user_id = v_user for update/, 'concurrent merges of one learner queue up');
});

test('the merge clamps every timestamp to the server clock and caps sizes', () => {
  const merge = fnBody(migration, 'study_state_merge');
  assert.equal((merge.match(/least\(greatest\(floor\(\(v_\w+ ->> 't'\)::numeric\), 0\), p_now\)/g) || []).length, 2, 'key and item times');
  assert.match(merge, /octet_length\(v_items::text\) > 40000/);
  assert.match(merge, /octet_length\(v_value::text\) > 40000/);
  assert.match(merge, /> 32 then/);
  assert.match(merge, /octet_length\(v_doc::text\) > 65536/);
  assert.match(migration, /octet_length\(doc::text\) <= 65536/);
  assert.match(merge, /p_now - 7776000000/, 'v52 kept removals 90 days (v53 keeps them until the set is full)');
});

test('the leaderboard counts a streak only while it covers yesterday (Tokyo), and only reads', () => {
  const board = fnBody(migration, 'get_leaderboard');
  assert.match(board, /language sql stable security definer/);
  assert.match(board, /greatest\(up\.last_study_date, up\.streak_frozen_through\) >= \(now\(\) at time zone 'Asia\/Tokyo'\)::date - 1/);
  assert.match(board, /standing\.streak desc/);
  assert.match(board, /or standing\.streak > 0\)/);
  assert.doesNotMatch(board, /\b(update|insert|delete)\b/i);
  assert.match(fnBody(migration, 'get_leaderboard_avatar'), /streak_frozen_through\) >= \(now\(\) at time zone 'Asia\/Tokyo'\)::date - 1/);
});

test('the rollback drops the table and RPCs and restores the previous leaderboard', () => {
  assert.match(rollback, /drop function if exists public\.merge_study_state\(jsonb\);/);
  assert.match(rollback, /drop function if exists public\.study_state_merge\(jsonb, jsonb, bigint\);/);
  assert.match(rollback, /drop table if exists public\.user_study_state;/);
  assert.doesNotMatch(fnBody(rollback, 'get_leaderboard'), /streak_frozen_through/);
  assert.match(fnBody(rollback, 'get_leaderboard'), /set search_path = public, pg_temp/);
  assert.match(read('supabase/rollback/20261219_fsrs_streak.sql'), /20261219_study_state\.sql\) first/);
});

test('scripts/verify-schema.mjs reports the v52 schema', () => {
  const script = read('scripts/verify-schema.mjs');
  assert.match(script, /const studyStateQuery = `/);
  assert.match(script, /'study_state', \$\{studyStateQuery\}/);
  assert.match(script, /STUDY STATE \+ LEADERBOARD \(20261219150000\)/);
  assert.equal((script.match(/reportStudyState\(/g) || []).length, 3, 'defined once, called on both paths');
});
