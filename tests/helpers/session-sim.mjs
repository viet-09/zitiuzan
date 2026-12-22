// A seeded learner who does the daily session (js/study-session.js) every day for a number of
// days: each step of the plan is done, answers right or wrong at a learner's rates, records
// go through the app's own scheduler (recordReviewResult), new lessons add their recall
// cards and practice questions. What each day planned is kept, for the property checks of
// tests/session-simulation.test.mjs.
import fs from 'node:fs';
import { buildStudySession, withOptionalSteps } from '../../js/study-session.js';
import { recordReviewResult } from '../../js/learning-engine.js';
import { addDictationStep } from '../../js/dictation.js';
import { examStep } from '../../js/session-plan.js';

export const lessons = JSON.parse(fs.readFileSync(new URL('../../data/lessons.json', import.meta.url), 'utf8'));

export function seededRandom(seed) {
  let state = (Number(seed) * 2654435761) >>> 0 || 1;
  return () => {
    state ^= state << 13; state >>>= 0; state ^= state >> 17; state ^= state << 5; state >>>= 0;
    return state / 4294967296;
  };
}

const lessonCategory = new Map(lessons.categories.flatMap((category) => category.weeks.flatMap((week) => week.lessons.map((lesson) => [lesson.id, category.id]))));

/** The records a finished lesson leaves: its recall cards (answered once) and practice questions. */
function lessonRecords(lessonId, random, now) {
  const category = lessonCategory.get(lessonId);
  const rows = [];
  const card = (kind, i, extra = {}) => rows.push({ key: `${lessonId}:f:${kind}:${i}`, lessonId, categoryId: category, source: 'flashcard', prompt: `${lessonId} ${kind} ${i}`, correctAnswer: 'x · y', ...extra });
  const question = (i, extra = {}) => rows.push({ key: `${lessonId}:q${i}`, lessonId, categoryId: category, source: 'lesson-book', prompt: `Q ${lessonId} ${i}`, options: ['a', 'b', 'c', 'd'], correctIndex: 1, correctAnswer: 'b', ...extra });
  if (category === 'vocabulary') for (let i = 0; i < 10; i += 1) card('word', i);
  if (category === 'kanji') for (let i = 0; i < 8; i += 1) card('word', i, { prompt: '禁止', correctAnswer: 'きんし · cấm' });
  if (category === 'grammar') for (let i = 0; i < 4; i += 1) card('grammar', i);
  for (let i = 0; i < 4; i += 1) question(i, category === 'listening' && i === 3 ? { options: ['x', 'y', 'z'], correctIndex: -1, correctAnswer: 'x → y → z' } : {});
  return rows.map((row) => recordReviewResult(null, { ...row, correct: random() < 0.8, now }));
}

/**
 * Runs `days` days at `minutes` a day. Returns { days: [{ day, minutes, steps, chosen,
 * candidates, asked: Set(key), wrong: [key] }], reviews }.
 */
export function simulate({ minutes = 30, days = 60, seed = 1, accuracy = 0.75, onDay = null } = {}) {
  const random = seededRandom(seed * 7919 + minutes);
  const reviews = new Map();
  const progress = {};
  const drills = {};
  const log = [];
  for (let d = 0; d < days; d += 1) {
    const now = new Date(2027, 0, 4 + d, 9, 0);
    const list = [...reviews.values()];
    const plan = buildStudySession({ lessons, progress, reviews: list, minutes, now });
    const dictation = addDictationStep(plan, { lessons, progress }).steps.find((step) => step.kind === 'dictation') || null;
    const session = withOptionalSteps(plan, { reviews: list, now, dictation, exam: examStep({ drills, progress, minutes, now }) });
    onDay?.({ d, now, reviews: list, plan, session });
    const asked = new Set();
    const wrong = [];
    const answer = (key, extra = {}) => {
      const prior = reviews.get(key);
      if (!prior) return;
      const correct = random() < (prior.lastResult === 'correct' ? accuracy + 0.1 : accuracy - 0.1);
      asked.add(key);
      if (!correct) wrong.push(key);
      reviews.set(key, recordReviewResult(prior, { key, lessonId: prior.lessonId, categoryId: prior.categoryId, source: prior.source, prompt: prior.prompt, correctAnswer: prior.correctAnswer, correct, now, ...extra }));
    };
    const later = new Date(now.getTime() + 60_000);
    for (const step of session.steps) {
      if (step.kind === 'questions') for (const item of step.items) answer(item.reviewKey);
      else if (step.kind === 'cards') for (const item of step.items) answer(item.reviewKey);
      else if (['vocab', 'kanji', 'grammar'].includes(step.kind)) for (const key of step.keys) answer(key, { grade: 'good' });
      else if (step.kind === 'lesson' && step.phase === 'context') {
        for (const row of [...reviews.values()].filter((entry) => entry.lessonId === step.lessonId && entry.source === 'lesson-book' && Date.parse(entry.dueAt) <= now.getTime() + 86_400_000)) answer(row.key);
      } else if (step.kind === 'exam') {
        drills[`${step.type}|day-${d}`] = { t: later.getTime(), v: [Math.round(random() * 5), 5] };
      } else if (step.kind === 'lesson' && step.phase === 'new' && !progress[step.lessonId]) {
        progress[step.lessonId] = true;
        for (const row of lessonRecords(step.lessonId, random, later)) reviews.set(row.key, row);
      }
    }
    log.push({
      day: session.day,
      minutes: session.steps.reduce((sum, step) => sum + step.minutes, 0),
      steps: session.steps.map((step) => step.kind),
      chosen: session.optional.chosen,
      candidates: [...session.optional.chosen, ...session.optional.held],
      asked,
      wrong,
    });
  }
  return { days: log, reviews: [...reviews.values()], progress };
}

/** Days until each wrong answer is asked again ({ back: [n], open: n still waiting at the end }). */
export function mistakesComeBack(days, { horizon = 14 } = {}) {
  const back = [];
  let open = 0;
  days.forEach((entry, d) => {
    for (const key of entry.wrong) {
      const next = days.findIndex((later, e) => e > d && later.asked.has(key));
      if (next > 0) back.push(next - d);
      else if (days.length - d > horizon) open += 1;
    }
  });
  return { back, open };
}

/** For each optional step: the longest run of days it could have come and did not. */
export function longestWait(days) {
  const waits = {};
  for (const kind of ['vocab', 'kanji', 'grammar', 'dictation', 'exam']) {
    let run = 0;
    let longest = 0;
    let offered = 0;
    let chosen = 0;
    for (const entry of days) {
      if (!entry.candidates.includes(kind)) continue;
      offered += 1;
      if (entry.chosen.includes(kind)) { chosen += 1; run = 0; } else { run += 1; longest = Math.max(longest, run); }
    }
    waits[kind] = { offered, chosen, longest };
  }
  return waits;
}
