// v54: "Học tiếp" never offers a lesson the learner already finished. When the lesson it
// remembers is done (here or, through sync, on another device), the card offers the next
// lesson of that skill not done yet, or nothing at the end of the skill.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';

Object.defineProperty(globalThis, 'localStorage', { value: createFakeStorage(), configurable: true });
const { resumeTarget } = await import('../js/resume.js');

const lessons = { categories: [
  { id: 'kanji', weeks: [{ lessons: [{ id: 'k1d1' }, { id: 'k1d2' }] }, { lessons: [{ id: 'k2d1' }, { id: 'k2d2' }] }] },
  { id: 'grammar', weeks: [{ lessons: [{ id: 'g1d1' }] }] },
] };
const now = new Date('2026-12-19T09:00:00Z');
const at = (minutesAgo) => new Date(now.getTime() - minutesAgo * 60_000).toISOString();
const resume = (lessonId, extra = {}) => ({ lessonId, part: 'lesson-practice', heading: '', ratio: 0.3, at: at(30), ...extra });

test('a lesson not finished yet: back to where the learner was', () => {
  assert.deepEqual(resumeTarget(resume('k1d2'), { lessons, isDone: () => false, now }), { kind: 'resume', lessonId: 'k1d2' });
});

test('a finished lesson: the next one of the same skill not done yet', () => {
  const done = new Set(['k1d2', 'k2d1']);
  assert.deepEqual(resumeTarget(resume('k1d2'), { lessons, isDone: (id) => done.has(id), now }), { kind: 'next', lessonId: 'k2d2', after: 'k1d2' });
});

test('the last lesson of a skill, or everything after it done: no card', () => {
  assert.equal(resumeTarget(resume('g1d1'), { lessons, isDone: () => true, now }), null);
  const done = new Set(['k2d1', 'k2d2']);
  assert.equal(resumeTarget(resume('k2d1'), { lessons, isDone: (id) => done.has(id), now }), null);
});

test('stale, unknown or malformed points offer nothing', () => {
  assert.equal(resumeTarget(resume('k1d1', { at: at(40 * 24 * 60) }), { lessons, isDone: () => false, now }), null);
  assert.equal(resumeTarget(resume('x9d9'), { lessons, isDone: () => false, now }), null);
  assert.equal(resumeTarget(null, { lessons, isDone: () => false, now }), null);
});
