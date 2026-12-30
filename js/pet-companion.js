// Pixel desktop-companion runtime. The DOM remains transparent outside the
// character controls, so the pet can wander without blocking study UI.

import {
  PET_COMPANION_STATES,
  PET_RESTING_STATES,
  choosePetWaypoint,
  chooseNextPetState,
  choosePetReactionState,
  clampPetPosition,
  getContextualPetAdvice,
  getPetBounds,
  getPetStatePath,
} from './pet-companion-state.js?v=101';
import { getClipDuration, isPetClipLooping, mountPetMotion } from './pet-motion.js?v=101';

const POSITION_STORAGE_KEY = 'n2_pet_position_v1';
const BOTTOM_INSET = 74;
const PANEL_WIDTH = 300;
const TOP_INSET = 56;
const EDGE_GAP = 8;
// Below the desktop rail breakpoint (css: min-width 1100px) the bottom tab bar is
// shown and pages have no spare margin, so the fox keeps to the strip above it.
const TAB_BAR_LAYOUT = '(max-width: 1099px)';
// Keep the resting sprite inside the page gutter, clear of options and labels: its snout
// reaches 7px further than this, and the text starts at 14px.
const PEEK_WIDTH = 7;

// How long a looping action runs before the scheduler picks the next one.
// One-shot clips (look, play, cheer, settle, wake) end themselves.
const LOOP_DURATION = Object.freeze({
  idle: 5200,
  drowsy: 7400,
  sleep: 9000,
  doze: 12_000,
});

// What a learner presses. A stroll never ends on one: the pet takes the tap, and asleep it stays.
const CONTROLS = 'a[href], button, input, select, textarea, summary, label, [role="button"]';

// Poses passed through on the way to a state are held only briefly.
const LINK_DURATION = 260;

function storedPosition(storage) {
  try {
    const value = JSON.parse(storage?.getItem(POSITION_STORAGE_KEY) || 'null');
    if (Number.isFinite(value?.x) && Number.isFinite(value?.y)) return value;
  } catch { /* use the calm default position */ }
  return null;
}

function savePosition(storage, position) {
  try { storage?.setItem(POSITION_STORAGE_KEY, JSON.stringify(position)); } catch { /* best effort */ }
}

