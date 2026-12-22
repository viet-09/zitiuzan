import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  toSessionSnapshot,
  readExamSession,
  writeExamSession,
  clearExamSession,
  isSessionResumable,
  answersFromSnapshot,
  setExamSessionOwner,
  EXAM_SESSION_STORAGE_KEY,
} from '../js/exam-session.js';
import { createFakeStorage } from './helpers/fake-storage.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('toSessionSnapshot extracts only serializable state and requires answers', () => {
  setExamSessionOwner('user-a');
  assert.equal(toSessionSnapshot(null), null);
  assert.equal(toSessionSnapshot({ level: 'N2', sitting: '2023-12', answers: new Map() }), null);
  // A snapshot with no owner can be resumed by the next account to sign in,
  // so it is not written at all.
  setExamSessionOwner('');
  assert.equal(
    toSessionSnapshot({ level: 'N2', sitting: '2023-12', answers: new Map([['q1', 1]]) }),
    null,
    'an ownerless snapshot must not be created',
  );
  setExamSessionOwner('user-a');

  const snapshot = toSessionSnapshot({
    level: 'N2',
    sitting: '2023-12',
    phaseIndex: 1,
    phaseDeadline: 1700000000000,
    activeSectionId: 'listening',
    answers: new Map([['vocab:1:1', 2], ['vocab:1:2', 0]]),
    audioPartIndex: 0,
  });

  assert.equal(snapshot.level, 'N2');
  assert.equal(snapshot.sitting, '2023-12');
  assert.equal(snapshot.phaseIndex, 1);
  assert.equal(snapshot.phaseDeadline, 1700000000000);
  assert.equal(snapshot.activeSectionId, 'listening');
  assert.deepEqual(snapshot.answers, [['vocab:1:1', 2], ['vocab:1:2', 0]]);
  setExamSessionOwner('');
});

test('session round-trips through storage and can be cleared', () => {
  setExamSessionOwner('user-a');
  const storage = createFakeStorage();
  const snapshot = {
    userId: 'user-a',
    level: 'N2',
    sitting: '2023-12',
    phaseIndex: 0,
    phaseDeadline: Date.now() + 60_000,
    activeSectionId: 'vocab_grammar',
    answers: [['q1', 1]],
    audioPartIndex: 0,
  };

  assert.equal(readExamSession('user-b', storage), null);
  assert.equal(writeExamSession(snapshot, storage), true);

  const readBack = readExamSession('user-a', storage);
  assert.equal(readBack.level, 'N2');
  assert.equal(readBack.sitting, '2023-12');
  assert.deepEqual(readBack.answers, [['q1', 1]]);

  clearExamSession(storage);
  assert.equal(readExamSession('user-a', storage), null);
  setExamSessionOwner('');
});

test('isSessionResumable rejects expired deadlines so time cannot be cheated', () => {
  const now = 1700000000000;
  assert.equal(isSessionResumable(null, now), false);
  assert.equal(isSessionResumable({ phaseDeadline: now - 1 }, now), false);
  assert.equal(isSessionResumable({ phaseDeadline: now }, now), false);
  assert.equal(isSessionResumable({ phaseDeadline: now + 5000 }, now), true);
});

test('answersFromSnapshot reconstructs a valid Map and filters garbage entries', () => {
  const snapshot = {
    answers: [
      ['v:1:1', 2],
      ['v:1:2', 0],
      ['bad', -1],
      ['also-bad', 'three'],
      [null, 1],
      'not-an-entry',
    ],
  };

  const map = answersFromSnapshot(snapshot);
  assert.equal(map.size, 2);
  assert.equal(map.get('v:1:1'), 2);
  assert.equal(map.get('v:1:2'), 0);
  assert.equal(map.has('bad'), false);
});

test('a snapshot issued for another account is not offered to the next learner', () => {
  // sessionStorage survives a sign-out/sign-in in the same tab, so without the
  // owner check User B's first render of #/exam would resume User A's sitting.
  const storage = createFakeStorage();
  writeExamSession({
    userId: 'user-a',
    level: 'N2',
    sitting: '2023-12',
    phaseDeadline: Date.now() + 60_000,
    answers: [['q1', 1]],
  }, storage);

  assert.equal(readExamSession('user-b', storage), null);
  assert.ok(readExamSession('user-a', storage), 'the owner still resumes their own sitting');
  assert.equal(readExamSession('', storage), null, 'a signed-out tab resumes nothing');
});

test('setExamSessionOwner scopes both directions', () => {
  const storage = createFakeStorage();
  setExamSessionOwner('user-a');
  const snap = toSessionSnapshot({ level: 'N2', sitting: '2023-12', answers: new Map([['q1', 0]]) });
  writeExamSession(snap, storage);
  assert.equal(snap.userId, 'user-a');

  // A sign-out flips the owner; the same snapshot is now foreign.
  setExamSessionOwner('');
  assert.equal(readExamSession('', storage), null);
  setExamSessionOwner('user-a');
  assert.ok(readExamSession(undefined, storage));
  setExamSessionOwner('');
});

