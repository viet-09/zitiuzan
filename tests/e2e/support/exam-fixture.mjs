// v57 mock exam fixtures for the e2e specs: a small sitting shaped like a real N2 paper
// (言語知識 問題1/問題7/問題8, 読解 問題10 with a passage, 聴解 問題1 audio-only and 問題4
// printed), and a stand-in for the exam Edge Functions and the exam_attempts table that
// grades like the real exam-review (no key for a correct or blank answer). Every key here
// lives in this file, never in what exam-fetch serves.
import { expect } from './test.mjs';
import { scaledEstimate } from '../../../js/exam-score.js';

export const SUPABASE = 'https://fixture.supabase.co';
export const EXAM_LEVEL = 'N2';
export const EXAM_SITTING = '2010-07';

const q = (number, prompt, options, extra = {}) => ({ number, prompt, options, ...extra });

/** What exam-fetch serves: no answerIndex anywhere. */
export const SITTING = {
  level: EXAM_LEVEL,
  sitting: EXAM_SITTING,
  sections: [
    { id: 'vocab_grammar', nameJa: '言語知識（文字・語彙・文法）', parts: [
      { part: '問題1', instructionJa: '＿＿の言葉の読み方として最もよいものを選びなさい。', questions: [
        q(1, '{拡張|かくちょう}工事が始まった。《拡張》', ['かくちょう', 'かくちょ', 'こうちょう', 'こうちょ']),
        q(2, '新しい《規則》を覚える。', ['きそく', 'きぞく', 'ぎそく', 'ぎぞく']),
        q(3, '《湿気》が多い。', ['しっけ', 'しつけ', 'しっき', 'しつき']),
      ] },
      { part: '問題7', instructionJa: '次の文の（　）に入れるのに最もよいものを選びなさい。', questions: [
        q(30, '雨が降る（　）、試合は行われた。', ['にもかかわらず', 'からには', 'ばかりに', 'うえに']),
        q(31, '彼は忙しい（　）、毎日運動している。', ['ながらも', 'ものの', 'ところで', 'せいで']),
      ] },
      { part: '問題8', questions: [
        q(42, '駅の前に ＿＿ ★ ＿＿ ＿＿ がある。', ['新しい', 'できた', '最近', '店']),
        q(43, 'この本は ＿＿ ＿＿ ★ ＿＿ 。', ['読み', 'やすい', 'とても', 'です']),
      ] },
    ] },
    { id: 'reading', nameJa: '読解', parts: [
      { part: '問題10', passages: [{ id: 'p1', text: '日本の夏は暑い。多くの人がエアコンを使うが、電気代も気になる。' }], questions: [
        q(55, '筆者が最も言いたいことは何か。', ['夏は暑い', '電気代が気になる', 'エアコンは不要だ', '冬が好きだ'], { passageId: 'p1' }),
        q(56, '「気になる」の意味として正しいものはどれか。', ['心配だ', '楽しい', '嬉しい', '眠い'], { passageId: 'p1' }),
      ] },
    ] },
    { id: 'listening', nameJa: '聴解', parts: [
      { part: '問題1', questions: [q(1, '', ['1', '2', '3', '4'], { audioOnly: true }), q(2, '', ['1', '2', '3', '4'], { audioOnly: true })] },
      { part: '問題4', questions: [q(1, '', ['1', '2', '3'], { audioOnly: true }), q(2, '', ['1', '2', '3'], { audioOnly: true })] },
    ] },
  ],
};

/** The key, kept by the fixture "server": always the first option. */
const KEY = 0;

