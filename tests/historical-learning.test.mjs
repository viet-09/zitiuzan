import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recoverReview } from '../js/review-recovery.js';
import { summarizeAttempt } from '../js/exam-history.js';
import { normalizeTutorReply } from '../js/tutor-prompt.js';
import { applyAnswerKeyMigration, calculateReadiness, buildDailyPlan, buildMiniTest, summarizeMastery } from '../js/learning-engine.js';
import { buildStudySession } from '../js/study-session.js';

const now = new Date('2026-12-14T05:00:00Z');
const lessons = { categories: ['kanji','vocabulary','grammar','reading','listening'].map((id) => ({
  id, weeks: [{ week: 1, lessons: [{ id: id[0] + '1d1', title: id }] }],
})) };
const original = { key: 'k1d1:q0', lessonId: 'k1d1', categoryId: 'kanji', source: 'mini-test',
  prompt: '山やま', options: ['川かわ','山やま'], selectedAnswer: '山やま', correctAnswer: '山やま', correctIndex: 1,
  lastResult: 'correct', attempts: 3, correctAttempts: 2, lapses: 1, intervalDays: 3,
  lastReviewedAt: '2026-12-01T00:00:00Z', dueAt: '2026-12-04T00:00:00Z' };
const question = { prompt: '{山|やま}', options: ['{川|かわ}', '{山|やま}'], answerIndex: 1, answerSource: 'book-key' };
const recover = (row, q = question) => recoverReview(row, () => ({ practice: [q] }));
test('recover only an exact, internally consistent printed-key response, preserving the source record', () => {
  const restored = recover(original);
  assert.equal(restored.source, 'lesson-book');
  assert.equal(restored.correctAttempts, 2);
  assert.equal(restored.dueAt, original.dueAt);
  assert.equal(original.source, 'mini-test');
  assert.equal(buildMiniTest([restored], { now, includeRetention: true })[0].prompt, question.prompt);
  for (const change of [{ source:'retired' }, { key:'k1d1:r0' }, { categoryId:'reading' }, { prompt:'山?' },
    { selectedAnswer:'川かわ' }, { options:['山やま','川かわ'] }, { attempts:0 }, { dueAt:'bad' }]) {
    const row = { ...original, ...change };
    assert.equal(recover(row), row);
  }
  for (const change of [{ type:'order' }, { answerSource:'unverified' }, { answerSource:'ai-solved' }]) {
    assert.equal(recover(original, { ...question, ...change }), original);
  }
});
test('a changed answer schedules revalidation with zero assessment evidence', () => {
  const reset = recover(original, { ...question, answerIndex: 0 });
  assert.equal(reset.attempts, 0);
  assert.equal(summarizeMastery([reset], now).assessed, 0);
  assert.equal(calculateReadiness({ lessons, reviews: [reset] }).measuredCategories, 0);
  assert.equal(buildMiniTest([reset], { now, includeRetention:true })[0].correctIndex, 0);
});
const result = (section, number, answer, right) => ({ question_id: section + ':p:' + number, user_answer: answer, is_correct: right });
const blank = '(không trả lời)';
const example = { score: { percentage:'50%',max:4,total:2 }, detailed_review: [
  result('vocab_grammar',1,'a',true),result('vocab_grammar',2,blank,true),
  result('reading',1,blank,false),result('listening',1,'b',false),
] };
test('old blank credit is flagged, no details are cached or counted as answered, and group scores do not create three skills', () => {
  const row = summarizeAttempt(example);
  assert.equal(row.score.percentage, '50%');
  assert.equal(row.invalidCredits, 1);
  assert.equal(row.detailed_review, undefined);
  const r = calculateReadiness({ lessons, examHistory: [row], progress: {k1d1:true}, now });
  assert.equal(r.measuredCategories, 1);
  assert.equal(r.evidenceByCategory.reading.examQuestions, 0);
  assert.equal(r.evidenceByCategory.listening.examQuestions, 1);
  assert.equal(r.evidenceByCategory.grammar.examQuestions, 0);
  assert.equal(r.evidenceByCategory.kanji.examQuestions, 0);
  assert.equal(r.trend.days7.samples, 0);
  assert.equal(summarizeAttempt({ ...example, detailed_review: [...example.detailed_review,example.detailed_review[0]] }).participation, undefined);
});
test('dashboard and actual session prioritize reading and listening at low confidence even with a review backlog', () => {
  const examHistory = [summarizeAttempt(example)];
  const reviews = Array.from({length:35}, (_,i)=>({...recover(original),key:'k1d1:q'+i}));
  const options = { lessons, reviews, examHistory, now, minutes: 15 };
  const plan = buildDailyPlan(options);
  assert.deepEqual(plan.slice(1).map(x=>x.categoryId).sort(), ['listening','reading']);
  const session = buildStudySession(options);
  assert.deepEqual(session.steps.filter(x=>x.kind==='lesson').map(x=>x.lessonId),plan.slice(1).map(x=>x.lessonId));
  assert.ok(session.steps.reduce((n,x)=>n+x.minutes,0)<=15);
  assert.equal(buildDailyPlan({...options, focus:'grammar'})[1].categoryId,'grammar');
});

test('a new multi-answer or ordering review survives the older choice-only migration', () => {
  const row = { ...recover(original), correctIndex:-1, correctAnswer:'A → B' };
  const migration = { [row.key]: { from: 'legacy-choice' } };
  assert.deepEqual(applyAnswerKeyMigration([row], migration).changed, []);
  assert.equal(buildMiniTest([row], { now, includeRetention:true }).length, 0);
  // The daily session asks it in its printed form instead of sending the learner to the lesson.
  const [first] = buildStudySession({ lessons, reviews:[row], now }).steps;
  assert.equal(first.phase,'review');
  assert.equal(first.items[0].isForm, true);
});
test('self-rated recall stays scheduled without counting as assessed knowledge', () => {
  const card = { ...recover(original), source: 'flashcard' };
  assert.equal(summarizeMastery([card], now).assessed, 0);
  assert.ok(buildStudySession({ lessons, reviews: [card], now }).steps.some(s => s.kind === 'cards'));
});

test('confidence can grow through distinct book items without borrowing a combined exam score', () => {
  const days = Array.from({ length: 10 }, (_, i) => ({ id: 'k1d' + i }));
  const plan = { categories: [{ id: 'kanji', weeks: [{ week: 1, lessons: days }] }] };
  const progress = Object.fromEntries(days.map(d => [d.id, true]));
  const reviews = days.flatMap(({ id }) => [0, 1, 2].map(i => ({
    ...recover(original), lessonId: id, key: id + ':q' + i,
  })));
  const confidence = rows => calculateReadiness({ lessons: plan, progress, reviews: rows, now }).evidenceByCategory.kanji.confidence;
  assert.equal(confidence(reviews), 'high');
  assert.equal(confidence(Array(30).fill(reviews[0])), 'low');
});

test('broken tutor readings preserve the Japanese base without guessed kana', () => {
  assert.equal(normalizeTutorReply('関{係|{者|しゃ} {禁止|きんし} {駅|えき'), '関係{者|しゃ} {禁止|きんし} 駅');
  assert.equal(normalizeTutorReply('例 {a: 1}'), '例 {a: 1}');
});
