// supabase/functions/_shared/ai-budget.js
// One durable daily AI budget per learner, plus one shared by every learner,
// drawn on by every Edge Function that spends Gemini quota. A function's
// in-memory limit resets whenever its isolate restarts, so on its own it let
// one scripted account drain the key pool every learner shares; the per-user
// ledger alone still let many accounts drain it together.
//
// Both ceilings are applied by consume_ai_budget() in supabase/schema.sql,
// inside one statement each, so concurrent calls cannot slip past them. That
// RPC is service-role only (a browser calling it could burn the shared cap),
// so callers pass a service-role client and the user id they authenticated.

/** Calls per learner per Tokyo day across all AI features. */
export const AI_DAILY_CALLS = 240;

/**
 * Calls per Tokyo day across ALL learners, unless the AI_GLOBAL_DAILY_CALLS
 * secret says otherwise. Sized for a class sharing a handful of free-tier
 * keys: well above a normal day, well below what a fleet of scripted accounts
 * would spend.
 */
export const AI_GLOBAL_DAILY_CALLS_DEFAULT = 2000;

/** Shown to the learner when their own budget refuses a call. */
export const AI_BUDGET_MESSAGE = 'Bạn đã dùng hết lượt AI hôm nay. Hãy thử lại vào ngày mai.';

/** Shown when the budget every learner shares is spent for the day. */
export const AI_GLOBAL_BUDGET_MESSAGE = 'Hệ thống đã dùng hết lượt AI chung của hôm nay. Hãy thử lại vào ngày mai.';

/** Shown when the budget could not be checked; the call is refused, not spent unmetered. */
export const AI_BUDGET_UNAVAILABLE_MESSAGE = 'Chưa kiểm tra được hạn mức AI lúc này. Vui lòng thử lại sau ít phút.';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The shared daily ceiling from the AI_GLOBAL_DAILY_CALLS secret.
 * Anything missing, non-numeric or below 1 falls back to the default.
 * @param {unknown} raw the secret's value
 * @returns {number}
 */
export function globalDailyCap(raw) {
  const value = Math.trunc(Number(String(raw ?? '').trim()));
  if (!Number.isFinite(value) || value < 1) return AI_GLOBAL_DAILY_CALLS_DEFAULT;
  return Math.min(value, 1_000_000);
}

/**
 * The shared ceiling as configured in this Edge Function's environment.
 * @returns {number}
 */
export function configuredGlobalDailyCap() {
  const env = /** @type {any} */ (globalThis).Deno?.env;
  return globalDailyCap(env?.get('AI_GLOBAL_DAILY_CALLS'));
}

/**
 * Spend one call from the learner's budget and the shared one. Fails closed:
 * when the database cannot answer, the call is refused rather than spent
 * unmetered.
 *
 * @param {{ rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown, error: unknown }> }} serviceClient
 *   a Supabase client holding the service-role key
 * @param {string} userId the id of the authenticated caller
 * @param {{ globalMax?: number }} [options]
 * @returns {Promise<{ ok: true, count: number } | { ok: false, reason: 'user'|'global'|'unavailable', status: number, message: string }>}
 */
export async function chargeAiBudget(serviceClient, userId, { globalMax } = {}) {
  const unavailable = { ok: false, reason: 'unavailable', status: 503, message: AI_BUDGET_UNAVAILABLE_MESSAGE };
  if (typeof userId !== 'string' || !UUID.test(userId)) return unavailable;
  try {
    const { data, error } = await serviceClient.rpc('consume_ai_budget', {
      p_user_id: userId,
      p_user_max: AI_DAILY_CALLS,
      p_global_max: globalMax ?? AI_GLOBAL_DAILY_CALLS_DEFAULT,
    });
    if (error || typeof data !== 'number' || !Number.isFinite(data)) {
      console.warn('consume_ai_budget failed:', error && typeof error === 'object' && 'message' in error ? error.message : error);
      return unavailable;
    }
    if (data === -1) return { ok: false, reason: 'user', status: 429, message: AI_BUDGET_MESSAGE };
    if (data === -2) return { ok: false, reason: 'global', status: 429, message: AI_GLOBAL_BUDGET_MESSAGE };
    if (data < 1) return unavailable;
    return { ok: true, count: data };
  } catch (err) {
    console.warn('consume_ai_budget failed:', err instanceof Error ? err.message : err);
    return unavailable;
  }
}
