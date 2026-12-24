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
 * v96: the day's last calls are reserved for AI the learner asks for
 * themselves (manual tutor, speaking practice). Automatic answer analysis
 * runs after every wrong answer, so without a reserve one long review
 * session could spend the whole day before the learner ever opens the tutor.
 */
export const AI_AUTO_RESERVE_CALLS = 30;

/** Calls per learner per Tokyo day that automatic analysis may spend. */
export const AI_AUTO_DAILY_CALLS = AI_DAILY_CALLS - AI_AUTO_RESERVE_CALLS;

/** Shown when automatic analysis reaches the reserve kept for the manual tutor. */
export const AI_AUTO_RESERVE_MESSAGE = 'Đã giữ 30 lượt AI cuối ngày cho gia sư bạn tự hỏi. Câu này chưa được phân tích tự động — mở gia sư nếu muốn hỏi ngay.';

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
 * @param {{ globalMax?: number, auto?: boolean }} [options]
 *   `auto` marks automatic answer analysis, which may not spend the reserve.
 * @returns {Promise<{ ok: true, count: number } | { ok: false, reason: 'user'|'reserve'|'global'|'unavailable', status: number, message: string }>}
 */
export async function chargeAiBudget(serviceClient, userId, { globalMax, auto = false } = {}) {
  const unavailable = { ok: false, reason: 'unavailable', status: 503, message: AI_BUDGET_UNAVAILABLE_MESSAGE };
  if (typeof userId !== 'string' || !UUID.test(userId)) return unavailable;
  try {
    const { data, error } = await serviceClient.rpc('consume_ai_budget', {
      p_user_id: userId,
      p_user_max: auto ? AI_AUTO_DAILY_CALLS : AI_DAILY_CALLS,
      p_global_max: globalMax ?? AI_GLOBAL_DAILY_CALLS_DEFAULT,
    });
    if (error || typeof data !== 'number' || !Number.isFinite(data)) {
      console.warn('consume_ai_budget failed:', error && typeof error === 'object' && 'message' in error ? error.message : error);
      return unavailable;
    }
    if (data === -1) {
      return auto
        ? { ok: false, reason: 'reserve', status: 429, message: AI_AUTO_RESERVE_MESSAGE }
        : { ok: false, reason: 'user', status: 429, message: AI_BUDGET_MESSAGE };
    }
    if (data === -2) return { ok: false, reason: 'global', status: 429, message: AI_GLOBAL_BUDGET_MESSAGE };
    if (data < 1) return unavailable;
    return { ok: true, count: data };
  } catch (err) {
    console.warn('consume_ai_budget failed:', err instanceof Error ? err.message : err);
    return unavailable;
  }
}

/** The Tokyo calendar day (YYYY-MM-DD) the ledger counts in; Tokyo keeps no daylight saving. */
export function tokyoDay(now = Date.now()) {
  return new Date(now + 9 * 60 * 60_000).toISOString().slice(0, 10);
}

/**
 * What a learner has left today, for the tutor's "Còn N lượt hỏi AI hôm nay".
 * @param {number} used calls counted so far today
 */
export function budgetSummary(used) {
  const count = Math.max(0, Math.trunc(Number(used) || 0));
  return { used: Math.min(count, AI_DAILY_CALLS), limit: AI_DAILY_CALLS, remaining: Math.max(0, AI_DAILY_CALLS - count) };
}

/**
 * The learner's count today, read without spending anything. Null when it
 * cannot be read (the caller then shows nothing rather than a wrong number).
 * @param {{ from(table: string): any }} serviceClient
 */
export async function readAiBudget(serviceClient, userId, now = Date.now()) {
  if (typeof userId !== 'string' || !UUID.test(userId)) return null;
  try {
    const { data, error } = await serviceClient
      .from('ai_call_ledger')
      .select('call_count')
      .eq('user_id', userId)
      .eq('day', tokyoDay(now))
      .maybeSingle();
    if (error) return null;
    return budgetSummary(data?.call_count ?? 0);
  } catch {
    return null;
  }
}
