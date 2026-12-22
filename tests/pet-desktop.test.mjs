import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PET_ACTIVITY_WEIGHTS,
  PET_COMPANION_STATES,
  PET_LONG_EFFECT_COOLDOWN,
  PET_STATE_TRANSITIONS,
  PET_TRAVEL,
  chooseNextPetState,
  choosePetReactionState,
  choosePetWaypoint,
  clampPetPosition,
  getContextualPetAdvice,
  getPetAdvicePool,
  getPetBounds,
  getPetEnergy,
  getPetStatePath,
} from '../js/pet-companion-state.js';

const VIEWPORT = Object.freeze({ width: 1024, height: 768 });
const PET = Object.freeze({ width: 74, height: 110 });
const AREA = Object.freeze({ bottomInset: 74, topInset: 56 });

test('desktop companion exposes the full calm-to-asleep state flow', () => {
  assert.deepEqual(PET_COMPANION_STATES, [
    'wake', 'idle', 'look', 'walk', 'play', 'cheer', 'signature', 'recall', 'drowsy', 'settle', 'sleep', 'doze',
  ]);
  assert.deepEqual(PET_STATE_TRANSITIONS.drowsy, ['idle', 'settle']);
  assert.deepEqual(PET_STATE_TRANSITIONS.settle, ['sleep']);
  // Waking up is a route, not a jump: the pet gets up before it does anything.
  assert.deepEqual(getPetStatePath('doze', 'cheer'), ['doze', 'wake', 'idle', 'cheer']);
  assert.deepEqual(getPetStatePath('sleep', 'look'), ['sleep', 'wake', 'idle', 'look']);
  assert.deepEqual(getPetStatePath('idle', 'recall'), ['idle', 'recall']);
});

test('energy runs down with time left alone and resets to lively on contact', () => {
  assert.equal(getPetEnergy(0), 'lively');
  assert.equal(getPetEnergy(30_000), 'lively');
  assert.equal(getPetEnergy(60_000), 'calm');
  assert.equal(getPetEnergy(150_000), 'drowsy');
  assert.equal(getPetEnergy(240_000), 'asleep');
  assert.equal(getPetEnergy(600_000), 'deep');
});

test('a pet left alone winds down into sleep instead of drawing it at random', () => {
  // Nothing energetic is even on the menu once the pet is sleepy.
  assert.deepEqual(Object.keys(PET_ACTIVITY_WEIGHTS.drowsy), ['drowsy', 'idle', 'look']);
  assert.ok(!('walk' in PET_ACTIVITY_WEIGHTS.drowsy));

  const asleep = { idleMs: 240_000, random: () => 0.5 };
  assert.equal(chooseNextPetState('idle', asleep), 'drowsy');
  assert.equal(chooseNextPetState('drowsy', asleep), 'settle');
  assert.equal(chooseNextPetState('settle', asleep), 'sleep');
  assert.equal(chooseNextPetState('sleep', asleep), 'sleep');

  // Even when the pet is long past bedtime it still lies down before it sleeps
  // and sleeps before it dozes — no rung of the ladder gets skipped.
  const deep = { idleMs: 600_000, random: () => 0.5 };
  assert.equal(chooseNextPetState('idle', deep), 'drowsy');
  assert.equal(chooseNextPetState('drowsy', deep), 'settle');
  assert.equal(chooseNextPetState('settle', deep), 'sleep');
  assert.equal(chooseNextPetState('sleep', deep), 'doze');
  assert.equal(chooseNextPetState('doze', deep), 'doze');

  // A fresh interaction resets the clock, so the sleeper gets up.
  assert.equal(chooseNextPetState('doze', { idleMs: 0, random: () => 0.5 }), 'wake');
});

test('a lively pet picks activities by weight and never repeats one back to back', () => {
  assert.equal(chooseNextPetState('idle', { idleMs: 0, random: () => 0 }), 'idle');
  assert.equal(chooseNextPetState('idle', { idleMs: 0, random: () => 0.99 }), 'play');
  assert.equal(chooseNextPetState('walk', { idleMs: 0, random: () => 0.6 }), 'idle');
  assert.equal(chooseNextPetState('look', { idleMs: 0, random: () => 0.4 }), 'idle');
});

test('long showcase effects never enter ambient rotation and have a five-minute event cooldown', () => {
  for (const weights of Object.values(PET_ACTIVITY_WEIGHTS)) {
    assert.equal('recall' in weights, false);
    assert.equal('signature' in weights, false);
  }
  const now = 1_000_000;
  assert.equal(PET_LONG_EFFECT_COOLDOWN, 300_000);
  assert.equal(choosePetReactionState('tier-up', { now, lastLongEffectAt: -Infinity }), 'recall');
  assert.equal(choosePetReactionState('tier-up', { now, lastLongEffectAt: now - 299_999 }), 'signature');
  assert.equal(choosePetReactionState('tier-up', { now, lastLongEffectAt: now - 300_000 }), 'recall');
  assert.equal(choosePetReactionState('complete', { now, lastLongEffectAt: now }), 'signature');
});

