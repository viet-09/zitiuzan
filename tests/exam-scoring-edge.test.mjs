// v57 Edge Function behaviour of the mock exam, run on the shipped handlers (see
// tests/helpers/edge-function.mjs): exam-review computes and stores the JLPT-style estimate
// itself, still records attempts on a database without the v57 columns, and hands back no
// key for a correct or blank answer; exam-check reveals one ANSWERED question at a time,
// within a daily allowance, and fails closed; exam-review-explain returns an estimate for
// an attempt stored before v57.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadEdgeFunction, post } from './helpers/edge-function.mjs';
import { UNANSWERED_LABEL, EXAM_CHECKS_PER_DAY } from '../supabase/functions/_shared/exam-rules.js';
import { estimateFromScore } from '../js/exam-score.js';

const USER_ID = '00000000-0000-4000-8000-000000000001';

/** A supabase-js stand-in: `rows[table]` answers maybeSingle(); `inserts` answers each insert in turn. */
function fakeClient({ rows = {}, rpc = {}, inserts = [] } = {}) {
  const log = { rpc: [], insert: [], update: [], from: [] };
  let insertIndex = 0;
  return {
    log,
    auth: { getUser: async () => ({ data: { user: { id: USER_ID } }, error: null }) },
    async rpc(name, args) {
      log.rpc.push({ name, args });
      const handler = rpc[name];
      if (!handler) return { data: null, error: { message: `Could not find the function public.${name}`, code: 'PGRST202' } };
      return handler(args);
    },
    from(table) {
      log.from.push(table);
      let inserting = false;
      const query = {
        select() { return query; },
        eq() { return query; },
        maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
        single: async () => {
          if (!inserting) return { data: rows[table] ?? null, error: null };
          const answer = inserts[insertIndex++];
          return answer?.error ? { data: null, error: answer.error } : { data: { id: 'attempt-1', created_at: '2026-12-19T00:00:00Z' }, error: null };
        },
        insert(row) { inserting = true; log.insert.push({ table, row }); return query; },
        update(row) { log.update.push({ table, row }); return query; },
      };
      return query;
    },
  };
}

// 3 + 2 + 2 questions; part 問題2 of the language section is worth 3 points a question.
const content = {
  level: 'N2', sitting: '2024-07',
  sections: [
    { id: 'vocab_grammar', parts: [
      { part: '問題1', questions: [1, 2, 3].map((number) => ({ number, prompt: `語${number}`, options: ['正', '誤', '三', '四'], answerIndex: 0 })) },
      { part: '問題2', weight: 3, questions: [4, 5].map((number) => ({ number, prompt: `文${number}`, options: ['正', '誤'], answerIndex: 0 })) },
    ] },
    { id: 'reading', parts: [{ part: '問題10', questions: [6, 7].map((number) => ({ number, prompt: `読${number}`, options: ['正', '誤'], answerIndex: 1 })) }] },
    { id: 'listening', parts: [{ part: '問題1', questions: [1, 2].map((number) => ({ number, prompt: '', options: ['1', '2', '3'], answerIndex: 2, audioOnly: true })) }] },
  ],
};
const answer = (section, part, number, selectedIndex) => ({ section, part, number, selectedIndex });

