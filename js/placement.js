// Placement check for a learner with no evidence yet: one printed-key question from the
// first day of weeks 2, 4, 6 and 8 in kanji, vocabulary and grammar. Reading and listening
// need a passage or audio, so they are not sampled. The result only suggests where each
// category's plan starts; skipped lessons are never marked as studied.
export const PLACEMENT_CATEGORIES = Object.freeze({ kanji: 'k', vocabulary: 'v', grammar: 'g' });
export const PLACEMENT_WEEKS = Object.freeze([2, 4, 6, 8]);
const LAST_WEEK = 8;

const isGradable = (question) => question?.answerSource === 'book-key' && !question.type
  && Number.isInteger(question.answerIndex) && question.answerIndex >= 0
  && Array.isArray(question.options) && question.answerIndex < question.options.length;

/** The placement questions, in category then week order. `getContent(lessonId)` returns a lesson body. */
export function pickPlacementQuestions(getContent) {
  const picked = [];
  for (const [categoryId, prefix] of Object.entries(PLACEMENT_CATEGORIES)) {
    for (const week of PLACEMENT_WEEKS) {
      const lessonId = `${prefix}${week}d1`;
      const content = getContent(lessonId);
      const questions = content?.practice || content?.questions || [];
      const index = questions.findIndex(isGradable);
      if (index < 0) continue;
      const question = questions[index];
      picked.push({
        reviewKey: `${lessonId}:q${index}`, lessonId, categoryId, week,
        prompt: question.prompt, options: question.options.map(String), correctIndex: question.answerIndex,
        correctAnswer: String(question.options[question.answerIndex]),
      });
    }
  }
  return picked;
}

/**
 * Suggested first week per category: after the last sampled week answered correctly with
 * every earlier sample also correct. A first miss keeps the category at week 1.
 * `answers` maps a reviewKey to true/false.
 */
export function placementStartWeeks(questions, answers) {
  const result = {};
  for (const categoryId of Object.keys(PLACEMENT_CATEGORIES)) {
    const sampled = questions.filter((question) => question.categoryId === categoryId).sort((a, b) => a.week - b.week);
    let start = 1;
    for (const question of sampled) {
      if (answers[question.reviewKey] !== true) break;
      start = Math.min(LAST_WEEK, question.week + 1);
    }
    result[categoryId] = start;
  }
  return result;
}