test('exam.js does not reset the listening high-water mark on loadstart', () => {
  // Every paint() rebuilds the <audio> element, which emits a 'loadstart'
  // event. Resetting state.audioMaxTime on loadstart disarmed the rewind
  // guard on the very first question answered.
  const examSource = read('js/exam.js');
  const start = examSource.indexOf('function installSeekGuard');
  const guard = examSource.slice(start, examSource.indexOf('\n}', start) + 2);
  const codeOnly = guard.replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(
    codeOnly,
    /loadstart/,
    'installSeekGuard must not reset audioMaxTime on loadstart'
  );
});

test('renderExam wires pagehide listeners before the resume early-return', () => {
  const examSource = read('js/exam.js');
  const fn = examSource.slice(examSource.indexOf('export function renderExam'));
  const pagehideWiring = fn.indexOf("addEventListener('pagehide'");
  const resumeBranch = fn.indexOf('isSessionResumable');
  assert.ok(pagehideWiring > 0, 'pagehide listener must be wired in renderExam');
  assert.ok(
    pagehideWiring < resumeBranch,
    'pagehide listener must be wired BEFORE the isSessionResumable check so resumed exams are persisted'
  );
});

test('restoreFromSession reload-populates the exam list on failure', () => {
  const examSource = read('js/exam.js');
  const start = examSource.indexOf('async function restoreFromSession');
  const restoreFn = examSource.slice(start, examSource.indexOf('\n}', start) + 2);
  assert.match(
    restoreFn,
    /loadExamList\(token, state\.listError\)/,
    'restoreFromSession catch must call loadExamList so the picker is not left empty'
  );
  assert.match(
    restoreFn,
    /if \(token !== mountToken\) return;/,
    'restoreFromSession catch must ignore a stale mount'
  );
});

test('a sitting taken up in another tab pauses this one (newest tab wins)', async (t) => {
  const { EXAM_TAB_CHANNEL, watchExamTabs } = await import('../js/exam-session.js');
  const seen = { a: 0, b: 0 };
  const a = watchExamTabs({ tabId: 'tab-a', onElsewhere: () => { seen.a += 1; } });
  const b = watchExamTabs({ tabId: 'tab-b', onElsewhere: () => { seen.b += 1; } });
  // An open channel keeps Node alive: left open by a failed check, it hung the whole run.
  t.after(() => { a.close(); b.close(); });
  /** Claims, and waits until every tab has the message, however busy the machine is. */
  const claim = async (tab, learner) => {
    const probe = new BroadcastChannel(EXAM_TAB_CHANNEL);
    const delivered = new Promise((resolve) => { probe.onmessage = resolve; });
    tab.claim(learner);
    await delivered;
    probe.onmessage = null;
    probe.close();
    await new Promise(setImmediate);
  };
  await claim(a, 'learner-1');
  assert.deepEqual(seen, { a: 0, b: 0 }, 'a tab alone is not warned');
  await claim(b, 'learner-1');
  assert.deepEqual(seen, { a: 1, b: 0 }, 'the older tab is told');
  // Another account's sitting is not this one's business.
  await claim(b, 'learner-2');
  assert.deepEqual(seen, { a: 1, b: 0 });
  // A tab that let go of its sitting is not told again.
  a.release();
  await claim(b, 'learner-1');
  assert.deepEqual(seen, { a: 1, b: 0 });
});

// ── v57: practice mode and time per section ─────────────────────────────────

test('a practice sitting keeps its own clock, its checks and the time per section', async () => {
  const { practiceFromSnapshot } = await import('../js/exam-session.js');
  setExamSessionOwner('user-a');
  const snapshot = toSessionSnapshot({
    level: 'N2', sitting: '2023-12', mode: 'practice', phaseIndex: 1, phaseDeadline: 0,
    phaseRemaining: [1_200_000.6, -5],
    answers: new Map([['reading:問題10:55', 1]]),
    checks: new Map([['reading:問題10:55', { c: false, i: 0 }], ['bad', { c: true }]]),
    sectionMs: { vocab_grammar: 61_000, reading: -3, bogus: 9 },
  });
  assert.equal(snapshot.mode, 'practice');
  assert.deepEqual(snapshot.phaseRemaining, [1_200_001, 0]);
  assert.deepEqual(snapshot.checks, [['reading:問題10:55', { c: false, i: 0 }]], 'a malformed check is dropped');
  assert.deepEqual(snapshot.sectionMs, { vocab_grammar: 61_000 });
  // No deadline, yet resumable: the practice clock stops while the learner is away.
  assert.equal(isSessionResumable(snapshot), true);
  assert.equal(isSessionResumable({ ...snapshot, submitPending: true }), false);
  const restored = practiceFromSnapshot(JSON.parse(JSON.stringify(snapshot)));
  assert.equal(restored.mode, 'practice');
  assert.deepEqual([...restored.checks], [['reading:問題10:55', { c: false, i: 0 }]]);
  assert.deepEqual(practiceFromSnapshot({}).mode, 'real');
  // A real sitting stores none of the practice fields, and still needs its deadline.
  const real = toSessionSnapshot({ level: 'N2', sitting: '2023-12', phaseDeadline: Date.now() - 1, answers: new Map([['q', 1]]), checks: new Map([['q', { c: true, i: 1 }]]) });
  assert.equal('mode' in real || 'checks' in real || 'phaseRemaining' in real, false);
  assert.equal(isSessionResumable(real), false);
});