test('exam-review computes the weighted estimate itself and stores it with the mode and times', async () => {
  const client = fakeClient({ rows: { exam_content: { content } } });
  const handle = loadEdgeFunction('exam-review', { createClient: () => client });
  const res = await handle(post({
    level: 'N2', sitting: '2024-07', mode: 'practice',
    section_ms: { vocab_grammar: 1_800_000.4, reading: -5, listening: 'x', m7: 420_000.2, m15: 9, extra: 9, __proto__: 1 },
    // A forged estimate from the browser is ignored.
    estimate: { total: 180, pass: true },
    answers: [
      answer('vocab_grammar', '問題1', 1, 0), answer('vocab_grammar', '問題1', 2, 1), // right, wrong; 3 blank
      answer('vocab_grammar', '問題2', 4, 0), // right (3 points); 5 blank
      answer('reading', '問題10', 6, 1), answer('reading', '問題10', 7, 1),
      answer('listening', '問題1', 1, 0),
    ],
  }));
  assert.equal(res.status, 200);
  const data = await res.json();
  // Language: 1 + 3 of 3 + 6 points → 60 × 4 / 9 = 26.7 → 27. Reading 2/2 → 60. Listening 0/2 → 0.
  assert.deepEqual(data.estimate.sections.language, { raw: 4, max: 9, scaled: 27 });
  assert.equal(data.estimate.sections.reading.scaled, 60);
  assert.equal(data.estimate.sections.listening.scaled, 0);
  assert.equal(data.estimate.total, 87);
  assert.equal(data.estimate.pass, false);
  assert.equal(data.estimate.method, 'weighted');
  assert.deepEqual(data.score.bySection.vocab_grammar, { correct: 2, total: 5 }, 'the score itself still counts questions');
  assert.equal(data.mode, 'practice');
  assert.deepEqual(data.section_ms, { vocab_grammar: 1_800_000, m7: 420_000 });
  // The stored row was built inside the function's own realm: compared as JSON.
  const stored = JSON.parse(JSON.stringify(client.log.insert[0].row));
  assert.deepEqual(stored.estimate, data.estimate);
  assert.equal(stored.mode, 'practice');
  assert.deepEqual(stored.section_ms, { vocab_grammar: 1_800_000, m7: 420_000 });
  // No key for a correct or a blank answer, in the response or the stored row.
  for (const rows of [data.detailed_review, stored.detailed_review]) {
    for (const row of rows) {
      if (row.is_correct || !row.answered) assert.equal(row.correct_answer, '', row.question_id);
    }
    assert.equal(rows.find((row) => row.question_id === 'vocab_grammar:問題1:2').correct_answer, '正');
    assert.equal(rows.find((row) => row.question_id === 'vocab_grammar:問題1:3').user_answer, UNANSWERED_LABEL);
  }
});

test('exam-review defaults to real mode and a proportional estimate', async () => {
  const unweighted = JSON.parse(JSON.stringify(content));
  delete unweighted.sections[0].parts[1].weight;
  const client = fakeClient({ rows: { exam_content: { content: unweighted } } });
  const data = await (await loadEdgeFunction('exam-review', { createClient: () => client })(post({ level: 'N2', sitting: '2024-07', answers: [] }))).json();
  assert.equal(data.mode, 'real');
  assert.equal(data.estimate.method, 'proportional');
  assert.deepEqual(data.estimate, { ...estimateFromScore(data.score), method: 'proportional' }, 'the same numbers the app computes from the score');
  assert.equal(data.estimate.total, 0);
  assert.deepEqual(data.section_ms, {});
});

test('exam-review still records the attempt on a database without the v57 columns', async () => {
  const client = fakeClient({
    rows: { exam_content: { content } },
    inserts: [{ error: { code: 'PGRST204', message: "Could not find the 'estimate' column of 'exam_attempts' in the schema cache" } }, {}],
  });
  const res = await loadEdgeFunction('exam-review', { createClient: () => client })(post({ level: 'N2', sitting: '2024-07', answers: [answer('reading', '問題10', 6, 1)] }));
  assert.equal(res.status, 200);
  assert.equal(client.log.insert.length, 2);
  assert.ok('estimate' in client.log.insert[0].row);
  assert.ok(!('estimate' in client.log.insert[1].row) && !('mode' in client.log.insert[1].row) && !('section_ms' in client.log.insert[1].row));
  const data = await res.json();
  assert.equal(data.estimate.sections.reading.scaled, 30, 'the learner still gets the estimate');
});

test('exam-review does not retry a rate-limited insert', async () => {
  const client = fakeClient({ rows: { exam_content: { content } }, inserts: [{ error: { message: 'exam_attempt_rate_limited' } }] });
  const res = await loadEdgeFunction('exam-review', { createClient: () => client })(post({ level: 'N2', sitting: '2024-07', answers: [] }));
  assert.equal(res.status, 429);
  assert.equal(client.log.insert.length, 1);
});

// ── exam-check ───────────────────────────────────────────────────────────────

const checksLeft = (used) => ({ consume_exam_checks: async (args) => ({ data: used(args), error: null }) });

