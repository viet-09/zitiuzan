// v57 (20261220090000_exam_scoring) against a real Postgres: the stored estimate columns and
// their guards, the backfill of older attempts with the same numbers as js/exam-score.js,
// practice mode's daily check allowance (service role only), the rollback, and what
// scripts/verify-schema.mjs reports. Skipped without SCHEMA_TEST_PG, so `npm test` stays
// offline:
//
//   SCHEMA_TEST_PG='postgres://postgres@localhost:5432/postgres' node --test tests/exam-scoring.db.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { openSchemaDb, refused, skip } from './helpers/schema-db.mjs';
import { cleanSectionMs, estimateFromScore } from '../js/exam-score.js';

const DB = `exam_scoring_${process.pid}`;
const A = '00000000-0000-4000-8000-0000000000a7';
const B = '00000000-0000-4000-8000-0000000000b7';
const MIGRATION = 'supabase/migrations/20261220090000_exam_scoring.sql';

let ctx;
const db = () => ctx.db;

test.before(async () => {
  if (skip) return;
  ctx = await openSchemaDb(DB);
  await db().query(`insert into auth.users (id) values ('${A}'), ('${B}')`);
});

test.after(async () => {
  if (skip) return;
  await ctx?.close();
});

const score = (l, lt, r, rt, s, st) => ({
  total: l + r + s, max: lt + rt + st, percentage: '50%',
  bySection: { vocab_grammar: { correct: l, total: lt }, reading: { correct: r, total: rt }, listening: { correct: s, total: st } },
});
const asJson = (value) => JSON.parse(JSON.stringify(value));

test('the estimate function gives the same numbers as js/exam-score.js', { skip }, async () => {
  const samples = [
    score(40, 56, 12, 21, 20, 32), score(0, 56, 0, 21, 0, 32), score(56, 56, 21, 21, 32, 32),
    score(1, 8, 3, 8, 5, 8), // 7.5, 22.5, 37.5: halves round up in both
    score(10, 56, 30, 40, 0, 0), // listening ungraded: incomplete
    score(5, 56, 20, 21, 30, 32), // a section under 19 fails even when the total passes
    { bySection: { vocab_grammar: { correct: 'x', total: 10 }, reading: { correct: -3, total: 10 }, listening: { correct: 12, total: 10 } } },
  ];
  // v58: rows as older servers really stored them — a section with nothing gradable left out of
  // bySection, numbers as JSON text, extra keys, a score with the totals only.
  samples.push(
    { total: 30, max: 77, percentage: '39%', bySection: { vocab_grammar: { correct: 20, total: 56 }, reading: { correct: 10, total: 21 } } },
    { bySection: { vocab_grammar: { correct: '28', total: '56' }, reading: { correct: 10.5, total: 21 }, listening: { correct: 16, total: 32 }, language: { correct: 99, total: 99 } } },
    { bySection: { vocab_grammar: { correct: 37, total: 120 }, reading: { correct: 0, total: 0 }, listening: {} } },
  );
  for (let i = 0; i < 60; i += 1) {
    const lt = 30 + (i % 30); const rt = 10 + (i % 15); const st = 20 + (i % 17);
    samples.push(score((i * 7) % (lt + 1), lt, (i * 5) % (rt + 1), rt, (i * 3) % (st + 1), st));
  }
  for (const sample of samples) {
    const { rows: [{ estimate }] } = await db().query('select public.exam_estimate_from_score($1::jsonb) as estimate', [JSON.stringify(sample)]);
    const expected = asJson(estimateFromScore({ bySection: Object.fromEntries(Object.entries(sample.bySection).map(([id, v]) => [id, {
      correct: Number(v.correct) >= 0 ? Number(v.correct) : 0, total: v.total,
    }])) }));
    assert.deepEqual(asJson(estimate), expected, JSON.stringify(sample));
  }
});

