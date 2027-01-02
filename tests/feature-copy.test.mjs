import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const { paceText } = await import('../js/feature-panels.js');
const { formatDuration, describeDay } = await import('../js/stats-page.js');
const { STUDY_ROUTES } = await import('../js/feature-runtime.js');

test('pace reads per day, or per week when under one a day', () => {
  assert.equal(paceText(1.26), '1,3 bài/ngày');
  assert.equal(paceText(1), '1 bài/ngày');
  assert.equal(paceText(0.3), '3 bài/tuần');
  assert.equal(paceText(1 / 7), '1 bài/tuần');
  assert.equal(paceText(0), '0 bài/ngày');
  assert.equal(paceText(NaN), '0 bài/ngày');
});

test('durations and day descriptions are natural Vietnamese', () => {
  assert.equal(formatDuration(0), '0 phút');
  assert.equal(formatDuration(59.6), '1 giờ');
  assert.equal(formatDuration(125), '2 giờ 5 phút');
  assert.equal(describeDay({ day: '2026-12-18', minutes: 3, lessons: 1, answered: 4, correct: 3, estimated: true }),
    'Thứ Sáu, 18/12: 3 phút · 1 bài · 4 câu (đúng 3) — ước tính');
  assert.equal(describeDay({ day: '2026-12-20' }), 'Chủ Nhật, 20/12: chưa học');
});

test('study time is only counted on study routes', () => {
  assert.ok(STUDY_ROUTES.includes('lesson'));
  assert.ok(!STUDY_ROUTES.includes('dashboard'));
  assert.ok(!STUDY_ROUTES.includes('stats'));
});

test('no page sets inline style attributes (the CSP forbids them)', () => {
  for (const file of fs.readdirSync(new URL('../js/', import.meta.url)).filter((name) => name.endsWith('.js'))) {
    assert.ok(!fs.readFileSync(new URL(`../js/${file}`, import.meta.url), 'utf8').includes('style="'), file);
  }
});

test('v113: pages speak of the AI, not of its provider, models or protocols', () => {
  // js/live.js keeps its own error texts: liveFallbackNotice never shows them.
  for (const file of fs.readdirSync(new URL('../js/', import.meta.url)).filter((name) => name.endsWith('.js') && name !== 'live.js')) {
    const code = fs.readFileSync(new URL(`../js/${file}`, import.meta.url), 'utf8').replace(/\/\*[^]*?\*\/|^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(code, /Gemini Live|(?:hỏi|tới) Gemini|Live model|[Pp]hiên Live|WebSocket\/|Định dạng schema|[Mm]odel (?:cho|nhanh|khác)/, file);
  }
});

test('notification permission is only requested from the click handler', () => {
  const sources = ['js/feature-panels.js', 'js/feature-runtime.js', 'js/app.js', 'js/dashboard.js']
    .map((file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
  const calls = sources.join('\n').match(/requestPermission\(/g) || [];
  assert.equal(calls.length, 1);
  const panels = sources[0];
  const handler = panels.slice(panels.indexOf('container.onclick'), panels.indexOf('container.onchange'));
  assert.match(handler, /Notification\.requestPermission\(\)/);
});