test('exam-check grades one answered question and records no attempt', async () => {
  const client = fakeClient({ rows: { exam_content: { content } }, rpc: checksLeft(() => 7) });
  const handle = loadEdgeFunction('exam-check', { createClient: () => client });
  const wrong = await (await handle(post({ level: 'N2', sitting: '2024-07', section: 'reading', part: '問題10', number: 6, selectedIndex: 0 }))).json();
  assert.deepEqual(wrong, { check: { question_id: 'reading:問題10:6', gradable: true, is_correct: false, correct_index: 1, remaining: EXAM_CHECKS_PER_DAY - 7 } });
  const right = await (await handle(post({ level: 'N2', sitting: '2024-07', section: 'listening', part: '問題1', number: 2, selectedIndex: 2 }))).json();
  assert.equal(right.check.is_correct, true);
  assert.equal(client.log.insert.length, 0);
  assert.ok(!client.log.from.includes('exam_attempts'));
  assert.deepEqual(client.log.rpc.filter((call) => call.name === 'consume_exam_checks').map((call) => [call.name, call.args.p_user_id, call.args.p_max]), [
    ['consume_exam_checks', USER_ID, EXAM_CHECKS_PER_DAY], ['consume_exam_checks', USER_ID, EXAM_CHECKS_PER_DAY],
  ]);
});

test('exam-check reveals nothing for a blank or impossible answer, and spends nothing', async () => {
  const client = fakeClient({ rows: { exam_content: { content } }, rpc: checksLeft(() => 1) });
  const handle = loadEdgeFunction('exam-check', { createClient: () => client });
  for (const body of [
    { section: 'reading', part: '問題10', number: 6 },
    { section: 'reading', part: '問題10', number: 6, selectedIndex: -1 },
    { section: 'reading', part: '問題10', number: 6, selectedIndex: 1.5 },
    { section: 'reading', part: '問題10', number: 6, selectedIndex: 9 },
  ]) {
    const res = await handle(post({ level: 'N2', sitting: '2024-07', ...body }));
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.doesNotMatch(await res.text(), /correct_index|is_correct/);
  }
  assert.equal((await handle(post({ level: 'N2', sitting: '2024-07', section: 'reading', part: '問題10', number: 99, selectedIndex: 0 }))).status, 404);
  assert.equal(client.log.rpc.length, 0);
});

test('exam-check fails closed without the allowance RPC, and stops at the daily limit', async () => {
  const missing = fakeClient({ rows: { exam_content: { content } } });
  const res = await loadEdgeFunction('exam-check', { createClient: () => missing })(post({ level: 'N2', sitting: '2024-07', section: 'reading', part: '問題10', number: 6, selectedIndex: 0 }));
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.equal(body.reason, 'unavailable');
  assert.ok(!('check' in body));
  const spent = fakeClient({ rows: { exam_content: { content } }, rpc: checksLeft(() => -1) });
  const limited = await loadEdgeFunction('exam-check', { createClient: () => spent })(post({ level: 'N2', sitting: '2024-07', section: 'reading', part: '問題10', number: 6, selectedIndex: 0 }));
  assert.equal(limited.status, 429);
  assert.doesNotMatch(await limited.text(), /correct_index/);
});

test('exam-check does not grade a question whose key is missing', async () => {
  const gap = JSON.parse(JSON.stringify(content));
  gap.sections[1].parts[0].questions[0].answerIndex = -1;
  const client = fakeClient({ rows: { exam_content: { content: gap } }, rpc: checksLeft(() => 1) });
  const data = await (await loadEdgeFunction('exam-check', { createClient: () => client })(post({ level: 'N2', sitting: '2024-07', section: 'reading', part: '問題10', number: 6, selectedIndex: 1 }))).json();
  assert.deepEqual(data, { check: { question_id: 'reading:問題10:6', gradable: false } });
  assert.equal(client.log.rpc.length, 0);
});

// ── exam-review-explain ──────────────────────────────────────────────────────

test('exam-review-explain returns an estimate for an attempt stored before v57', async () => {
  const score = { total: 2, max: 4, percentage: '50%', bySection: { vocab_grammar: { correct: 1, total: 2 }, reading: { correct: 1, total: 1 }, listening: { correct: 0, total: 1 } } };
  const attempt = { id: 'a1', jlpt_level: 'N2', source_file: '2024-07', score, detailed_review: [], weakness_tags: [], created_at: 'now' };
  const client = fakeClient({ rows: { exam_attempts: attempt } });
  const data = await (await loadEdgeFunction('exam-review-explain', { createClient: () => client })(post({ attempt_id: '00000000-0000-4000-8000-0000000000a1' }))).json();
  assert.deepEqual(data.estimate, estimateFromScore(score));
  assert.equal(data.mode, 'real');
  assert.deepEqual(data.section_ms, {});
});

