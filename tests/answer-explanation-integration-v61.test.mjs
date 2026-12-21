import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createExplanationDeriver } from '../js/explanation-derive.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const content = {
  title: '家賃',
  sections: [{ words: [{ jp: '家賃', reading: 'やちん', en: 'rent' }] }],
  practice: [{ prompt: '毎月（　）を払います。', options: ['a. 家賃', 'b. 礼金'], answerIndex: 0, answerSource: 'book-key' }],
};

test('v61 patch: explanation is re-derived from lessonId:qN without syncing the model', () => {
  const derive = createExplanationDeriver({
    getContent: (id) => (id === 'v1d1' ? content : null),
    getVietnamese: () => 'tiền thuê nhà',
    getKanjiWordVietnamese: () => '',
    findLesson: () => ({ category: { id: 'vocabulary' }, week: { week: 1, lessons: [{ id: 'v1d1', day: 1 }] }, lesson: { id: 'v1d1', day: 1 } }),
    getLessons: () => ({ categories: [{ id: 'vocabulary', weeks: [{ week: 1, lessons: [{ id: 'v1d1', day: 1 }] }] }] }),
  });
  const model = derive.forReview({
    key: 'v1d1:q0', lessonId: 'v1d1', categoryId: 'vocabulary',
    prompt: content.practice[0].prompt, options: content.practice[0].options,
    correctIndex: 0, correctAnswer: 'a. 家賃', selectedAnswer: 'b. 礼金',
  });
  assert.equal(model.source, 'derived');
  assert.equal(model.knowledge.title, '家賃');
  assert.match(model.knowledge.meaningVi, /tiền thuê nhà/);
  assert.equal(derive.forReview({ key: 'v1d1:q0', lessonId: 'v1d1', categoryId: 'vocabulary', prompt: 'khác', options: ['x', 'y'], correctIndex: 0, correctAnswer: 'x' }), null);
});

test('v61 patch: lesson/session/review/notebook derive after answering, never serialize model into DOM', () => {
  for (const file of ['js/quiz-items.js', 'js/session-page.js', 'js/review.js', 'js/notebook-page.js']) {
    assert.match(read(file), /explanation-derive\.js/, `${file} imports deriver`);
  }
  assert.doesNotMatch(read('js/quiz-items.js'), /data-(?:knowledge|evidence)=/);
  assert.match(read('js/quiz-items.js'), /deriveExplanationForReview/);
});
