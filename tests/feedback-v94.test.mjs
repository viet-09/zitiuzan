import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// Feedback #3 (v94): a memory card flips when the card itself is clicked, instead
// of asking for a separate "Hiện đáp án" button under it. The three card surfaces
// (mistake notebook, study session, lesson) share the pattern; other reveal
// buttons (book answer, exam check, dictation transcript, saved sentence) stay.

const surfaces = [
  ['js/notebook-page.js', 'data-nb-flip', 'data-nb-reveal'],
  ['js/session-page.js', 'data-session-flip', 'data-session-reveal'],
  ['js/lesson.js', 'recall-flip', 'recall-reveal'],
];

test('v94 no memory-card surface keeps a separate reveal button', () => {
  for (const [path, flip, reveal] of surfaces) {
    const source = read(path);
    assert.ok(!source.includes(reveal), `${path} still renders ${reveal}`);
    assert.ok(source.includes(flip), `${path} has no flippable card (${flip})`);
  }
});

test('v94 the card itself is the flip control, with hint and pressed state', () => {
  for (const [path] of surfaces) {
    const source = read(path);
    assert.match(source, /flashcard/, `${path} card has no flashcard class`);
    assert.match(source, /flashAttrs\(/, `${path} card is not a focusable toggle`);
    assert.match(source, /flashHint\(/, `${path} has no visible flip hint`);
  }
  const helper = read('js/html.js');
  assert.match(helper, /role="button" tabindex="0" aria-pressed=/);
  assert.doesNotMatch(helper, /aria-label="Thẻ ghi nhớ/);
  assert.match(helper, /Bấm vào thẻ để lật/);
  const css = read('css/styles.css');
  assert.match(css, /\.flashcard\{cursor:pointer\}/);
  // The global :focus-visible outline covers the focused card.
  assert.match(css, /:focus-visible \{\n  outline: 2px solid var\(--accent-red\);/);
});

test('v94 flipping toggles the answer and never records a review', () => {
  const notebook = read('js/notebook-page.js');
  assert.match(notebook, /drill\.revealed = !drill\.revealed/);
  const session = read('js/session-page.js');
  assert.match(session, /revealed = !revealed/);
  const lesson = read('js/lesson.js');
  assert.match(lesson, /recallRevealed = !recallRevealed/);
  // The flip handlers sit before grading and contain no recordReview of their own:
  // grading stays behind the Chưa nhớ/Đã nhớ/Dễ buttons, as in v93.
  for (const [path] of surfaces) {
    const source = read(path);
    const flipAt = source.search(/revealed = !|recallRevealed = !/);
    assert.ok(flipAt > 0, `${path} flip handler missing`);
    assert.ok(!source.slice(flipAt, flipAt + 120).includes('recordReview'),
      `${path} flip handler records a review`);
  }
});

test('v94 a click on a control inside the card does not flip it', () => {
  for (const [path] of surfaces) {
    const source = read(path);
    assert.match(source, /innerCtl\(/,
      `${path} flip handler does not ignore inner controls`);
  }
});

test('v94 Enter and Space flip the focused card on every surface', () => {
  for (const [path] of surfaces) {
    assert.match(read(path), /flipKey\(/, `${path} has no Enter/Space flip`);
  }
  assert.match(read('js/html.js'), /e\.key==='Enter'\|\|e\.key===' '/);
});

test('v94 innerCtl covers buttons, links and fields', () => {
  assert.match(read('js/html.js'), /closest\('button,a,input,select,textarea,\[contenteditable\]'\)/);
});

test('v94 non-card reveal buttons are untouched', () => {
  assert.match(read('js/quiz-items.js'), /data-action="quiz-reveal"/);
  assert.match(read('js/exam.js'), /data-action="exam-check"/);
  assert.match(read('js/listening-practice.js'), /data-lp-reveal/);
  assert.match(read('js/sentence-mining.js'), /data-mined-reveal/);
});
