// Static checks of 20261222090000_exam_cards.sql (v77), its mirror in supabase/schema.sql and
// its rollback. The behaviour runs against a real Postgres in tests/exam-cards.db.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { examLessonId } from '../js/exam-review-items.js';
import { flattenLessons } from '../js/learning-engine.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const MIGRATION = 'supabase/migrations/20261222090000_exam_cards.sql';
const migration = read(MIGRATION);
const schema = read('supabase/schema.sql');
const rollback = read('supabase/rollback/20261222_exam_cards.sql');

function fnBody(sql, name) {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} must be defined`);
  return sql.slice(start, sql.indexOf('$$;', sql.indexOf('$$', start) + 2));
}

test('only the unused-table cleanup comes after it, and it needs the FSRS one first', () => {
  const files = fs.readdirSync(path.join(root, 'supabase/migrations')).filter((name) => name.endsWith('.sql')).sort();
  assert.deepEqual(files.slice(files.indexOf(path.basename(MIGRATION)) + 1), ['20261222120000_drop_unused_tables.sql', '20261222150000_feedback.sql']);
  assert.match(migration, /apply supabase\/migrations\/20261219120000_fsrs_streak\.sql before 20261222090000_exam_cards\.sql/);
});

test('every statement is mirrored in schema.sql, and no foreign key is left on the reviews', () => {
  const statements = migration.split('\n').filter((line) => /^(alter|create|revoke|grant|drop| {2}check) /.test(line) || /^ {2}check /.test(line));
  assert.ok(statements.length >= 6);
  for (const line of statements) assert.ok(schema.includes(line), `schema.sql lacks: ${line}`);
  assert.equal(fnBody(schema, 'tally_review_answers'), fnBody(migration, 'tally_review_answers'));
  assert.doesNotMatch(schema, /lesson_id +text not null references public\.curriculum_lessons\(lesson_id\),\n +category_id +text not null check \(category_id in \([^)]*\)\),\n +prompt/);
});

test('the allowed form takes every lesson and every JLPT sitting, and nothing else', () => {
  const form = new RegExp(/check \(lesson_id ~ '([^']+)'\)/.exec(migration)[1]);
  const lessons = flattenLessons(JSON.parse(read('data/lessons.json'))).map((row) => row.lesson.id);
  assert.equal(lessons.length, 233);
  // The exam files themselves hold answer keys and are not in the repository.
  const exams = Array.from({ length: 20 }, (_, i) => 2010 + i).flatMap((year) => ['07', '12'].map((month) => examLessonId('N2', `${year}-${month}`)));
  assert.equal(exams[0], 'exam:N2-2010-07');
  for (const id of [...lessons, ...exams]) assert.match(id, form);
  for (const id of ['', 'exam:', 'x1d1', 'k9d1', 'k1d8', 'k1d1 ', 'exam:N2 2019', `exam:${'a'.repeat(28)}`]) assert.doesNotMatch(id, form);
});

test('the rollback puts the key back without dropping the stored cards', () => {
  assert.match(rollback, /foreign key \(lesson_id\) references public\.curriculum_lessons\(lesson_id\) not valid;/);
  assert.doesNotMatch(rollback, /delete from|truncate/);
  assert.equal(fnBody(rollback, 'tally_review_answers'), fnBody(read('supabase/migrations/20261219120000_fsrs_streak.sql'), 'tally_review_answers'));
});

test('scripts/verify-schema.mjs reports it on both paths', () => {
  const script = read('scripts/verify-schema.mjs');
  assert.match(script, /'exam_cards', \$\{examCardsQuery\}/);
  assert.equal((script.match(/reportExamCards\(/g) || []).length, 3, 'defined once, called on both paths');
});
