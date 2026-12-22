// Static checks of 20261219090000_security_hardening.sql and its mirror in
// supabase/schema.sql. The behaviour itself is exercised against a real
// Postgres by tests/schema-policies.db.test.mjs (needs SCHEMA_TEST_PG).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const MIGRATION = 'supabase/migrations/20261219090000_security_hardening.sql';
const migration = read(MIGRATION);
const schema = read('supabase/schema.sql');
const rollback = read('supabase/rollback/20261219_security_hardening.sql');
const both = [['migration', migration], ['schema.sql', schema]];

/** Every `create ... function` statement, with its header up to `as $$`. */
function functionHeaders(sql) {
  return [...sql.matchAll(/create or replace function (public\.[a-z_]+)\([\s\S]*?\bas \$\$/g)]
    .map((match) => ({ name: match[1], header: match[0] }));
}

test('every function in schema.sql pins search_path with pg_temp last', () => {
  const headers = functionHeaders(schema);
  assert.ok(headers.length >= 15);
  for (const { name, header } of headers) {
    assert.match(header, /set search_path = public, pg_temp\s+as \$\$$/, `${name} must pin search_path = public, pg_temp`);
  }
  // The migration pins the deployed functions without rewriting them.
  for (const fn of ['handle_new_user()', 'get_leaderboard(integer)', 'consume_ai_budget(uuid,integer,integer)', 'set_lesson_completion(text,text,boolean)']) {
    assert.ok(migration.includes(`'public.${fn}'`), `${fn} is pinned by the migration`);
  }
  assert.match(migration, /execute format\('alter function %s set search_path = public, pg_temp', fn\)/);
});

test('every SECURITY DEFINER function is revoked from public and anon', () => {
  for (const { name, header } of functionHeaders(schema).filter(({ header }) => /security definer/.test(header))) {
    const escaped = name.replace('.', '\\.');
    assert.match(schema, new RegExp(`revoke (?:all|execute) on function ${escaped}\\([^)]*\\) from public, anon`), `${name} must be revoked from public, anon`);
  }
});

test('browsers cannot create a profile row, and the guard covers inserts', () => {
  for (const [name, sql] of both) {
    assert.match(sql, /drop policy if exists "profile write self" on public\.user_profiles;/, name);
    assert.match(sql, /revoke insert, delete on public\.user_profiles from authenticated;/, name);
    assert.match(sql, /before insert or update on public\.user_profiles/, name);
    assert.match(sql, /if tg_op = 'INSERT' then\s+new\.streak := 0;/, name);
    assert.match(sql, /using \(auth\.uid\(\) = user_id\) with check \(auth\.uid\(\) = user_id\);/, `${name}: update policy has a WITH CHECK`);
  }
  assert.doesNotMatch(schema, /create policy "profile write self"/, 'schema.sql must not re-create the insert policy');
  // Accounts from before the sign-up trigger get their row server-side.
  assert.match(migration, /insert into public\.user_profiles \(user_id\)\s+select id from auth\.users\s+on conflict \(user_id\) do nothing;/);
});

test('leaderboard-visible profile fields are constrained, after cleaning legacy rows', () => {
  for (const [name, sql] of both) {
    const clean = sql.indexOf("set avatar_type = 'preset', avatar_data = 'fox'");
    const check = sql.indexOf('add constraint user_profiles_avatar_data_format');
    assert.ok(clean > 0 && check > clean, `${name}: legacy avatars are reset before the check is added`);
    assert.match(sql, /avatar_data ~ '\^data:image\/\(jpeg\|png\|webp\);base64,\[A-Za-z0-9\+\/=\[:space:\]\]\+\$'/, `${name}: only inline jpeg/png/webp`);
    assert.match(sql, /add constraint user_profiles_display_name_plain\s+check \(display_name !~ '\[\[:cntrl:\]\]'\)/, name);
    assert.match(sql, /add constraint user_profiles_tutor_memory_len/, name);
    // Re-runnable: each constraint is dropped first.
    for (const constraint of ['user_profiles_avatar_data_format', 'user_profiles_display_name_plain', 'user_profiles_tutor_memory_len']) {
      assert.ok(sql.indexOf(`drop constraint if exists ${constraint}`) < sql.indexOf(`add constraint ${constraint}`), `${name}: ${constraint} is idempotent`);
    }
  }
});

test('touch_user_streak refuses a caller without a session', () => {
  for (const [name, sql] of both) {
    assert.match(sql, /if v_caller is null or v_target is distinct from v_caller then/, name);
    assert.doesNotMatch(sql, /if v_target <> auth\.uid\(\) then/, `${name}: the NULL-blind comparison is gone`);
  }
});

test('browser roles lose privileges they never use', () => {
  for (const [name, sql] of both) {
    assert.match(sql, /revoke truncate, references, trigger on all tables in schema public from anon, authenticated;/, name);
    assert.match(sql, /execute format\('revoke all on public\.%I from anon', t\);/, name);
    for (const table of ['user_profiles', 'learning_reviews', 'exam_attempts', 'exam_content', 'ai_call_ledger']) {
      assert.match(sql, new RegExp(`'${table}'`), `${name}: anon loses ${table}`);
    }
    assert.doesNotMatch(sql.slice(sql.indexOf("foreach t in array array[")), /'curriculum_lessons'/, `${name}: anon keeps the curriculum`);
    assert.match(sql, /revoke insert, update, delete on public\.exam_attempts from authenticated;/, name);
    assert.match(sql, /revoke all on public\.exam_content from authenticated;/, name);
  }
});

test('row caps and size caps guard every table a browser can insert into', () => {
  const caps = [['learning_reviews', "'20000', 'review_key'"], ['tutor_messages', "'5000'"], ['voice_messages', "'5000'"], ['lesson_content_cache', "'1000', 'lesson_id'"], ['kanji_gloss_cache', "'5000', 'key'"]];
  const sizes = ['learning_reviews_options_size', 'tutor_messages_text_len', 'voice_messages_text_len', 'lesson_content_cache_size', 'kanji_gloss_cache_size'];
  for (const [name, sql] of both) {
    // 20261222120000_drop_unused_tables dropped all but the first.
    const kept = sql === schema ? 1 : caps.length;
    assert.match(sql, /create or replace function public\.limit_rows_per_user\(\)/, name);
    assert.match(sql, /revoke all on function public\.limit_rows_per_user\(\) from public, anon, authenticated;/, name);
    for (const [table, cap] of caps.slice(0, kept)) {
      assert.match(sql, new RegExp(`drop trigger if exists ${table}_row_limit on public\\.${table};\\s+create trigger ${table}_row_limit\\s+before insert on public\\.${table}\\s+for each row execute function public\\.limit_rows_per_user\\(${cap}\\);`), `${name}: ${table} is capped`);
    }
    for (const constraint of sizes.slice(0, kept)) {
      assert.match(sql, new RegExp(`add constraint ${constraint}[\\s\\S]*?not valid;`), `${name}: ${constraint} is NOT VALID (legacy rows are not re-checked)`);
    }
    assert.match(sql, /'study_session_rate_limited'/, `${name}: study sessions are rate limited`);
  }
  // An upsert of a review the learner already has is never refused.
  assert.match(migration, /if v_has then return new; end if;/);
});

test('the rollback lifts every new cap and restores the old write paths', () => {
  for (const trigger of ['learning_reviews_row_limit', 'tutor_messages_row_limit', 'voice_messages_row_limit', 'lesson_content_cache_row_limit', 'kanji_gloss_cache_row_limit']) {
    assert.match(rollback, new RegExp(`drop trigger if exists ${trigger}`));
  }
  for (const constraint of ['user_profiles_avatar_data_format', 'user_profiles_display_name_plain', 'user_profiles_tutor_memory_len']) {
    assert.match(rollback, new RegExp(`drop constraint if exists ${constraint}`));
  }
  assert.match(rollback, /grant insert on public\.user_profiles to authenticated;/);
  assert.doesNotMatch(rollback, /study_session_rate_limited/);
});

test('verify-schema reports the security invariants and fails on a problem', () => {
  const source = read('scripts/verify-schema.mjs');
  for (const key of ['tables_without_rls', 'functions_without_pinned_search_path', 'definer_functions_anon_can_run',
    'service_functions_browser_can_run', 'private_tables_anon_can_read', 'public_buckets', 'profile_insert_open', 'has_row_caps']) {
    assert.match(source, new RegExp(`'${key}'`), key);
  }
  assert.match(source, /process\.exitCode = 1/);
});
