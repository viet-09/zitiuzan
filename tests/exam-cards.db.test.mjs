// v77 (20261222090000_exam_cards) against a real Postgres: the card "Ôn lại các câu sai" makes
// from a wrong exam answer is stored as the browser sends it, counts as an answer only once it
// is reviewed, and survives the rollback. Skipped without SCHEMA_TEST_PG, so `npm test` stays
// offline:
//
//   SCHEMA_TEST_PG='postgres://postgres@localhost:5432/postgres' node --test tests/exam-cards.db.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { openSchemaDb, refused, skip } from './helpers/schema-db.mjs';
import { buildExamReviewItems } from '../js/exam-review-items.js';
import { recordReviewResult } from '../js/learning-engine.js';
import { reviewToRow } from '../js/review-sync.js';

const DB = `exam_cards_${process.pid}`;
const A = '00000000-0000-4000-8000-0000000000ca';
const MIGRATION = 'supabase/migrations/20261222090000_exam_cards.sql';

/** The card the results screen files for one wrong answer, as js/sync.js sends it. */
function examCard() {
  const { items: [item] } = buildExamReviewItems({
    level: 'N2', sitting: '2019-12',
    content: { sections: [{ id: 'vocab_grammar', parts: [{ part: '問題1', questions: [{ number: 1, prompt: '次の言葉', options: ['一', '二', '三', '四'] }] }] }] },
    review: { detailed_review: [{ question_id: 'vocab_grammar:問題1:1', is_correct: false, user_answer: '二', correct_answer: '一' }] },
  });
  assert.equal(item.lessonId, 'exam:N2-2019-12');
  return recordReviewResult(null, { ...item, now: new Date() });
}

const insert = (q, row) => {
  const keys = Object.keys(row).join(', ');
  return q(`insert into public.learning_reviews (${keys}) select ${keys} from jsonb_populate_record(null::public.learning_reviews, $1)`, [JSON.stringify(row)]);
};
const answers = async (q) => {
  await q('set local role postgres');
  const { rows: [row] } = await q(`select coalesce(sum(answers), 0)::int as n from public.study_day_tally where user_id = '${A}'`);
  await q('set local role authenticated');
  return row.n;
};

let ctx;
test.before(async () => {
  if (skip) return;
  ctx = await openSchemaDb(DB);
  await ctx.db.query(`insert into auth.users (id) values ('${A}')`);
});
test.after(async () => {
  if (skip) return;
  await ctx?.close();
});

test('an exam card is stored, and counts as an answer only once it is reviewed', { skip }, async () => {
  const card = examCard();
  await ctx.as('authenticated', A, async (q) => {
    await insert(q, reviewToRow(card, A));
    assert.equal(await answers(q), 0, 'filed, not answered');
    const reviewed = reviewToRow(recordReviewResult(card, { ...card, correct: true, source: 'flashcard', now: new Date(Date.now() + 1000) }), A);
    await q('update public.learning_reviews set attempts = $1, correct_attempts = $2, last_reviewed_at = $3 where user_id = $4 and review_key = $5',
      [reviewed.attempts, reviewed.correct_attempts, reviewed.last_reviewed_at, A, reviewed.review_key]);
    assert.equal(await answers(q), 1);
    // A curriculum answer counts at once, as before.
    await insert(q, { ...reviewToRow(card, A), review_key: 'k1d1:q0', lesson_id: 'k1d1' });
    assert.equal(await answers(q), 2);
    for (const lesson of ['nowhere', 'k9d1', 'exam:', 'exam:<b>']) {
      await refused(insert(q, { ...reviewToRow(card, A), review_key: `bad:${lesson}`, lesson_id: lesson }), /learning_reviews_lesson_id_form/);
    }
  });
});

test('it runs on a v60 database, again cleanly, and the rollback keeps the stored cards', { skip }, async () => {
  const before = await openSchemaDb(`${DB}_v60`, { through: '20261221090000_exam_sittings.sql' });
  const q = (sql, params) => before.db.query(sql, params);
  const row = (key) => ({ ...reviewToRow(examCard(), A), review_key: key });
  try {
    await q(`insert into auth.users (id) values ('${A}')`);
    await refused(insert(q, row('exam:1')), /learning_reviews_lesson_id_fkey/);
    await q(before.read(MIGRATION));
    await q(before.read(MIGRATION));
    await insert(q, row('exam:1'));
    await q(before.read('supabase/rollback/20261222_exam_cards.sql'));
    await refused(insert(q, row('exam:2')), /learning_reviews_lesson_id_fkey/);
    assert.equal((await q('select count(*)::int as n from public.learning_reviews')).rows[0].n, 1);
    await q(before.read(MIGRATION));
    await insert(q, row('exam:2'));
  } finally {
    await before.close();
  }
});

test('scripts/verify-schema.mjs tells whether it is applied', { skip }, async () => {
  const query = /const examCardsQuery = `([\s\S]*?)`;/.exec(ctx.read('scripts/verify-schema.mjs'))[1];
  const { rows: [{ state }] } = await ctx.db.query(`select ${query} as state`);
  assert.deepEqual(state, { accepts_exam_cards: true });
});