test('v111: exam-check returns authored explanation for an answered question, right or wrong', async () => {
  const withExplanation = JSON.parse(JSON.stringify(content));
  withExplanation.sections[1].parts[0].questions[0].explanation = 'Vì đoạn văn nói đáp án đúng.';
  withExplanation.sections[1].parts[0].questions[0].referenceNote = 'Chú ý phủ định.';
  // A question with only the raw reference note: legacy fallback for a wrong
  // answer (old practice client), nothing for a right one.
  withExplanation.sections[1].parts[0].questions[1].referenceNote = 'Ghi chú gốc.';
  const client = fakeClient({ rows: { exam_content: { content: withExplanation } }, rpc: checksLeft(() => 3) });
  const handle = loadEdgeFunction('exam-check', { createClient: () => client });
  const check = async (number, selectedIndex) => (await handle(post({
    level: 'N2', sitting: '2024-07', section: 'reading', part: '問題10', number, selectedIndex,
  }))).json();
  const wrong = await check(6, 0);
  assert.equal(wrong.check.explanation, 'Vì đoạn văn nói đáp án đúng.');
  assert.equal('reference_note' in wrong.check, false, 'authored supersedes the raw note');
  const right = await check(6, 1);
  assert.equal(right.check.is_correct, true);
  assert.equal(right.check.explanation, 'Vì đoạn văn nói đáp án đúng.');
  assert.equal('reference_note' in right.check, false);
  const noteOnlyWrong = await check(7, 0);
  assert.equal('explanation' in noteOnlyWrong.check, false);
  assert.equal(noteOnlyWrong.check.reference_note, 'Ghi chú gốc.');
  const noteOnlyRight = await check(7, 1);
  assert.equal('explanation' in noteOnlyRight.check, false);
  assert.equal('reference_note' in noteOnlyRight.check, false);
  // Quota and sitting-seen still gate the reveal: at the limit, no authored
  // text leaks; a blank answer spends nothing and reveals nothing.
  const spent = fakeClient({ rows: { exam_content: { content: withExplanation } }, rpc: checksLeft(() => -1) });
  const limited = await loadEdgeFunction('exam-check', { createClient: () => spent })(
    post({ level: 'N2', sitting: '2024-07', section: 'reading', part: '問題10', number: 6, selectedIndex: 1 }));
  assert.equal(limited.status, 429);
  assert.doesNotMatch(await limited.text(), /đoạn văn|explanation/);
  const blank = await handle(post({ level: 'N2', sitting: '2024-07', section: 'reading', part: '問題10', number: 6, selectedIndex: -1 }));
  assert.equal(blank.status, 400);
  assert.doesNotMatch(await blank.text(), /đoạn văn|explanation/);
});

test('v111: exam-review copies authored explanation for answered questions, blank stays cut', async () => {
  const withExplanation = JSON.parse(JSON.stringify(content));
  withExplanation.sections[0].parts[0].questions[0].explanation = 'x'.repeat(2_000);
  withExplanation.sections[1].parts[0].questions[0].explanation = 'Vì đoạn văn nói đáp án đúng.';
  withExplanation.sections[1].parts[0].questions[1].explanation = 'Câu bỏ trống không được lộ.';
  const client = fakeClient({ rows: { exam_content: { content: withExplanation } } });
  const handle = loadEdgeFunction('exam-review', { createClient: () => client });
  const res = await handle(post({
    level: 'N2', sitting: '2024-07', mode: 'practice',
    answers: [
      answer('vocab_grammar', '問題1', 1, 1), // wrong, answered
      answer('reading', '問題10', 6, 1), // right, answered; 7 blank
    ],
  }));
  assert.equal(res.status, 200);
  const data = await res.json();
  const stored = JSON.parse(JSON.stringify(client.log.insert[0].row));
  for (const rows of [data.detailed_review, stored.detailed_review]) {
    const wrong = rows.find((row) => row.question_id === 'vocab_grammar:問題1:1');
    assert.equal(wrong.explanation.length, 1_200, 'authored is capped like exam-check');
    assert.equal(wrong.correct_answer, '正');
    const right = rows.find((row) => row.question_id === 'reading:問題10:6');
    assert.equal(right.explanation, 'Vì đoạn văn nói đáp án đúng.');
    assert.equal(right.correct_answer, '', 'the key still only goes out for a wrong answer');
    const blank = rows.find((row) => row.question_id === 'reading:問題10:7');
    assert.equal(blank.explanation, '');
    assert.equal(blank.correct_answer, '');
    assert.equal(blank.remediation_rule, '');
  }
});