/** Grade a submission the way exam-review does. */
export function grade(body, { withEstimate = true } = {}) {
  const answers = new Map((body.answers || []).map((a) => [`${a.section}:${a.part}:${a.number}`, a.selectedIndex]));
  const detailed = [];
  const bySection = {};
  for (const section of SITTING.sections) {
    for (const part of section.parts) {
      for (const question of part.questions) {
        const id = `${section.id}:${part.part}:${question.number}`;
        const selected = answers.has(id) ? answers.get(id) : -1;
        const answered = selected >= 0 && selected < question.options.length;
        const correct = selected === KEY;
        const bucket = bySection[section.id] ||= { correct: 0, total: 0 };
        bucket.total += 1;
        if (correct) bucket.correct += 1;
        detailed.push({
          question_id: id,
          user_answer: answered ? question.options[selected] : '(không trả lời)',
          correct_answer: !correct && answered ? question.options[KEY] : '',
          is_correct: correct, answered, explanation: '', remediation_rule: '',
        });
      }
    }
  }
  const total = detailed.filter((row) => row.is_correct).length;
  return {
    session_id: '00000000-0000-4000-8000-00000000e570',
    timestamp: new Date().toISOString(),
    jlpt_level: EXAM_LEVEL,
    source_file: EXAM_SITTING,
    score: { total, max: detailed.length, percentage: `${Math.round((total / detailed.length) * 1000) / 10}%`, bySection },
    weakness_tags: [], detailed_review: detailed, retest_generated: false, retest_questions: null,
    ...(withEstimate ? { estimate: scaledEstimate(bySection), mode: body.mode === 'practice' ? 'practice' : 'real', section_ms: body.section_ms || {} } : {}),
  };
}

const at = (daysAgo) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();
const scoreOf = (l, r, s) => ({
  total: l + r + s, max: 150, percentage: `${Math.round(((l + r + s) / 150) * 1000) / 10}%`,
  bySection: { vocab_grammar: { correct: l, total: 60 }, reading: { correct: r, total: 30 }, listening: { correct: s, total: 60 } },
});

/** Three graded attempts: an old one from before v57 (no stored estimate), a practice one, a recent real one. */
export const HISTORY = [
  { id: '00000000-0000-4000-8000-00000000a003', jlpt_level: 'N2', source_file: '2012-07', created_at: at(2), score: scoreOf(40, 18, 36), mode: 'real', section_ms: { vocab_grammar: 2_400_000, reading: 3_000_000, listening: 2_900_000 },
    detailed_review: [] },
  { id: '00000000-0000-4000-8000-00000000a002', jlpt_level: 'N2', source_file: '2011-12', created_at: at(12), score: scoreOf(33, 14, 30), mode: 'practice', section_ms: {},
    detailed_review: [] },
  { id: '00000000-0000-4000-8000-00000000a001', jlpt_level: 'N2', source_file: '2010-12', created_at: at(30), score: scoreOf(25, 10, 22),
    detailed_review: [] },
].map((row) => (row.mode ? { ...row, estimate: scaledEstimate(row.score.bySection) } : row));

/**
 * Routes the exam functions and the attempts table. Call after setUp(page, 'account').
 * @param {import('@playwright/test').Page} page
 * @param {{ oldServer?: boolean, checks?: 'ok'|'missing', history?: object[], log?: object }} [options]
 */