test('advice draws on a wide pool led by the learner current weakness', () => {
  const reason = '2 lỗi ngữ pháp đang đến hạn.';
  const pool = getPetAdvicePool({ quest: { reason } });

  // The quest still leads, but it is one line among many rather than the only
  // thing the companion is able to say.
  assert.equal(pool[0], reason);
  assert.ok(pool.length >= 20, `pool is only ${pool.length} lines`);
  assert.equal(new Set(pool).size, pool.length, 'no duplicate lines');
  assert.equal(getContextualPetAdvice({ quest: { reason } }, 0), reason);
  assert.match(getContextualPetAdvice({}, 0), /\S/);
});

test('two bubbles in a row never repeat the same line', () => {
  const reason = '2 lỗi ngữ pháp đang đến hạn.';
  // 0 always lands on the first entry, so without the guard this repeats.
  assert.equal(getContextualPetAdvice({ quest: { reason } }, 0, reason) === reason, false);

  // With nothing else to choose from, saying it again beats saying nothing.
  const single = getContextualPetAdvice({}, 0);
  assert.equal(typeof getContextualPetAdvice({}, 0, single), 'string');
});

test('the travel area covers the screen and keeps the whole pet visible', () => {
  const bounds = getPetBounds(VIEWPORT, PET, AREA);
  assert.deepEqual(bounds, { minX: 8, minY: 64, maxX: 942, maxY: 584 });
  // Free roaming needs real vertical room, not just a strip along the bottom.
  assert.ok(bounds.maxY - bounds.minY > VIEWPORT.height * 0.5);
});

test('the travel area starts right of a left nav rail', () => {
  const bounds = getPetBounds(VIEWPORT, PET, { ...AREA, leftInset: 196 });
  assert.equal(bounds.minX, 204);
  assert.deepEqual(clampPetPosition({ x: 14, y: 300 }, VIEWPORT, PET, { ...AREA, leftInset: 196 }), { x: 204, y: 300 });
});

test('a docked pet has one spot, tucked past the edge', () => {
  const bounds = getPetBounds({ width: 390, height: 844 }, PET, { ...AREA, dockX: -22 });
  assert.equal(bounds.minX, -22);
  assert.equal(bounds.maxX, -22);
  assert.equal(clampPetPosition({ x: 200, y: 600 }, { width: 390, height: 844 }, PET, { ...AREA, dockX: -22 }).x, -22);
});

test('drag position stays on screen and leaves room for an open coach panel', () => {
  assert.deepEqual(clampPetPosition({ x: 900, y: -200 }, VIEWPORT, PET, {
    ...AREA, rightPanelWidth: 300,
  }), { x: 642, y: 64 });
  assert.deepEqual(clampPetPosition({ x: -200, y: 900 }, { width: 375, height: 812 }, PET, AREA),
    { x: 8, y: 628 });
});

test('a stroll moves in two dimensions without flipping the pet mid-step', () => {
  const bounds = getPetBounds(VIEWPORT, PET, AREA);
  const start = { x: 480, y: 320 };
  const vertical = [];
  let turns = 0;
  let facing = 'right';

  for (let step = 0; step < 200; step += 1) {
    const seeds = [step / 200, ((step * 37) % 200) / 200];
    let index = 0;
    const waypoint = choosePetWaypoint(start, bounds, {
      facing,
      random: () => seeds[index++ % seeds.length],
    });
    assert.ok(waypoint.x >= bounds.minX && waypoint.x <= bounds.maxX);
    assert.ok(waypoint.y >= bounds.minY && waypoint.y <= bounds.maxY);
    assert.ok(waypoint.duration >= PET_TRAVEL.minDuration && waypoint.duration <= PET_TRAVEL.maxDuration);

    // A step that is barely sideways must not spin the pet around.
    const deltaX = waypoint.x - start.x;
    if (Math.abs(deltaX) < PET_TRAVEL.facingDeadzone) assert.equal(waypoint.facing, facing);
    else assert.equal(waypoint.facing, deltaX < 0 ? 'left' : 'right');

    if (waypoint.facing !== facing) turns += 1;
    facing = waypoint.facing;
    vertical.push(Math.abs(waypoint.y - start.y));
  }

  assert.ok(Math.max(...vertical) > 40, 'the pet must be able to walk up and down the screen');
  assert.ok(turns < 100, 'facing must follow travel, not flip on every step');
});

test('a stroll from a corner still finds somewhere to go', () => {
  const bounds = getPetBounds(VIEWPORT, PET, AREA);
  const waypoint = choosePetWaypoint({ x: bounds.minX, y: bounds.maxY }, bounds, { random: () => 0.5 });
  assert.ok(waypoint.distance > 0);
  assert.ok(waypoint.x >= bounds.minX && waypoint.y <= bounds.maxY);
});

test('a stroll goes round a blocked spot, and stays put when every spot is blocked', () => {
  const bounds = getPetBounds(VIEWPORT, PET, AREA);
  const start = { x: 400, y: 400 };
  const random = () => 0.5;
  const first = choosePetWaypoint(start, bounds, { random });
  const isBlocked = (spot) => spot.x === first.x && spot.y === first.y;
  const second = choosePetWaypoint(start, bounds, { random, isBlocked });
  assert.ok(!isBlocked(second) && second.distance > 0);
  const { x, y, distance } = choosePetWaypoint(start, bounds, { random, isBlocked: () => true });
  assert.deepEqual({ x, y, distance }, { ...start, distance: 0 });
});