/** Mount autonomous states, contextual advice, roaming and pointer dragging. */
export function mountPetCompanion(host, options = {}) {
  if (!(host instanceof HTMLElement)) return null;
  const owner = options.mount instanceof HTMLElement ? options.mount : host.closest('.streak-pet-mount');
  if (!owner) return null;

  const random = typeof options.random === 'function' ? options.random : Math.random;
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = motionQuery.matches;
  let lastLongEffectAt = -Infinity;
  const skinId = host.dataset.petSkin || 'classic';
  const coach = options.coach || {};
  let state = 'idle';
  let stateTimer = 0;
  let queuedPath = [];
  let pendingAnnounce = false;
  let pendingRestart = false;
  let destroyed = false;
  let suppressClickUntil = 0;
  let panelOpen = false;
  let drag = null;
  let facing = 'right';
  let lastInteraction = now();
  let lastAdvice = '';

  function petSize() {
    const rect = owner.getBoundingClientRect();
    return { width: rect.width || 56, height: rect.height || 83 };
  }

  function travelOptions() {
    const isPhone = window.matchMedia?.(TAB_BAR_LAYOUT).matches;
    const nav = document.querySelector('.bottom-nav')?.getBoundingClientRect();
    const tabBar = isPhone ? nav?.height : 0;
    const bottomInset = isPhone ? Math.max(BOTTOM_INSET, (tabBar || 0) + EDGE_GAP / 2) : BOTTOM_INSET;
    return {
      bottomInset,
      topInset: isPhone ? Math.max(TOP_INSET, window.innerHeight - petSize().height - bottomInset - EDGE_GAP) : TOP_INSET,
      rightPanelWidth: panelOpen ? PANEL_WIDTH : 0,
      // Wide screens turn the nav into a left rail drawn over the fox: walk right of it.
      leftInset: isPhone ? 0 : nav?.right || 0,
      // A small screen has no free margin: the fox peeks from the edge instead of
      // strolling over the page, and comes out when its panel opens.
      dockX: isPhone && !panelOpen ? PEEK_WIDTH - Math.ceil(petSize().width) : undefined,
    };
  }

  function viewport() {
    return { width: window.innerWidth, height: window.innerHeight };
  }

  function bounds() {
    return getPetBounds(viewport(), petSize(), travelOptions());
  }

  function boundedPosition(next) {
    return clampPetPosition(next, viewport(), petSize(), travelOptions());
  }

  function defaultPosition() {
    const area = bounds();
    return { x: area.minX + 6, y: area.maxY };
  }

  let position = boundedPosition(storedPosition(window.localStorage) || defaultPosition());

  function setFacing(next) {
    facing = next === 'left' ? 'left' : 'right';
    host.dataset.facing = facing;
  }

  function applyPosition(duration = 0) {
    const travel = travelOptions();
    position = clampPetPosition(position, viewport(), petSize(), travel);
    if (travel.dockX !== undefined) setFacing('right'); // face the page, not the screen edge
    owner.style.setProperty('--pet-travel-duration', `${Math.max(0, duration)}ms`);
    owner.style.transform = `translate3d(${position.x}px, ${position.y}px, 0)`;
  }

  function clearStateTimer() {
    if (!stateTimer) return;
    window.clearTimeout(stateTimer);
    stateTimer = 0;
  }

  function scheduleNext(delay) {
    clearStateTimer();
    if (destroyed || reducedMotion || drag) return;
    stateTimer = window.setTimeout(() => advance(), Math.max(0, delay));
  }

  function idleMs() {
    return Math.max(0, now() - lastInteraction);
  }

  function coversControl({ x, y }) {
    const { width, height } = petSize();
    return [...document.querySelectorAll(CONTROLS)].some((el) => {
      const box = el.getBoundingClientRect();
      return box.width > 0 && !owner.contains(el)
        && box.left < x + width && box.right > x && box.top < y + height && box.bottom > y;
    });
  }

  function roam() {
    const waypoint = choosePetWaypoint(position, bounds(), { random, facing, isBlocked: coversControl });
    setFacing(waypoint.facing);
    position = { x: waypoint.x, y: waypoint.y };
    applyPosition(waypoint.duration);
    return waypoint.duration;
  }

  /** Play one action now. `walk` also books the stroll it animates through. */
  function enterState(next, { announce = false, restart = false } = {}) {
    const previous = state;
    state = PET_COMPANION_STATES.includes(next) ? next : 'idle';
    host.dataset.petState = state;
    host.dataset.resting = PET_RESTING_STATES.includes(state) ? 'true' : 'false';
    // Two scheduler turns on the same action keep one flowing loop; only a real
    // interaction replays a clip the pet is already in.
    spriteMotion?.play(state, { restart: restart || state !== previous });
    if (announce) {
      lastAdvice = getContextualPetAdvice(coach, random(), lastAdvice);
      options.onAdvice?.(lastAdvice);
    }

    if (reducedMotion) {
      applyPosition(0);
      return;
    }
    if (state === 'walk') {
      scheduleNext(roam() + 140);
      return;
    }
    applyPosition(0);
    // A one-shot clip normally reports its own ending; the timer is the safety
    // net for when frames are throttled, so the pet can never freeze mid-action.
    scheduleNext(LOOP_DURATION[state] || getClipDuration(state, skinId) + 400);
  }

  /** Step the behaviour forward: finish a queued pose chain, else pick anew. */
  function advance(preferred) {
    if (destroyed || reducedMotion || drag) return;
    if (queuedPath.length) {
      const step = queuedPath.shift();
      const isFinalStep = queuedPath.length === 0;
      const restart = pendingRestart;
      pendingRestart = false;
      enterState(step, { announce: isFinalStep && pendingAnnounce, restart });
      if (isFinalStep) pendingAnnounce = false;
      else if (isPetClipLooping(step, skinId)) scheduleNext(LINK_DURATION);
      return;
    }
    const next = preferred && PET_COMPANION_STATES.includes(preferred)
      ? preferred
      : chooseNextPetState(state, { idleMs: idleMs(), random });
    enterState(next, { announce: next === 'play' || next === 'cheer' });
  }

  /** Reach a state through the shortest valid pose chain — never by cutting. */
  function transitionTo(target, { announce = false } = {}) {
    clearStateTimer();
    const path = getPetStatePath(state, target).slice(1);
    queuedPath = path.length ? path : [target];
    pendingAnnounce = announce;
    pendingRestart = true;
    advance();
  }

  const spriteMotion = mountPetMotion(host, {
    initialState: state,
    skinId,
    onClipEnd: (finished, next) => {
      // A one-shot clip stopped animating; hand back to the scheduler instead
      // of letting the pet freeze on its last pose.
      if (destroyed || drag || finished !== state) return;
      advance(next);
    },
  });

  function noteInteraction() {
    lastInteraction = now();
  }

  function finishDrag(event) {
    if (!drag || (event.pointerId != null && event.pointerId !== drag.pointerId)) return;
    const moved = drag.moved;
    drag = null;
    owner.classList.remove('is-dragging');
    if (moved) {
      suppressClickUntil = Date.now() + 420;
      savePosition(window.localStorage, position);
    }
    noteInteraction();
    transitionTo('look');
  }

  function onPointerDown(event) {
    if (event.button !== 0 || !event.target.closest('[data-pet-direct-interaction]')) return;
    clearStateTimer();
    queuedPath = [];
    pendingRestart = false;
    noteInteraction();
    drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origin: { ...position },
      moved: false,
    };
    owner.classList.add('is-dragging');
    owner.style.setProperty('--pet-travel-duration', '0ms');
  }

  function onPointerMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    if (Math.hypot(deltaX, deltaY) > 6) drag.moved = true;
    if (!drag.moved) return;
    event.preventDefault();
    position = boundedPosition({ x: drag.origin.x + deltaX, y: drag.origin.y + deltaY });
    applyPosition(0);
  }

  function onMotionPreference(event) {
    reducedMotion = event.matches;
    host.dataset.motion = reducedMotion ? 'reduced' : 'active';
    clearStateTimer();
    queuedPath = [];
    enterState('idle');
    if (!reducedMotion) scheduleNext(LOOP_DURATION.idle);
  }

  function onResize() {
    applyPosition(0);
  }

  host.dataset.renderer = 'pixel-sprite';
  host.dataset.petState = state;
  host.dataset.resting = 'false';
  host.dataset.motion = reducedMotion ? 'reduced' : 'active';
  host.dataset.companionReady = 'true';
  setFacing('right');
  owner.addEventListener('pointerdown', onPointerDown);
  document.addEventListener('pointermove', onPointerMove, { passive: false });
  document.addEventListener('pointerup', finishDrag);
  document.addEventListener('pointercancel', finishDrag);
  motionQuery.addEventListener('change', onMotionPreference);
  window.addEventListener('resize', onResize);
  applyPosition(0);
  if (!reducedMotion) scheduleNext(2600 + Math.round(random() * 2400));

  return {
    react(kind) {
      noteInteraction();
      const reactionAt = now();
      const target = choosePetReactionState(kind, { now: reactionAt, lastLongEffectAt });
      if (target === 'recall') lastLongEffectAt = reactionAt;
      transitionTo(target);
    },
    setPanelOpen(next) {
      panelOpen = Boolean(next);
      applyPosition(220);
    },
    shouldSuppressClick() {
      return Date.now() < suppressClickUntil;
    },
    isDocked() {
      return travelOptions().dockX !== undefined;
    },
    destroy() {
      destroyed = true;
      clearStateTimer();
      owner.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerup', finishDrag);
      document.removeEventListener('pointercancel', finishDrag);
      motionQuery.removeEventListener('change', onMotionPreference);
      window.removeEventListener('resize', onResize);
      spriteMotion?.destroy();
      owner.classList.remove('is-dragging');
    },
  };
}
