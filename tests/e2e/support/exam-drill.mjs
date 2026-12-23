// v80 "Luyện theo dạng": a small sitting per year and the exam functions the drill calls.
import { SUPABASE } from './exam-fixture.mjs';

const q = (number, prompt, options, extra = {}) => ({ number, prompt, options, ...extra });

/** What exam-fetch serves for a sitting: its year is in every question, no key anywhere. */
const content = (sitting) => ({
  level: 'N2', sitting,
  sections: [
    { id: 'vocab_grammar', nameJa: '言語知識', parts: [
      { part: '問題1', instructionJa: '＿＿の言葉の読み方として最もよいものを選びなさい。', questions: [
        q(1, `${sitting} {拡張|かくちょう}工事が始まった。`, ['かくちょう', 'かくちょ', 'こうちょう', 'こうちょ']),
        q(2, `${sitting} 新しい《規則》を覚える。`, ['きそく', 'きぞく', 'ぎそく', 'ぎぞく']),
        q(3, `${sitting} 《湿気》が多い。`, ['しっけ', 'しつけ', 'しっき', 'しつき']),
      ] },
    ] },
    { id: 'reading', nameJa: '読解', parts: [
      { part: '問題10', instructionJa: '次の文章を読んで、後の問いに答えなさい。',
        passages: [{ id: 'p1', text: '本文A。日本の夏は暑い。(http://www.city.example.lg.jp/kurashi/kankyo/natsu/index_2012.html による)' }, { id: 'p2', text: '本文B。冬は寒い。' }],
        questions: [
          q(55, '本文Aで言いたいことは何か。', ['夏は暑い', '春がいい', '秋がいい', '冬がいい'], { passageId: 'p1' }),
          q(56, '本文Bで言いたいことは何か。', ['冬は寒い', '夏がいい', '春がいい', '秋がいい'], { passageId: 'p2' }),
        ] },
    ] },
  ],
});

/** The exam functions: the key is always the first option. `state.fail` is the status of the next refusals. */
export async function routeDrill(page, sittings = ['2018-07', '2012-12', '2014-07']) {
  const state = { checks: [], fetched: [], fail: [] };
  await page.route(`${SUPABASE}/functions/v1/exam-fetch`, (route) => {
    const { sitting } = route.request().postDataJSON() || {};
    if (sitting) state.fetched.push(sitting);
    return route.fulfill({ json: sitting ? content(sitting) : { exams: sittings.map((name) => ({ level: 'N2', sitting: name })) } });
  });
  await page.route(`${SUPABASE}/functions/v1/exam-check`, (route) => {
    const body = route.request().postDataJSON();
    const status = state.fail.shift();
    if (status === 0) return route.abort('internetdisconnected');
    if (status) return route.fulfill({ status, json: { error: 'refused' } });
    state.checks.push(body);
    return route.fulfill({ json: { check: { gradable: true, is_correct: body.selectedIndex === 0, correct_index: 0, remaining: 299 } } });
  });
  return state;
}

/** The nth answer of question `number`. */
export const option = (page, number, index) => page.locator('.quiz-question').filter({ hasText: `(${number})` }).locator('[data-action="quiz-option"]').nth(index);