test('a learner reads the estimate of their own attempts and can write none of it', { skip }, async () => {
  await db().query(`insert into public.exam_attempts (user_id, jlpt_level, source_file, score, detailed_review, estimate, mode, section_ms)
    values ($1, 'N2', '2019-12', $2, '[]', public.exam_estimate_from_score($2), 'practice', '{"reading": 600000}')`, [A, JSON.stringify(score(40, 56, 12, 21, 20, 32))]);
  const own = await ctx.as('authenticated', A, (q) => q('select estimate, mode, section_ms from public.exam_attempts'));
  assert.equal(own.rows.length, 1);
  assert.equal(own.rows[0].estimate.total, 115);
  assert.equal(own.rows[0].mode, 'practice');
  assert.deepEqual(own.rows[0].section_ms, { reading: 600000 });
  const other = await ctx.as('authenticated', B, (q) => q('select estimate from public.exam_attempts'));
  assert.equal(other.rows.length, 0, 'RLS: another learner sees nothing');
  await ctx.as('authenticated', A, async (q) => {
    await refused(q(`update public.exam_attempts set estimate = '{"total": 180}'`), /permission denied/);
    await refused(q(`insert into public.exam_attempts (user_id, jlpt_level, source_file, score, detailed_review, estimate)
      values ('${A}', 'N2', 'x', '{}', '[]', '{"total": 180}')`), /permission denied/);
  });
  await ctx.as('anon', null, (q) => refused(q('select estimate from public.exam_attempts'), /permission denied/));
});

test('the columns refuse a strange mode, a huge estimate and a non-object time record', { skip }, async () => {
  const insert = (extra) => db().query(`insert into public.exam_attempts (user_id, jlpt_level, source_file, score, detailed_review${extra.cols})
    values ('${B}', 'N2', '2019-12', '{}', '[]'${extra.vals})`);
  await refused(insert({ cols: ', mode', vals: ", 'cheat'" }), /exam_attempts_mode_check/);
  await refused(insert({ cols: ', estimate', vals: `, '${JSON.stringify({ pad: 'x'.repeat(3000) })}'` }), /exam_attempts_estimate_shape/);
  await refused(insert({ cols: ', estimate', vals: ", '[1,2]'" }), /exam_attempts_estimate_shape/);
  await refused(insert({ cols: ', section_ms', vals: ", '[1]'" }), /exam_attempts_section_ms_shape/);
  // The defaults: a v56 server's insert names none of the new columns.
  await db().query('begin');
  try {
    const { rows: [row] } = await insert({ cols: '', vals: '' }).then(() => db().query(`select mode, section_ms, estimate from public.exam_attempts where user_id = '${B}'`));
    assert.deepEqual(row, { mode: 'real', section_ms: {}, estimate: null });
    // v83: the longest time record a server can send still fits the column.
    const ids = ['vocab_grammar', 'reading', 'listening', ...Array.from({ length: 14 }, (_, i) => `m${i + 1}`)];
    const longest = cleanSectionMs(Object.fromEntries(ids.map((id) => [id, 9e9])));
    assert.equal(Object.keys(longest).length, 17);
    await insert({ cols: ', section_ms', vals: `, '${JSON.stringify(longest)}'` });
  } finally {
    await db().query('rollback');
  }
});

test('practice checks are counted per Tokyo day, stop at the limit, and only the service role spends them', { skip }, async () => {
  const spend = (q, max = 3) => q('select public.consume_exam_checks($1, $2) as n', [A, max]).then(({ rows: [row] }) => row.n);
  await ctx.as('service_role', null, async (q) => {
    assert.deepEqual([await spend(q), await spend(q), await spend(q), await spend(q), await spend(q)], [1, 2, 3, -1, -1]);
    await refused(q('select public.consume_exam_checks(null, 3)'), /user id required/);
    await refused(q(`select public.consume_exam_checks('${A}', 0)`), /at least 1/);
  });
  await ctx.as('authenticated', A, async (q) => {
    await refused(spend(q), /permission denied/);
    await refused(q('select * from public.exam_check_ledger'), /permission denied/);
  });
  await ctx.as('anon', null, (q) => refused(spend(q), /permission denied/));
});

