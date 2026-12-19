import test from 'node:test';
import assert from 'node:assert/strict';

const { createAchievementWatch } = await import('../js/achievement-watch.js');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function setUp(route = 'dashboard', day = { a: 0, l: [] }) {
  const win = new EventTarget();
  const doc = { documentElement: { dataset: { route } } };
  const calls = [];
  const watch = createAchievementWatch({ win, doc, check: (announce) => calls.push(announce.sort()), delay: 5, today: () => day });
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
  await wait(20);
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
  const quiet = setUp('dashboard', { a: 0, l: [] });
  quiet.fire('n2:streak-updated', {});
  await wait(20);
  assert.deepEqual(quiet.calls, [[]]);
  const studied = setUp('dashboard', { a: 3, l: [] });
  studied.fire('n2:streak-updated', {});
  await wait(20);
  assert.deepEqual(studied.calls, [['streak']]);
});

test('nothing is checked during a mock exam; leaving it checks, with the exam ones too', async () => {
  const { calls, fire, doc, watch } = setUp('exam');
  fire('n2:route-changed', { route: 'exam' });
  fire('n2:activity-changed', { kind: 'answer' });
  await wait(20);
  assert.deepEqual(calls, []);
  assert.deepEqual(watch.pending().sort(), ['answers', 'fixed', 'mastery', 'streak']);
  doc.documentElement.dataset.route = 'dashboard';
  fire('n2:route-changed', { route: 'dashboard' });
  await wait(20);
  assert.deepEqual(calls, [['answers', 'fixed', 'mastery', 'mock', 'streak']]);
  // Moving between other pages does not check again.
  fire('n2:route-changed', { route: 'stats' });
  await wait(20);
  assert.equal(calls.length, 1);
});
