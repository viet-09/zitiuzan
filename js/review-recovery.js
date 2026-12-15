// Legacy screens stored either ruby markup or the browser's concatenated ruby text.
// Compare both exact representations, never fuzzy-match a different exercise.
const categories = { k: 'kanji', v: 'vocabulary', g: 'grammar', r: 'reading', l: 'listening' };

export function legacyLessonId(row) {
  if (!['lesson', 'mini-test'].includes(row?.source)) return '';
  const match = /^([kvgrl]\d+d\d+):q(\d+)$/.exec(row.key);
  return match && row.lessonId === match[1] && row.categoryId === categories[row.lessonId[0]] ? row.lessonId : '';
}

function matches(saved, original) {
  if (typeof saved !== 'string' || typeof original !== 'string' || !saved.trim()) return false;
  const value = original.normalize('NFC').trim();
  const rubyText = value.replace(/\{([^{}|]+)\|([^{}|]+)\}/g, '$1$2');
  return [value, rubyText].includes(saved.normalize('NFC').trim());
}

export function recoverReview(row, getContent) {
  const id = legacyLessonId(row);
  if (!id) return row;
  const lesson = getContent(id);
  const q = (lesson?.practice || lesson?.questions)?.[Number(row.key.split(':q')[1])];
  if (q?.answerSource !== 'book-key' || (q.type && q.type !== 'choice') || !matches(row.prompt, q.prompt)) return row;
  const options = q.options;
  if (!Array.isArray(options) || options.length < 2 || !Array.isArray(row.options)
    || options.length !== row.options.length || !options.every((o, i) => matches(row.options[i], o))
    || !Number.isInteger(q.answerIndex) || !options[q.answerIndex]
    || !Number.isInteger(row.correctIndex) || !matches(row.correctAnswer, options[row.correctIndex])) return row;
  const selected = options.map((o, i) => matches(row.selectedAnswer, o) ? i : -1).filter(i => i >= 0);
  if (selected.length !== 1 || row.lastResult !== (selected[0] === row.correctIndex ? 'correct' : 'wrong')
    || ![row.attempts, row.correctAttempts, row.lapses, row.intervalDays].every(n => Number.isSafeInteger(n) && n >= 0)
    || !row.attempts || row.correctAttempts + row.lapses !== row.attempts || row.intervalDays > 60
    || !(row.lastResult === 'correct' ? row.correctAttempts : row.lapses)
    || !(Date.parse(row.dueAt) >= Date.parse(row.lastReviewedAt))) return row;
  const restored = { ...row, source: 'lesson-book', prompt: q.prompt, options: [...options],
    correctIndex: q.answerIndex, correctAnswer: options[q.answerIndex], selectedAnswer: options[selected[0]] };
  if (row.correctIndex === q.answerIndex) return restored;
  // A changed key warrants a fresh check. Do not re-grade or credit past answers.
  return { ...restored, attempts: 0, correctAttempts: 0, lapses: 0, intervalDays: 0,
    selectedAnswer: '', lastResult: 'pending', dueAt: row.lastReviewedAt };
}
