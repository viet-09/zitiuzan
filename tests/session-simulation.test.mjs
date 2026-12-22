// v57 review of the daily session's orchestration (js/study-session.js): a seeded learner
// does the session every day for 60 days (tests/helpers/session-sim.mjs) at 15, 30, 60 and
// 90 minutes, and four things must hold — the session keeps its length, no optional step
// waits for ever, a mistake comes back within days, and the days do not all look alike.
// Found by this simulation and fixed in v57: Nghe chép chosen 1 day in 58 at 30 minutes; a
// mistake waiting up to 20 days behind a spread backlog at 90 minutes. v58: the "recent mistakes
// are never deferred" rule moved into planReviewLoad; a reading/listening mistake waited 13–17
// days behind older due questions for one of the two context-lesson places (now a lesson
// with a mistake goes first), and the optional steps' turn now goes round a fixed list.
import test from 'node:test';
import assert from 'node:assert/strict';
import { longestWait, mistakesComeBack, simulate } from './helpers/session-sim.mjs';
import { RECENT_MISTAKE_DAYS, buildStudySession, sessionReviews } from '../js/study-session.js';
import { planReviewLoad } from '../js/review-load.js';

const runs = [[15, 1], [15, 2], [30, 1], [30, 2], [60, 1], [90, 1]].map(([minutes, seed]) => ({ minutes, seed, run: simulate({ minutes, seed, days: 60 }) }));

test('60 days: every session keeps the length chosen', () => {
  for (const { minutes, seed, run } of runs) {
    const over = run.days.filter((day) => day.minutes > minutes);
    assert.deepEqual(over.map((day) => `${day.day}: ${day.minutes}`), [], `${minutes} min, seed ${seed}`);
    assert.ok(run.days.every((day) => day.steps.at(-1) === 'summary'));
  }
});

test('60 days: a mistake comes back the next day as a rule, within days at worst', (t) => {
  for (const { minutes, seed, run } of runs) {
    const { back, open } = mistakesComeBack(run.days);
    const sorted = [...back].sort((a, b) => a - b);
    const within = (days) => sorted.filter((value) => value <= days).length / sorted.length;
    t.diagnostic(`${minutes} min seed ${seed}: ${sorted.length} mistakes, next day ${(within(1) * 100).toFixed(0)}%, within 3 days ${(within(3) * 100).toFixed(0)}%, longest ${sorted.at(-1)} days`);
    assert.equal(open, 0, `${minutes} min: a mistake never came back`);
    assert.ok(within(1) >= 0.95, `${minutes} min: ${within(1)} the next day`);
    assert.ok(within(3) >= 0.99, `${minutes} min: ${within(3)} within 3 days`);
    assert.ok(sorted.at(-1) <= 4, `${minutes} min: a mistake waited ${sorted.at(-1)} days`);
  }
});

test('60 days: no optional step waits for ever', (t) => {
  for (const { minutes, seed, run } of runs) {
    const waits = longestWait(run.days);
    t.diagnostic(`${minutes} min seed ${seed}: ${Object.entries(waits).map(([kind, w]) => `${kind} ${w.chosen}/${w.offered} (longest wait ${w.longest})`).join(', ')}`);
    for (const [kind, { offered, chosen, longest }] of Object.entries(waits)) {
      if (offered < 10) continue;
      // v84: real exam questions come by need, about twice a week and at least once.
      if (kind === 'exam') { assert.ok(chosen >= offered / 7 && longest <= 7, `${minutes} min: exam ${chosen} of ${offered} days, waited ${longest}`); continue; }
      assert.ok(chosen >= offered / (minutes <= 15 ? 8 : 5), `${minutes} min: ${kind} ${chosen} of ${offered} days`);
      assert.ok(longest <= (minutes <= 15 ? 9 : 5), `${minutes} min: ${kind} waited ${longest} days`);
    }
  }
});

test('60 days: the weeks have variety — several kinds of optional step each week', () => {
  for (const { minutes, run } of runs) {
    for (let start = 14; start + 7 <= run.days.length; start += 7) {
      const week = run.days.slice(start, start + 7);
      const offered = new Set(week.flatMap((day) => day.candidates));
      const chosen = new Set(week.flatMap((day) => day.chosen));
      assert.ok(chosen.size >= Math.min(offered.size, minutes <= 15 ? 2 : 3), `${minutes} min, days ${start}-${start + 6}: ${[...chosen]} of ${[...offered]}`);
      // Not the very same steps every day of the week.
      const shapes = new Set(week.map((day) => day.steps.join()));
      assert.ok(shapes.size >= 2, `${minutes} min, days ${start}-${start + 6}: one shape`);
    }
  }
});

test('a mistake of the last two days is asked even when the daily limit spreads the backlog', () => {
  const now = new Date(2027, 1, 10, 9, 0);
  const iso = (days) => new Date(now.getTime() - days * 86_400_000).toISOString();
  const card = (key, extra) => ({ key, lessonId: key.split(':')[0], categoryId: 'vocabulary', source: 'flashcard', prompt: key, correctAnswer: 'x · y', attempts: 3, correctAttempts: 2, lapses: 0, intervalDays: 1, lastResult: 'correct', lastReviewedAt: iso(9), dueAt: iso(5), ...extra });
  const backlog = Array.from({ length: 120 }, (_, i) => card(`v1d1:f:word:old${i}`));
  const mistake = card('v1d2:f:word:x', { lastResult: 'wrong', lapses: 1, lastReviewedAt: iso(1), dueAt: iso(0.9) });
  const stale = card('v1d2:f:word:y', { lastResult: 'wrong', lapses: 1, lastReviewedAt: iso(RECENT_MISTAKE_DAYS + 1), dueAt: iso(RECENT_MISTAKE_DAYS) });
  const all = [...backlog, mistake, stale];
  const load = planReviewLoad(all, { now, settings: { reviewsPerDay: 30, spreadBacklog: true, backlogDays: 14 } });
  const visible = sessionReviews(all, load, now);
  assert.ok(visible.includes(mistake));
  assert.equal(visible.includes(stale), !load.deferredKeys.has(stale.key), 'an older mistake follows the load plan');
  // And the recall cards put mistakes first.
  const plan = buildStudySession({ lessons: { categories: [] }, reviews: all, now, minutes: 15, scheduler: { reviewsPerDay: 30, spreadBacklog: true, backlogDays: 14 } });
  const cards = plan.steps.find((step) => step.kind === 'cards');
  const firstWrong = cards.items.findIndex((item) => item.lastResult !== 'wrong');
  assert.ok(cards.items.slice(0, firstWrong < 0 ? undefined : firstWrong).some((item) => item.reviewKey === mistake.key), 'mistakes lead the recall cards');
  assert.ok(cards.items.slice(firstWrong).every((item) => item.lastResult === 'correct'));
});