// ── v58: listening plays once, also across a reload ─────────────────────────

test('v58: a real sitting keeps how far the listening has played, so a reload cannot replay it', async () => {
  const { practiceFromSnapshot } = await import('../js/exam-session.js');
  setExamSessionOwner('user-a');
  const base = { level: 'N2', sitting: '2023-12', phaseIndex: 1, phaseDeadline: Date.now() + 60_000, answers: new Map([['listening:問題1:1', 0]]), audioPartIndex: 1 };
  const snapshot = toSessionSnapshot({ ...base, audioTime: 312.4567 });
  assert.equal(snapshot.audioTime, 312.4);
  assert.equal(practiceFromSnapshot(JSON.parse(JSON.stringify(snapshot))).audioTime, 312.4);
  // Nothing to keep before the recording starts; nonsense is dropped.
  assert.equal('audioTime' in toSessionSnapshot({ ...base, audioTime: 0 }), false);
  assert.equal(practiceFromSnapshot({ audioTime: -4 }).audioTime, 0);
  assert.equal(practiceFromSnapshot({ audioTime: 'x' }).audioTime, 0);
  assert.equal(practiceFromSnapshot({ audioTime: 1e9 }).audioTime, 6 * 3600);
  // Practice replays freely: no high-water mark is stored.
  assert.equal('audioTime' in toSessionSnapshot({ ...base, mode: 'practice', audioTime: 50 }), false);
});

test('v60: a real sitting keeps its server-issued id across a reload; practice and forged ids keep none', async () => {
  const { toSessionSnapshot, practiceFromSnapshot, cleanSittingId } = await import('../js/exam-session.js');
  const id = '6f1c2d3e-4b5a-4c6d-8e7f-90a1b2c3d4e5';
  const base = { userId: 'u1', level: 'N2', sitting: '2019-12', answers: [['reading:問題10:55', 1]] };
  const real = toSessionSnapshot({ ...base, mode: 'real', sittingId: id.toUpperCase() });
  assert.equal(real.sittingId, id);
  assert.equal(practiceFromSnapshot(real).sittingId, id);
  assert.equal(toSessionSnapshot({ ...base, mode: 'practice', sittingId: id }).sittingId, undefined);
  assert.equal(practiceFromSnapshot({ ...real, mode: 'practice' }).sittingId, '');
  assert.equal(toSessionSnapshot({ ...base, mode: 'real', sittingId: 'x\'; drop' }).sittingId, undefined);
  assert.equal(practiceFromSnapshot({ ...real, sittingId: '<b>' }).sittingId, '');
  assert.equal(cleanSittingId(42), '');
});

test('v61 patch: practice check explanation survives resume, capped and practice-only', async () => {
  const { practiceFromSnapshot } = await import('../js/exam-session.js');
  setExamSessionOwner('user-a');
  const snapshot = toSessionSnapshot({
    level: 'N2', sitting: '2024-07', mode: 'practice', phaseRemaining: [1000, 1000],
    answers: new Map([['reading:問題10:6', 0]]),
    checks: new Map([['reading:問題10:6', { c: false, i: 1, e: 'Vì đáp án đúng.', n: 'Ghi chú' }]]),
  });
  assert.deepEqual(snapshot.checks, [['reading:問題10:6', { c: false, i: 1, e: 'Vì đáp án đúng.', n: 'Ghi chú' }]]);
  assert.equal(practiceFromSnapshot(snapshot).checks.get('reading:問題10:6').e, 'Vì đáp án đúng.');
  const real = toSessionSnapshot({ level: 'N2', sitting: '2024-07', answers: new Map([['q', 0]]), checks: new Map([['q', { c: false, i: 1, e: 'leak' }]]) });
  assert.equal('checks' in real, false);
  setExamSessionOwner('');
});
