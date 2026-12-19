import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('no permanent tick is pinned to the companion after a completion', () => {
  // A ✓ badge sat on the sprite from the moment the pet outgrew "hatchling"
  // and nothing ever hid it, so finishing a lesson looked like feedback that
  // had got stuck on. The evolution stage is named in the coach panel instead.
  const art = read('js/pet-art.js');
  const css = read('css/styles.css');

  assert.doesNotMatch(art, /evolution-mark/);
  assert.doesNotMatch(art, /[✓✔☑]/);
  assert.doesNotMatch(css, /evolution-mark/);
  assert.doesNotMatch(css, /pet--evolution-(hatchling|companion)/);
});

test('reaction and bubble timers clear whatever node is mounted now', () => {
  const pet = read('js/pet.js');

  // render() replaces the widget's markup wholesale, so a node captured when a
  // message was shown can already be detached by the time its timer fires —
  // clearing the class on that orphan would leave the live bubble up for good.
  assert.match(pet, /function hideBubble\(\)/);
  assert.match(pet, /mount\.querySelector\('\.pet-widget__bubble'\)\?\.classList\.remove\('is-visible'\)/);
  assert.match(pet, /mount\.querySelector\('\.pet-widget'\)\?\.setAttribute\('data-reaction', ''\)/);

  // …and render() drops both pending timers, since their targets are gone.
  const render = /function render\(\) \{[\s\S]*?const loadToken/.exec(pet)?.[0] ?? '';
  assert.match(render, /clearTimeout\(statusTimer\)/);
  assert.match(render, /clearTimeout\(reactionTimer\)/);
});

test('the corner companion waits for the page to load and go idle before fetching its art', async () => {
  const { waitForFirstScreen } = await import('../js/pet.js');
  const events = [];
  const listeners = {};
  const win = {
    document: { readyState: 'loading' },
    addEventListener: (type, callback) => { listeners[type] = callback; },
    requestIdleCallback: (callback, options) => { events.push(`idle(${options.timeout})`); queueMicrotask(callback); },
  };
  let settled = false;
  const waiting = waitForFirstScreen(win).then(() => { settled = true; });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(settled, false, 'nothing before the load event');
  listeners.load();
  await waiting;
  assert.deepEqual(events, ['idle(1500)']);

  // Already loaded, no idle callback (Safari): a short timer instead.
  const timers = [];
  await waitForFirstScreen({ document: { readyState: 'complete' }, setTimeout: (callback, ms) => { timers.push(ms); callback(); } });
  assert.deepEqual(timers, [200]);
  // No window at all (tests, workers): resolves at once.
  await waitForFirstScreen(null);
});