test('older attempts are filled in once by the migration, which runs again cleanly; the rollback undoes it', { skip }, async () => {
  const before = await openSchemaDb(`${DB}_old`, { through: '20261219180000_activity_sync.sql' });
  try {
    await before.db.query(`insert into auth.users (id) values ('${A}')`);
    const old = [score(40, 56, 12, 21, 20, 32), score(3, 56, 2, 21, 1, 32)];
    for (const value of old) {
      await before.db.query(`insert into public.exam_attempts (user_id, jlpt_level, source_file, score, detailed_review) values ($1, 'N2', '2019-12', $2, '[]')`, [A, JSON.stringify(value)]);
    }
    await before.db.query(`insert into public.exam_attempts (user_id, jlpt_level, source_file, score, detailed_review) values ($1, 'N2', '2019-07', '{"total": 1}', '[]')`, [A]);
    const migration = ctx.read(MIGRATION);
    await before.db.query(migration);
    const { rows } = await before.db.query(`select score, estimate, mode, section_ms from public.exam_attempts order by source_file desc, (score ->> 'total')::int desc`);
    assert.deepEqual(rows.slice(0, 2).map((row) => asJson(row.estimate)), old.map((value) => asJson(estimateFromScore(value))));
    assert.equal(rows[2].estimate, null, 'a score without sections is left alone');
    assert.ok(rows.every((row) => row.mode === 'real' && JSON.stringify(row.section_ms) === '{}'));
    await before.db.query(migration); // idempotent
    const rollback = ctx.read('supabase/rollback/20261220_exam_scoring.sql');
    await before.db.query(rollback);
    const { rows: [gone] } = await before.db.query(`select to_regclass('public.exam_check_ledger') as t,
      to_regprocedure('public.consume_exam_checks(uuid,integer)') as c, to_regprocedure('public.exam_estimate_from_score(jsonb)') as f,
      (select count(*)::int from information_schema.columns where table_name = 'exam_attempts' and column_name in ('estimate', 'mode', 'section_ms')) as cols`);
    assert.deepEqual(gone, { t: null, c: null, f: null, cols: 0 });
    const { rows: [kept] } = await before.db.query('select count(*)::int as n from public.exam_attempts');
    assert.equal(kept.n, 3, 'the rollback keeps every attempt');
    await before.db.query(migration);
    const { rows: [back] } = await before.db.query(`select count(*)::int as n from public.exam_attempts where estimate is not null`);
    assert.equal(back.n, 2);
  } finally {
    await before.close();
  }
});

test('scripts/verify-schema.mjs finds the v57 schema complete and closed to browsers', { skip }, async () => {
  const script = ctx.read('scripts/verify-schema.mjs');
  const query = /const examScoringQuery = `([\s\S]*?)`;/.exec(script)[1];
  await db().query(`delete from public.exam_attempts where estimate is null`);
  const { rows: [{ state }] } = await db().query(`select ${query} as state`);
  assert.deepEqual(state, {
    has_estimate_column: true, has_mode_column: true, has_section_ms_column: true, has_estimate_fn: true,
    has_check_ledger: true, has_check_rpc: true, check_ledger_rls: true, attempts_without_estimate: 0,
    browser_can_write_attempts: [], browser_can_read_check_ledger: false, browser_can_spend_checks: false,
  });
  const before = await openSchemaDb(`${DB}_v56`, { through: '20261219180000_activity_sync.sql' });
  try {
    const { rows: [{ state: old }] } = await before.db.query(`select ${query} as state`);
    assert.deepEqual(old, {
      has_estimate_column: false, has_mode_column: false, has_section_ms_column: false, has_estimate_fn: false,
      has_check_ledger: false, has_check_rpc: false, check_ledger_rls: false, attempts_without_estimate: 0,
      browser_can_write_attempts: [], browser_can_read_check_ledger: false, browser_can_spend_checks: false,
    });
  } finally {
    await before.close();
  }
});
