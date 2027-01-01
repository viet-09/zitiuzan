// v107: every verified book question carries a real authored explanation;
// the derived "Mục cần nhớ" template no longer counts as ready.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const SKILLS = ['kanji', 'vocabulary', 'grammar', 'reading', 'listening'];
const load = async (name) => JSON.parse(await readFile(new URL(`../data/book/${name}`, import.meta.url), 'utf8'));

test('v107: authored explanations cover every verified question, no template', async () => {
  let verified = 0; let authored = 0; const seen = new Set();
  for (const skill of SKILLS) {
    const book = await load(`${skill}.json`);
    const enrichment = await load(`${skill}.explanations.json`);
    for (const [lessonId, lesson] of Object.entries(book)) {
      const questions = lesson.practice || lesson.questions || [];
      const entries = enrichment[lessonId] || [];
      questions.forEach((question, index) => {
        if (question.answerSource === 'unverified') {
          assert.ok(!entries[index], `${lessonId}:q${index} unverified must not be authored yet`);
          return;
        }
        verified += 1;
        const text = entries[index];
        assert.equal(typeof text, 'string', `${lessonId}:q${index} missing authored`);
        assert.ok(text.trim().length >= 40, `${lessonId}:q${index} too thin`);
        assert.ok(!text.startsWith('Mục cần nhớ:'), `${lessonId}:q${index} derived template`);
        assert.ok(!/placeholder|TODO|lorem/i.test(text), `${lessonId}:q${index} placeholder`);
        assert.ok(!seen.has(text), `${lessonId}:q${index} duplicate explanation`);
        seen.add(text); authored += 1;
      });
    }
  }
  assert.equal(verified, 1814);
  assert.equal(authored, 1814);
});

test('v107: authored enrichment wins over a short inline correction', async () => {
  const { explainBookQuestion } = await import('../js/answer-explanation-producer.js');
  const result = explainBookQuestion({
    lessonId: 'g3d4', questionIndex: 0, categoryId: 'grammar',
    question: { prompt: 'x', options: ['a', 'b'], answerIndex: 0, explanation: 'sai → đúng' },
    authoredExplanation: 'Giải thích soạn sẵn bám ngữ cảnh, loại trừ lựa chọn còn lại và chỉ cách nhận diện lần sau.',
    content: { practice: [] },
  });
  assert.equal(result.explanation.startsWith('Giải thích soạn sẵn'), true);
});
