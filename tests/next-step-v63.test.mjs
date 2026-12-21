import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const { buildTodayGuidance } = await import('../js/learning-engine.js');
const { buildPetCoachState } = await import('../js/pet.js');

test('v63: guidance explains due and repeated mistakes before new lessons', () => {
  const guidance = buildTodayGuidance({
    dueCount: 12,
    repeatedMistakes: 4,
    weakestCategory: 'grammar',
    forecast: [{ count: 12 }, { count: 31 }, { count: 8 }],
  });
  assert.equal(guidance.priority, 'review');
  assert.match(guidance.reason, /12 mục đến hạn/);
  assert.match(guidance.reason, /4 lỗi lặp lại/);
  assert.match(guidance.reason, /ngữ pháp/);
  assert.match(guidance.forecastText, /Ngày mai 31 mục/);
  assert.match(guidance.advice, /trước khi thêm bài mới/);
});

test('v63: guidance is calm when the load is light or data is missing', () => {
  const light = buildTodayGuidance({ dueCount: 0, forecast: [{ count: 0 }, { count: 3 }] });
  assert.equal(light.priority, 'new-lesson');
  assert.match(light.advice, /có thể học bài mới/);
  const empty = buildTodayGuidance();
  assert.equal(empty.dueCount, 0);
  assert.match(empty.forecastText, /7 ngày tới 0 mục/);
});

test('v63: dashboard always shows why and forecast; pet uses the same reason', () => {
  const dashboard = read('js/dashboard.js');
  assert.match(dashboard, /buildTodayGuidance/);
  assert.match(dashboard, /Vì sao bước này\?/);
  assert.match(dashboard, /data-today-forecast/);
  const coach = buildPetCoachState({
    dailyPlan: [{ type: 'review' }],
    weaknessProfile: { due: 9, top: [{ categoryId: 'grammar' }] },
    miniTest: [{ categoryId: 'grammar' }],
    guidance: buildTodayGuidance({ dueCount: 9, repeatedMistakes: 2, weakestCategory: 'grammar', forecast: [{ count: 9 }, { count: 20 }] }),
  });
  assert.match(coach.quest.reason, /9 mục đến hạn/);
  assert.match(coach.quest.reason, /2 lỗi lặp lại/);
});

test('v63: long lessons expose current section and remaining practice', () => {
  const lesson = read('js/lesson.js');
  const css = read('css/styles.css');
  assert.match(lesson, /aria-current/);
  assert.match(lesson, /còn \$\{remaining\} câu/);
  assert.match(lesson, /IntersectionObserver|updateLessonNavCurrent/);
  assert.match(css, /\.lesson-local-nav[^}]*position:\s*sticky/s);
  assert.match(css, /\.lesson-local-nav button\[aria-current="true"\]/);
});
