// v68 leech clinic: a short, opt-in session for items that keep coming back
// wrong. Candidates are derived deterministically from the mistake notebook;
// the only stored state is a local, account-scoped plan (slow down / shelve /
// hide the suggestion, all time-boxed and reversible). Clinic actions never
// touch the FSRS record or its due date — answers in the session are recorded
// exactly like notebook-drill answers, and that is the only schedule change.

export const CLINIC_STORAGE_KEY = 'n2_leech_clinic_v1';
export const CLINIC_MAX_ITEMS = 5;
const DAY = 86_400_000;
export const CLINIC_SLOW_DAYS = 7;
export const CLINIC_SHELVE_DAYS = 14;
export const CLINIC_HIDE_DAYS = 14;
const PLAN_CAP = 200;

const ms = (now) => (now instanceof Date ? now : new Date(now)).getTime();

function reasonFor(entry) {
  const parts = [`Sai ${entry.wrongTimes} lần`];
  if (entry.review?.lastResult === 'wrong') parts.push('lần gần nhất vẫn sai');
  else if (entry.streak) parts.push(`đang đúng ${entry.streak} lần liên tiếp`);
  return parts.join(' · ');
}

/**
 * Clinic candidates from notebook entries: active, drillable, and either
 * wrong 4+ times or wrong 3+ times with the latest answer still wrong in the
 * last 30 days. Sorted hardest first; capped so a session stays short.
 */
export function clinicCandidates(entries, now = new Date(), limit = CLINIC_MAX_ITEMS) {
  const at = ms(now);
  return (entries || [])
    .filter((entry) => entry && !entry.learned && entry.drill
      && (entry.wrongTimes >= 4
        || (entry.wrongTimes >= 3 && entry.streak === 0 && entry.review?.lastResult === 'wrong' && at - entry.lastAt <= 30 * DAY)))
    .sort((a, b) => b.wrongTimes - a.wrongTimes || a.streak - b.streak || b.lastAt - a.lastAt || a.key.localeCompare(b.key))
    .slice(0, Math.max(0, limit))
    .map((entry) => ({ ...entry, reason: reasonFor(entry) }));
}

/** Active clinic-worthy items that need their lesson (reading/listening): counted, not drilled. */
export function clinicLessonOnlyCount(entries, now = new Date()) {
  const at = ms(now);
  return (entries || []).filter((entry) => entry && !entry.learned && !entry.drill
    && (entry.wrongTimes >= 4
      || (entry.wrongTimes >= 3 && entry.streak === 0 && entry.review?.lastResult === 'wrong' && at - entry.lastAt <= 30 * DAY))).length;
}

export function normalizeClinicPlan(value) {
  const plan = { v: 1, items: {}, hideUntil: 0 };
  if (!value || typeof value !== 'object') return plan;
  if (Number.isFinite(value.hideUntil) && value.hideUntil > 0) plan.hideUntil = value.hideUntil;
  for (const [key, item] of Object.entries(value.items || {})) {
    if (!key || !item || !['slow', 'shelve'].includes(item.mode)) continue;
    if (!Number.isFinite(item.until) || item.until <= 0) continue;
    plan.items[key] = { until: item.until, mode: item.mode };
  }
  const keys = Object.keys(plan.items).sort((a, b) => plan.items[b].until - plan.items[a].until);
  for (const key of keys.slice(PLAN_CAP)) delete plan.items[key];
  return plan;
}

/**
 * One plan action: keep (default, clears the item), slow (7 days), shelve
 * (14 days), hide/unhide the suggestion (14 days). Pure; returns a new plan.
 */
export function applyClinicAction(plan, { type = '', key = '' } = {}, now = new Date()) {
  const next = normalizeClinicPlan(plan);
  const at = ms(now);
  if (type === 'hide') next.hideUntil = at + CLINIC_HIDE_DAYS * DAY;
  else if (type === 'unhide') next.hideUntil = 0;
  else if (key && type === 'keep') delete next.items[key];
  else if (key && type === 'slow') next.items[key] = { until: at + CLINIC_SLOW_DAYS * DAY, mode: 'slow' };
  else if (key && type === 'shelve') next.items[key] = { until: at + CLINIC_SHELVE_DAYS * DAY, mode: 'shelve' };
  return normalizeClinicPlan(next);
}

/** Candidates not currently slowed/shelved on this device. */
export function visibleClinicCandidates(entries, plan, now = new Date(), limit = CLINIC_MAX_ITEMS) {
  const at = ms(now);
  const items = normalizeClinicPlan(plan).items;
  return clinicCandidates(entries, now, Number.MAX_SAFE_INTEGER)
    .filter((entry) => !(items[entry.key]?.until > at))
    .slice(0, Math.max(0, limit));
}

/** Items currently slowed/shelved (for the undo list), soonest expiry first. */
export function clinicPlanItems(plan, now = new Date()) {
  const at = ms(now);
  return Object.entries(normalizeClinicPlan(plan).items)
    .filter(([, item]) => item.until > at)
    .map(([key, item]) => ({ key, ...item }))
    .sort((a, b) => a.until - b.until);
}

export function createClinicStore(storage = globalThis.localStorage) {
  const read = () => {
    try { return normalizeClinicPlan(JSON.parse(storage?.getItem(CLINIC_STORAGE_KEY) || 'null')); } catch { return normalizeClinicPlan(null); }
  };
  return {
    read,
    act(action, now = new Date()) {
      const plan = applyClinicAction(read(), action, now);
      try { storage?.setItem(CLINIC_STORAGE_KEY, JSON.stringify(plan)); } catch { /* best effort */ }
      return plan;
    },
  };
}

export const clinicStore = createClinicStore();
