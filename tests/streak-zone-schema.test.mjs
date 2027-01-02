// Static checks of 20270102150000_streak_time_zone.sql (v114), its mirror in supabase/schema.sql
// and its rollback. The behaviour runs against a real Postgres in tests/streak-zone.db.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const migration = read('supabase/migrations/20270102150000_streak_time_zone.sql');
const schema = read('supabase/schema.sql');
const rollback = read('supabase/rollback/20270102_streak_time_zone.sql');

// The migration that each redefined function had its previous body from.
const PREVIOUS = {
  guard_profile_server_columns: '20261219120000_fsrs_streak.sql',
  tally_review_answers: '20261222090000_exam_cards.sql',
  heartbeat_study_session: '20261218090000_abuse_limits.sql',
  streak_day_evidence: '20261219120000_fsrs_streak.sql',
  settle_user_streak: '20261219120000_fsrs_streak.sql',
  touch_user_streak: '20261219120000_fsrs_streak.sql',
  get_streak_status: '20261219120000_fsrs_streak.sql',
  get_leaderboard: '20261219150000_study_state.sql',
  get_leaderboard_avatar: '20261219150000_study_state.sql',
};

function fnBody(sql, name) {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} must be defined`);
  return sql.slice(start, sql.indexOf('$$;', sql.indexOf('$$', start) + 2));
}

test('every statement and function of the migration is mirrored in schema.sql', () => {
  const statements = migration.split('\n').filter((line) => /^(alter|create|revoke|grant|drop) /.test(line));
  assert.ok(statements.length >= 25);
  for (const line of statements) assert.ok(schema.includes(line), `schema.sql lacks: ${line}`);
  for (const name of [...Object.keys(PREVIOUS), 'zone_clock', 'streak_zone', 'move_streak_zone', 'get_streak_status_in_zone']) {
    assert.equal(fnBody(schema, name), fnBody(migration, name), `${name} differs`);
  }
});

test('the rollback puts back the body each function had, then drops what the migration added', () => {
  // 20261219090000_security_hardening pinned the search_path of the functions before it.
  const pinned = (body) => body.replace('set search_path = public as', 'set search_path = public, pg_temp as');
  for (const [name, file] of Object.entries(PREVIOUS)) {
    assert.equal(fnBody(rollback, name), pinned(fnBody(read(`supabase/migrations/${file}`), name)), `${name} differs`);
  }
  // Every account goes back to the Tokyo day by the step a device's change takes, while the zones
  // are still there: dropping the columns alone would end a streak whose day is behind Tokyo's.
  const moved = rollback.indexOf("perform public.move_streak_zone(user_id, 'Asia/Tokyo')");
  assert.ok(moved > 0 && moved < rollback.indexOf('create or replace function'), 'moved before any function changes');
  assert.ok(rollback.slice(0, moved).includes('lock table public.user_profiles in access exclusive mode;'), 'no account slips back in meanwhile');
  for (const line of ['drop function if exists public.get_streak_status_in_zone(text);',
    'drop function if exists public.move_streak_zone(uuid, text);', 'drop function if exists public.streak_zone(uuid);', 'drop function if exists public.zone_clock(text);',
    'alter table public.user_profiles drop column if exists streak_time_zone_at;', 'alter table public.user_profiles drop column if exists streak_time_zone;']) {
    assert.ok(rollback.includes(line), line);
  }
  assert.doesNotMatch(rollback, /delete from public\.(?!study_day_tally where user_id = p_user)|truncate/);
});

test('the streak has no fixed zone left; the limits and the board\'s "today" keep the Tokyo day', () => {
  for (const name of Object.keys(PREVIOUS).filter((fn) => !['guard_profile_server_columns', 'get_leaderboard'].includes(fn))) {
    assert.doesNotMatch(fnBody(schema, name), /at time zone 'Asia\/Tokyo'/, name);
  }
  const board = fnBody(schema, 'get_leaderboard');
  // Never the stored name itself: one that Postgres stops knowing would fail the board for everyone.
  for (const fn of ['get_leaderboard', 'get_leaderboard_avatar']) {
    assert.match(fnBody(schema, fn), /streak_frozen_through\) >= \(now\(\) at time zone public\.streak_zone\(up\.user_id\)\)::date - 1/);
  }
  assert.doesNotMatch(migration, /at time zone \w+\.streak_time_zone/);
  assert.match(fnBody(schema, 'zone_clock'), /exception when invalid_parameter_value then\s+return null;/);
  assert.match(fnBody(schema, 'streak_zone'), /zone_clock\(profile\.streak_time_zone\) is not null\), 'Asia\/Tokyo'\)/);
  assert.equal(board.match(/at time zone 'Asia\/Tokyo'/g).length, 2, 'study minutes of today');
  for (const name of ['set_lesson_completion', 'consume_ai_budget', 'consume_exam_checks']) assert.match(fnBody(schema, name), /Asia\/Tokyo/, name);
});

test('browsers can only send a zone: known to Postgres, another clock, once in 7 days, never written directly', () => {
  const rpc = fnBody(migration, 'get_streak_status_in_zone');
  assert.match(rpc, /security definer set search_path = public, pg_temp/);
  assert.match(rpc, /v_user +uuid := auth\.uid\(\)/);
  assert.match(rpc, /where profile\.user_id = v_user for update/, 'two devices at once queue up');
  assert.match(rpc, /v_changed < now\(\) - interval '7 days'/);
  assert.match(rpc, /zone_clock\(p_time_zone\) <> public\.zone_clock\(public\.streak_zone\(v_user\)\)/);
  assert.match(rpc, /from pg_catalog\.pg_timezone_names as known where known\.name = p_time_zone/);
  assert.ok(rpc.indexOf('study_time_guard') < rpc.indexOf('from public.user_profiles'), 'locks in the order of heartbeat_study_session');
  for (const sql of [migration, schema]) {
    for (const fn of ['zone_clock(text)', 'streak_zone(uuid)', 'move_streak_zone(uuid, text)']) {
      assert.ok(sql.includes(`revoke all on function public.${fn} from public, anon, authenticated;`), fn);
    }
    assert.ok(sql.includes('revoke all on function public.get_streak_status_in_zone(text) from public, anon;'));
    assert.ok(sql.includes('grant execute on function public.get_streak_status_in_zone(text) to authenticated;'));
    assert.doesNotMatch(sql, /grant [^;]*streak_time_zone/);
    for (const column of ['streak_time_zone', 'streak_time_zone_at']) assert.match(fnBody(sql, 'guard_profile_server_columns'), new RegExp(`new\\.${column} := old\\.${column};`));
  }
});

test('scripts/verify-schema.mjs reports the v114 schema', () => {
  const script = read('scripts/verify-schema.mjs');
  assert.match(script, /'streak_zone', \$\{streakZoneQuery\}/);
  assert.equal(script.match(/reportStreakZone\(/g).length, 3, 'defined once, called on both paths');
});
