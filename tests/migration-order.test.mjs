// The migrations in the order production got them. A new one goes at the end of the list: a
// file that sorts before one already applied would never run there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const APPLIED = [
  '20260818150000_comprehensive_learning_upgrade.sql',
  '20260818190000_learning_coach_upgrade.sql',
  '20260821120000_leaderboard_level_and_today.sql',
  '20260822090000_shared_avatars.sql',
  '20260822120000_lesson_review_quiz.sql',
  '20261021100000_profile_column_guards.sql',
  '20261022120000_ai_call_ledger.sql',
  '20261218090000_abuse_limits.sql',
  '20261219090000_security_hardening.sql',
  '20261219120000_fsrs_streak.sql',
  '20261219150000_study_state.sql',
  '20261219180000_activity_sync.sql',
  '20261220090000_exam_scoring.sql',
  '20261220120000_ai_tutor.sql',
  '20261221090000_exam_sittings.sql',
  '20261222090000_exam_cards.sql',
  '20261222120000_drop_unused_tables.sql',
  '20261222150000_feedback.sql',
  '20261223090000_study_items.sql',
  '20261223120000_notebook_items.sql',
  '20261223150000_review_clock.sql',
  '20270101120000_feedback_rate_limit.sql',
  '20270102150000_streak_time_zone.sql',
];
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('migrations sort in the order production got them, and each has a line in docs/OPERATIONS.md', () => {
  const dir = new URL('../supabase/migrations/', import.meta.url);
  assert.deepEqual(readdirSync(dir).filter((name) => name.endsWith('.sql')).sort(), APPLIED);
  const operations = read('docs/OPERATIONS.md');
  // The table starts with the v48 one; the earlier ones are named together above it.
  for (const name of APPLIED.slice(APPLIED.indexOf('20261218090000_abuse_limits.sql'))) assert.ok(operations.includes(`| \`${name}\` |`), name);
});

test('schema.sql carries every statement of the migrations since v85, word for word', () => {
  const schema = read('supabase/schema.sql');
  for (const name of APPLIED.slice(APPLIED.indexOf('20261223090000_study_items.sql'))) {
    const blocks = read(`supabase/migrations/${name}`).split(/\n\n+/).map((block) => block.replace(/^(--.*\n)+/, '').trim()).filter((block) => block && !block.startsWith('--'));
    assert.ok(blocks.length > 1, name);
    for (const block of blocks) assert.ok(schema.includes(block), `${name}: schema.sql lacks\n${block.slice(0, 200)}`);
  }
});
