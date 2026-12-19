// v57: the daily session keeps the length the learner chose (15/30/60/90 minutes) on heavy
// days too: kanji, grammar, vocabulary and the dictation all asking for a place, a backlog of
// due questions and cards, lessons to reopen and new ones to start. A property test over many
// seeded days (js/study-session.js buildStudySession + withOptionalSteps).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildStudySession, withOptionalSteps } from '../js/study-session.js';
import { heldNoteText } from '../js/session-page.js';

const lessons = JSON.parse(fs.readFileSync(new URL('../data/lessons.json', import.meta.url), 'utf8'));
const allLessons = lessons.categories.flatMap((category) => category.weeks.flatMap((week) => week.lessons.map((lesson) => lesson.id)));

function rng(seed) {
  let state = (seed * 2654435761) >>> 0 || 1;
  return () => {
    state ^= state << 13; state >>>= 0; state ^= state >> 17; state ^= state << 5; state >>>= 0;
    return state / 4294967296;
  };
}

/** One heavy day: everything due at once, in random amounts. */
function heavyDay(seed) {
  const random = rng(seed);
  const count = (max) => Math.floor(random() * max);
  const now = new Date(Date.UTC(2026, 11, 1 + (seed % 28), 1, 0));
  const dueAt = new Date(Number(now) - 3600e3).toISOString();
  const base = { attempts: 3, correctAttempts: 1, lapses: 1, intervalDays: 1, dueAt, lastReviewedAt: '2026-11-01T00:00:00.000Z' };
  const result = () => (random() < 0.35 ? 'wrong' : 'correct');
  const reviews = [];
  const question = (key, categoryId, extra = {}) => reviews.push({ ...base, key, lessonId: key.split(':')[0], categoryId, source: 'lesson-book', prompt: `Q ${key}`, options: ['a', 'b', 'c'], correctIndex: 1, correctAnswer: 'b', lastResult: result(), ...extra });
  const card = (key, categoryId, extra = {}) => reviews.push({ ...base, key, lessonId: key.split(':')[0], categoryId, source: 'flashcard', prompt: key, correctAnswer: 'x · y', lastResult: result(), ...extra });
  const lesson = (prefix) => `${prefix}${1 + count(6)}d${1 + count(6)}`;
  for (let i = 0; i < count(220); i += 1) question(`${lesson('g')}:q${i}`, 'grammar');
  for (let i = 0; i < count(30); i += 1) question(`${lesson('r')}:q${i}`, 'reading');
  for (let i = 0; i < count(30); i += 1) question(`${lesson('l')}:x${i}`, 'listening', { options: ['x', 'y', 'z'], correctIndex: -1, correctAnswer: 'x → y → z' });
  for (let i = 0; i < count(40); i += 1) card(`${lesson('v')}:f:word:w${i}`, 'vocabulary');
  for (let i = 0; i < count(40); i += 1) card(`${lesson('k')}:f:word:k${i}`, 'kanji', { prompt: '禁止', correctAnswer: 'きんし · cấm' });
  for (let i = 0; i < count(30); i += 1) card(`${lesson('g')}:f:grammar:g${i}`, 'grammar');
  for (let i = 0; i < count(30); i += 1) card(`${lesson('r')}:f:other:o${i}`, 'reading');
  const progress = {};
  const done = random();
  for (const id of allLessons) if (random() < done) progress[id] = true;
  const pickOne = (options) => options[count(options.length)];
  const scheduler = random() < 0.3 ? null : { reviewsPerDay: pickOne([30, 50, 100, 200, 500]), newLessonsPerDay: pickOne([1, 2, 3, 5, 8]), spreadBacklog: random() < 0.6, backlogDays: pickOne([3, 5, 7, 14]) };
  const dictation = random() < 0.8 ? { kind: 'dictation', phase: 'dictation', title: 'Nghe chép', minutes: 3, lessonId: 'l1d1' } : null;
  return { now, reviews, progress, scheduler, dictation };
}

const total = (session) => session.steps.reduce((sum, step) => sum + step.minutes, 0);

test('on heavy days a session never runs past the length chosen, and every lesson keeps 4 minutes', () => {
  const over = [];
  for (let seed = 1; seed <= 1200; seed += 1) {
    const day = heavyDay(seed);
    for (const minutes of [15, 30, 60, 90]) {
      const plan = buildStudySession({ lessons, progress: day.progress, reviews: day.reviews, minutes, now: day.now, scheduler: day.scheduler });
      const session = withOptionalSteps(plan, { reviews: day.reviews, now: day.now, scheduler: day.scheduler, dictation: day.dictation });
      if (total(session) > minutes) over.push(`${seed}/${minutes}: ${session.steps.map((step) => `${step.kind}:${step.minutes}`).join(' ')}`);
      for (const step of session.steps) {
        assert.ok(Number.isInteger(step.minutes) && step.minutes >= 1, `${seed}/${minutes}: ${step.kind} ${step.minutes}`);
        if (step.kind === 'lesson') assert.ok(step.minutes >= 4, `${seed}/${minutes}: a lesson of ${step.minutes} minutes`);
      }
      assert.equal(session.steps.at(-1).kind, 'summary');
      assert.ok(session.optional.chosen.length <= session.optional.cap);
    }
  }
  assert.deepEqual(over.slice(0, 5), [], `${over.length} sessions ran over`);
});

test('a short session still makes room for one optional step by asking fewer known questions, never fewer mistakes', () => {
  for (let seed = 1; seed <= 400; seed += 1) {
    const day = heavyDay(seed);
    const plan = buildStudySession({ lessons, progress: day.progress, reviews: day.reviews, minutes: 15, now: day.now, scheduler: day.scheduler });
    const session = withOptionalSteps(plan, { reviews: day.reviews, now: day.now, scheduler: day.scheduler, dictation: day.dictation });
    const asked = (entry) => entry.steps.filter((step) => step.kind === 'questions').flatMap((step) => step.items);
    const mistakes = (entry) => asked(entry).filter((item) => item.lastResult !== 'correct').map((item) => item.reviewKey);
    assert.deepEqual(mistakes(session), mistakes(plan), `${seed}: the mistakes are all still asked`);
    const known = plan.steps.filter((step) => step.phase === 'review').flatMap((step) => step.items).filter((item) => item.lastResult === 'correct').length;
    const newLessons = plan.steps.filter((step) => step.phase === 'new').length;
    if (day.dictation && (known >= 3 || newLessons)) {
      assert.equal(session.optional.chosen.length, 1, `${seed}: ${plan.steps.map((step) => `${step.kind}:${step.minutes}`).join(' ')}`);
    }
    // What waits is said: the known questions and the lessons left for another day.
    const lessonsLeft = session.steps.filter((step) => step.kind === 'lesson').map((step) => step.lessonId);
    assert.deepEqual(plan.steps.filter((step) => step.kind === 'lesson' && !lessonsLeft.includes(step.lessonId)).map((step) => step.lessonId), session.optional.room.lessons);
    assert.equal(asked(plan).length - asked(session).length, session.optional.room.questions);
  }
});

test('the overview says when a new lesson waits for tomorrow to make room', () => {
  assert.equal(heldNoteText({ held: [], room: { questions: 2, lessons: [] } }), '');
  assert.match(heldNoteText({ held: [], room: { questions: 0, lessons: ['g2d1'] } }), /^Bài mới cuối để sang ngày mai/u);
  assert.match(heldNoteText({ held: ['kanji'], room: { questions: 0, lessons: ['g2d1', 'v2d1'] } }), /Hán tự cho ngày khác\..* 2 bài mới cuối để sang ngày mai/u);
});