export async function routeExam(page, { oldServer = false, checks = 'ok', history = [], log = {} } = {}) {
  log.reviews ||= [];
  log.checks ||= [];
  log.selects ||= [];
  await page.route(`${SUPABASE}/functions/v1/exam-fetch`, (route) => {
    const body = route.request().postDataJSON() || {};
    return route.fulfill({ json: body.sitting ? SITTING : { exams: [{ level: EXAM_LEVEL, sitting: EXAM_SITTING }, { level: EXAM_LEVEL, sitting: '2012-12' }] } });
  });
  await page.route(`${SUPABASE}/functions/v1/exam-review`, (route) => {
    const body = route.request().postDataJSON() || {};
    log.reviews.push(body);
    return route.fulfill({ json: grade(body, { withEstimate: !oldServer }) });
  });
  await page.route(`${SUPABASE}/functions/v1/exam-check`, (route) => {
    const body = route.request().postDataJSON() || {};
    log.checks.push(body);
    if (checks === 'missing' || oldServer) return route.fulfill({ status: 404, json: { error: 'Requested function was not found' } });
    return route.fulfill({ json: { check: { question_id: `${body.section}:${body.part}:${body.number}`, gradable: true, is_correct: body.selectedIndex === KEY, correct_index: KEY, remaining: 299 } } });
  });
  // The first answer comes without a retest (its AI call failed); asked again, that is all it adds.
  let explained = 0;
  await page.route(`${SUPABASE}/functions/v1/exam-review-explain`, (route) => {
    const body = route.request().postDataJSON() || {};
    explained += 1;
    const retest = explained > 1 ? { retest_generated: true, retest_questions: [{ prompt: '新しい問題', options: ['ア', 'イ', 'ウ', 'エ'], answerIndex: 1, explanation: '' }] } : {};
    const graded = grade({ answers: log.reviews.at(-1)?.answers || [] }, { withEstimate: !oldServer });
    graded.detailed_review = graded.detailed_review.map((row) => (!row.is_correct && row.answered
      ? { ...row, explanation: 'Giải thích: chọn đáp án đầu tiên.', remediation_rule: 'Nhớ quy tắc.' } : row));
    return route.fulfill({ json: { ...graded, session_id: body.attempt_id, weakness_tags: ['Đọc kanji'], ...retest } });
  });
  await page.route(`${SUPABASE}/rest/v1/exam_attempts**`, (route) => {
    const url = new URL(route.request().url());
    const select = url.searchParams.get('select') || '';
    log.selects.push(select);
    if (oldServer && /estimate|mode|section_ms/.test(select)) {
      return route.fulfill({ status: 400, json: { code: '42703', message: 'column exam_attempts.estimate does not exist', details: null, hint: null } });
    }
    const strip = (row) => (oldServer ? Object.fromEntries(Object.entries(row).filter(([key]) => !['estimate', 'mode', 'section_ms'].includes(key))) : row);
    const id = url.searchParams.get('id');
    if (id) {
      const row = history.find((entry) => `eq.${entry.id}` === id);
      const accept = route.request().headers().accept || '';
      if (/vnd\.pgrst\.object/.test(accept)) return row ? route.fulfill({ json: strip(row) }) : route.fulfill({ status: 406, json: { code: 'PGRST116', message: 'no rows' } });
      return route.fulfill({ json: row ? [strip(row)] : [] });
    }
    return route.fulfill({ json: history.map(strip) });
  });
}

/** Pick the first sitting in the chosen mode. */
export async function startSitting(page, mode = 'real') {
  await expect(page.locator('[data-action="pick-exam"]').first()).toBeVisible();
  await page.locator(`[data-exam-mode][value="${mode}"]`).check();
  await page.locator(`[data-action="pick-exam"][data-sitting="${EXAM_SITTING}"]`).click();
  await expect(page.locator('.exam-tracker')).toBeVisible();
}

/** Answer: 問題1 q1 right, q2 wrong; 問題7 q30 wrong; reading q55 wrong (the rest blank). */
export async function answerSome(page) {
  const pick = (key, idx) => page.locator(`.quiz-question[data-key="${key}"] [data-action="quiz-option"][data-idx="${idx}"]`).click();
  await pick('vocab_grammar:問題1:1', 0);
  await pick('vocab_grammar:問題1:2', 2);
  await pick('vocab_grammar:問題7:30', 1);
  await page.locator('[data-action="exam-section-tab"][data-id="reading"]').click();
  await pick('reading:問題10:55', 3);
}

/** Press the footer button until the results show (each part with open questions asks twice). */
export async function handIn(page) {
  const results = page.locator('.exam-results');
  for (let press = 0; press < 8 && !(await results.count()); press += 1) {
    const advance = page.locator('footer [data-action="exam-advance"]:not([disabled])');
    if (await advance.count()) await advance.click();
    else await page.waitForTimeout(150);
  }
  await expect(results).toBeVisible();
}

/** From the picker to a graded results screen. */
export async function takeToResults(page, mode = 'real') {
  await startSitting(page, mode);
  await answerSome(page);
  await handIn(page);
}
