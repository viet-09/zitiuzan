import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  SHADOWING_SESSION_KEY, SESSION_SIZE, RATINGS, planSession, normalizeShadowing,
  createShadowingStore, sessionSummary,
} from '../js/shadowing-session.js';
import { USER_SCOPED_STORAGE_KEYS } from '../js/account-storage.js';

const lines = Array.from({ length: 9 }, (_, i) => ({ id: `l${i}`, text: `文${i}` }));
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };

test('v73: a session is five consecutive lines from the first not yet kept up with', () => {
  assert.equal(SESSION_SIZE, 5);
  assert.deepEqual(planSession(lines, {}).map((l) => l.id), ['l0', 'l1', 'l2', 'l3', 'l4']);
  assert.deepEqual(planSession(lines, { l0: ['ok', 1], l1: ['ok', 1], l2: ['hard', 1] }).map((l) => l.id), ['l2', 'l3', 'l4', 'l5', 'l6']);
  assert.deepEqual(planSession(lines.slice(0, 2), {}).map((l) => l.id), ['l0', 'l1']);
  const allOk = Object.fromEntries(lines.map((l) => [l.id, ['ok', 1]]));
  assert.deepEqual(planSession(lines, allOk).map((l) => l.id), ['l0', 'l1', 'l2', 'l3', 'l4']);
  assert.deepEqual(planSession([], {}), []);
  assert.deepEqual(RATINGS.map(([id]) => id), ['hard', 'near', 'ok']);
});

test('v73: ratings, an unfinished session and finished counts survive a reload; junk does not', () => {
  const storage = memory();
  const store = createShadowingStore(storage);
  store.saveProgress('cd1/02.mp3', ['l0', 'l1', 'l2'], 1);
  store.rate('cd1/02.mp3', 'l0', 'hard', 1000);
  store.rate('cd1/02.mp3', 'l1', 'ok', 2000);
  const again = createShadowingStore(storage).track('cd1/02.mp3');
  assert.deepEqual(again.current, { ids: ['l0', 'l1', 'l2'], index: 1 });
  assert.deepEqual(again.ratings, { l0: ['hard', 1000], l1: ['ok', 2000] });
  store.finish('cd1/02.mp3');
  const done = createShadowingStore(storage).track('cd1/02.mp3');
  assert.equal(done.current, null);
  assert.equal(done.sessions, 1);
  assert.deepEqual(sessionSummary(['l0', 'l1', 'l2'], done.ratings), { hard: 1, near: 0, ok: 1, unrated: 1 });
  store.clearTrack('cd1/02.mp3');
  assert.deepEqual(createShadowingStore(storage).track('cd1/02.mp3').ratings, {});
  assert.deepEqual(normalizeShadowing('junk'), { v: 1, tracks: {} });
  assert.deepEqual(normalizeShadowing({ tracks: { t: { ratings: { a: ['bogus', 1], b: ['ok', 'x'] }, current: { ids: 'x', index: 9 }, sessions: -2 } } }).tracks.t,
    { ratings: { b: ['ok', 0] }, current: null, sessions: 0, at: 0 });
  // A blocked storage never blocks the session.
  const blocked = createShadowingStore({ getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } });
  blocked.rate('t', 'l0', 'near', 5);
  assert.deepEqual(blocked.track('t').ratings, { l0: ['near', 5] });
});

test('v73: track history is capped and the key is account-scoped', () => {
  const store = createShadowingStore(memory());
  for (let i = 0; i < 130; i += 1) store.rate(`t${i}`, 'l0', 'ok', i + 1);
  assert.equal(Object.keys(store.read().tracks).length, 120);
  assert.ok(store.read().tracks.t129);
  assert.ok(USER_SCOPED_STORAGE_KEYS.includes(SHADOWING_SESSION_KEY));
});

test('v73: the session module stays out of the core shell and never uploads, scores or calls AI', () => {
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const core = sw.slice(sw.indexOf('CORE_SHELL'), sw.indexOf('OPTIONAL_SHELL'));
  assert.ok(!core.includes('shadowing-session'));
  assert.ok(sw.slice(sw.indexOf('OPTIONAL_SHELL')).includes("'./js/shadowing-session.js'"));
  const source = fs.readFileSync(new URL('../js/shadowing-session.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /fetch\(|XMLHttpRequest|SpeechRecognition|gemini|recordReview|supabase/i);
  assert.match(source, /chỉ trên máy này/);
});
