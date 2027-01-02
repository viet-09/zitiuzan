// v90 (20261223150000_review_clock) against a real Postgres: an answer from a device whose clock
// is off is filed at the time it was given, so the answer given last wins whatever each device's
// clock shows. Skipped without SCHEMA_TEST_PG, so `npm test` stays offline:
//
//   SCHEMA_TEST_PG='postgres://postgres@localhost:5432/postgres' node --test tests/review-clock.db.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { openSchemaDb, skip } from './helpers/schema-db.mjs';
import { recordReviewResult } from '../js/learning-engine.js';
import { reviewFromRow, reviewToRow } from '../js/review-sync.js';

const DB = `review_clock_${process.pid}`;
const A = '00000000-0000-4000-8000-0000000000c1';
const MIGRATION = 'supabase/migrations/20261223150000_review_clock.sql';
const HOUR = 3_600_000;
const MINUTE = 60_000;

/** The answer `previous` leads to, given at `at` by the device's own clock. */
const answer = (previous, at, correct = true) => recordReviewResult(previous, {
  key: 'g1d1:q0', lessonId: 'g1d1', categoryId: 'grammar', prompt: '次の文', options: ['一', '二'], correctIndex: 0, correct, now: new Date(at),
});
/** As PostgREST upserts what js/sync.js sends from a device whose clock is `off` ms ahead. */
async function send(q, review, off = 0) {
  const row = { ...reviewToRow(review, A), updated_at: new Date(Date.now() + off).toISOString() };
  const keys = Object.keys(row);
  await q(`insert into public.learning_reviews (${keys.join(', ')}) select ${keys.join(', ')} from jsonb_populate_record(null::public.learning_reviews, $1)
    on conflict (user_id, review_key) do update set ${keys.map((key) => `${key} = excluded.${key}`).join(', ')}`, [JSON.stringify(row)]);
}
const stored = async (q) => {
  const { rows: [row] } = await q(`select to_jsonb(r) as review, extract(epoch from now()) * 1000 as now from public.learning_reviews r where user_id = '${A}'`);
  return { review: reviewFromRow(row.review), now: Math.floor(Number(row.now)) };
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

for (const [name, off] of [['ahead', 9 * HOUR], ['behind', -9 * HOUR]]) {
  test(`an answer that waited on a device nine hours ${name} is filed at the time it was given`, { skip }, async () => {
    const waited = answer(null, Date.now() - 2 * HOUR + off);
    const wait = Date.parse(waited.dueAt) - Date.parse(waited.lastReviewedAt);
    const elsewhere = (ago) => answer(null, Date.now() - ago, false);
    await ctx.as('authenticated', A, async (q) => {
      for (const [review, clock] of [[elsewhere(HOUR), 0], [waited, off]]) await send(q, review, clock);
      assert.equal((await stored(q)).review.lastResult, 'wrong', 'another device answered after it');
    });
    await ctx.as('authenticated', A, async (q) => {
      for (const [review, clock] of [[elsewhere(3 * HOUR), 0], [waited, off], [waited, off]]) await send(q, review, clock);
      const { review, now } = await stored(q);
      assert.equal(review.lastResult, 'correct');
      assert.ok(Math.abs(Date.parse(review.lastReviewedAt) - (now - 2 * HOUR)) < 10_000, review.lastReviewedAt);
      assert.ok(Math.abs(Date.parse(review.dueAt) - Date.parse(review.lastReviewedAt) - wait) <= 1, review.dueAt);
      assert.equal(Date.parse(review.fsrs.at), Date.parse(review.lastReviewedAt), 'the memory state still belongs to the answer');
    });
  });
}

test('one stamped ahead by a clock put right since counts as given now: its due day, memory state and study day with it', { skip }, async () => {
  const ahead = answer(null, Date.now() + 9 * HOUR);
  const wait = Date.parse(ahead.dueAt) - Date.parse(ahead.lastReviewedAt);
  await ctx.as('authenticated', A, async (q) => {
    await send(q, ahead);
    const { review, now } = await stored(q);
    assert.equal(Date.parse(review.lastReviewedAt), now);
    assert.ok(Math.abs(Date.parse(review.dueAt) - now - wait) <= 1, review.dueAt);
    assert.ok(ahead.fsrs && review.fsrs, 'the memory state still belongs to the answer');
    assert.deepEqual({ ...review.fsrs, at: '' }, { ...reviewFromRow(reviewToRow(ahead, A)).fsrs, at: '' });
    await q('set local role postgres');
    const { rows } = await q(`select answers, day = (now() at time zone 'Asia/Tokyo')::date as today from public.study_day_tally where user_id = '${A}'`);
    assert.deepEqual(rows, [{ answers: 1, today: true }]);
  });
});

test('the answer another device gives next wins over it, and an older one still loses', { skip }, async () => {
  const first = answer(null, Date.now() - HOUR);
  const ahead = answer(first, Date.now() + 9 * HOUR);
  const next = answer(ahead, Date.now() + MINUTE, false);
  await ctx.as('authenticated', A, async (q) => {
    for (const review of [first, ahead, next, first]) await send(q, review);
    const { review } = await stored(q);
    assert.deepEqual([review.attempts, review.lastResult, review.lastReviewedAt], [3, 'wrong', next.lastReviewedAt], 'a clock a minute ahead is left as it is');
  });
});

test('it runs on a v89 database, again cleanly, and the rollback brings the old rule back', { skip }, async () => {
  const before = await openSchemaDb(`${DB}_v89`, { through: '20261223120000_notebook_items.sql' });
  const q = (sql, params) => before.db.query(sql, params);
  const query = /const reviewClockQuery = `([\s\S]*?)`;/.exec(before.read('scripts/verify-schema.mjs'))[1];
  const applied = async () => (await q(`select ${query} as state`)).rows[0].state.corrects_new_answers;
  const isAhead = async () => {
    await q('delete from public.learning_reviews');
    await send(q, answer(null, Date.now() + 9 * HOUR));
    const { review, now } = await stored(q);
    return Date.parse(review.lastReviewedAt) > now;
  };
  try {
    await q(`insert into auth.users (id) values ('${A}')`);
    assert.deepEqual([await applied(), await isAhead()], [false, true]);
    await q(before.read(MIGRATION));
    await q(before.read(MIGRATION));
    // The one just stored with such a time gives way to the next answer as well.
    await send(q, answer(null, Date.now(), false));
    assert.equal((await stored(q)).review.lastResult, 'wrong');
    assert.deepEqual([await applied(), await isAhead()], [true, false]);
    await q(before.read('supabase/rollback/20261223_review_clock.sql'));
    assert.deepEqual([await applied(), await isAhead()], [false, true]);
  } finally {
    await before.close();
  }
});

test('"Tôi chưa chắc" fits the fsrs column and stays with its answer when the server puts the time right', { skip }, async () => {
  const guessed = { ...answer(null, Date.now() + 9 * HOUR), guessed: true };
  await ctx.as('authenticated', A, async (q) => {
    await send(q, guessed);
    assert.equal((await stored(q)).review.guessed, true);
    const { rows: [row] } = await q(`select pg_column_size(fsrs) as size from public.learning_reviews where user_id = '${A}'`);
    assert.ok(row.size <= 512, `${row.size}`);
  });
});
