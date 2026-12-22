// What a tap opens loads first, and Chrome may finish the second import() of a module that is still
// loading before the first: the word tapped first then stayed on screen (v87, fixed in v90).
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.location = { hash: '#/lesson/r3d1' };
const { ifStillHere } = await import('../js/router.js');

test('of taps still waiting for their code only the last one opens, whichever is ready first', () => {
  const opened = [];
  const first = ifStillHere(() => opened.push('first'));
  const second = ifStillHere(() => opened.push('second'));
  second();
  first();
  assert.deepEqual(opened, ['second']);
});

test('nothing opens on a page the learner has moved on to', () => {
  const opened = [];
  const open = ifStillHere(() => opened.push('late'));
  location.hash = '#/review';
  open();
  assert.deepEqual(opened, []);
});
