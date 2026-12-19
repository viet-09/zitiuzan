import test from 'node:test';
import assert from 'node:assert/strict';

const { createAchievementWatch, studiedHereToday } = await import('../js/achievement-watch.js');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function setUp(route = 'dashboard', studied = false) {
  const win = new EventTarget();
  const doc = { documentElement: { dataset: { route } } };
  const calls = [];
  const watch = createAchievementWatch({ win, doc, check: (announce) => calls.push(announce.sort()), delay: 5, studiedToday: () => studied });
  const fire = (type, detail) => win.dispatchEvent(Object.assign(new Event(type), { detail }));
  return { win, doc, calls, watch, fire };
}

test('study is announced for what it can earn; data from elsewhere is recorded quietly', async () => {
  const { calls, fire } = setUp();
  fire('n2:activity-changed', { kind: 'answer' });
  await wait(20);
  fire('n2:activity-changed', { kind: 'lesson' });
  await wait(20);
  fire('n2:activity-changed', { kind: 'remote' });
  fire('n2:activity-changed', { kind: 'time' }); // study time alone checks nothing
  fire('n2:notebook-changed', { key: 'x' }); // a notebook change that fixed nothing
  await wait(20);
  fire('n2:notebook-changed', { key: 'x', cleared: true });
  await wait(20);
  assert.deepEqual(calls, [['answers', 'fixed', 'mastery', 'streak'], ['lessons', 'parts', 'streak'], [], ['fixed']]);
});

test('events close together make one check', async () => {
  const { calls, fire } = setUp();
  fire('n2:activity-changed', { kind: 'answer' });
  fire('n2:activity-changed', { kind: 'lesson' });
  await wait(20);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ['answers', 'fixed', 'lessons', 'mastery', 'parts', 'streak']);
});

test('a streak update is news only after study on this device today', async () => {
  const quiet = setUp('dashboard', false);
  quiet.fire('n2:streak-updated', {});
  await wait(20);
  assert.deepEqual(quiet.calls, [[]]);
  const studied = setUp('dashboard', true);
  studied.fire('n2:streak-updated', {});
  await wait(20);
  assert.deepEqual(studied.calls, [['streak']]);
});

test('nothing is checked during a mock exam; leaving it checks what waited', async () => {
  const { calls, fire, doc, watch } = setUp('exam');
  fire('n2:route-changed', { route: 'exam' });
  fire('n2:activity-changed', { kind: 'answer' });
  await wait(20);
  assert.deepEqual(calls, []);
  assert.deepEqual(watch.pending().sort(), ['answers', 'fixed', 'mastery', 'streak']);
  doc.documentElement.dataset.route = 'dashboard';
  fire('n2:route-changed', { route: 'dashboard' });
  await wait(20);
  assert.deepEqual(calls, [['answers', 'fixed', 'mastery', 'streak']]);
  // Moving between other pages does not check again.
  fire('n2:route-changed', { route: 'stats' });
  await wait(20);
  assert.equal(calls.length, 1);
});

test('v60: data from another device is recorded at once, apart from the next answer', async () => {
  const { calls, fire } = setUp();
  fire('n2:activity-changed', { kind: 'remote' });
  // checked synchronously, before an answer a moment later can join it
  assert.deepEqual(calls, [[]]);
  fire('n2:activity-changed', { kind: 'answer' });
  await wait(20);
  assert.deepEqual(calls, [[], ['answers', 'fixed', 'mastery', 'streak']]);
  fire('n2:study-state-applied', { keys: ['notebook'] });
  fire('n2:notebook-changed', { synced: true, keys: ['k'] });
  assert.deepEqual(calls.slice(2), [[], []]);
});

test('v60: a quiet check runs during an exam (it shows nothing); one with news waits', async () => {
  const quiet = setUp('exam');
  quiet.fire('n2:route-changed', { route: 'exam' });
  quiet.watch.schedule([]); // the first look of a device opened onto #/exam
  await wait(20);
  assert.deepEqual(quiet.calls, [[]]);
  quiet.fire('n2:activity-changed', { kind: 'remote' });
  assert.deepEqual(quiet.calls, [[], []]);
});

test('v60: remote data during an exam with study waiting waits for the learner to leave', async () => {
  const { calls, fire, doc } = setUp('exam');
  fire('n2:route-changed', { route: 'exam' });
  fire('n2:activity-changed', { kind: 'answer' });
  fire('n2:activity-changed', { kind: 'remote' });
  await wait(20);
  assert.deepEqual(calls, []);
  doc.documentElement.dataset.route = 'stats';
  fire('n2:route-changed', { route: 'stats' });
  await wait(20);
  assert.deepEqual(calls, [['answers', 'fixed', 'mastery', 'streak']]);
});

test('v60: the exam achievements are news only for an attempt graded on this device', async () => {
  const visit = async (graded) => {
    const ctx = setUp('exam');
    ctx.fire('n2:route-changed', { route: 'exam' });
    if (graded) ctx.fire('n2:exam-graded', { id: 'a1' });
    ctx.doc.documentElement.dataset.route = 'dashboard';
    ctx.fire('n2:route-changed', { route: 'dashboard' });
    await wait(20);
    return ctx.calls;
  };
  // Another device's attempt arrived with the history while the exam page was open.
  assert.deepEqual(await visit(false), [[]]);
  assert.deepEqual(await visit(true), [['mock']]);
  // Graded after the learner had already left the page.
  const late = setUp('dashboard');
  late.fire('n2:exam-graded', { id: 'a2' });
  await wait(20);
  assert.deepEqual(late.calls, [['mock']]);
});

test('v60: only this device\'s own study today counts for the streak', () => {
  const now = new Date(2026, 11, 19, 10);
  const key = '2026-12-19';
  const log = (days) => ({ readLocal: () => ({ days }) });
  assert.equal(studiedHereToday(log({}), now), false);
  assert.equal(studiedHereToday(log({ [key]: { a: 0, l: [] } }), now), false);
  assert.equal(studiedHereToday(log({ [key]: { a: 2, l: [] } }), now), true);
  assert.equal(studiedHereToday(log({ [key]: { a: 0, l: ['k1d1'] } }), now), true);
  assert.equal(studiedHereToday(log({ '2026-12-18': { a: 9, l: [] } }), now), false);
});
