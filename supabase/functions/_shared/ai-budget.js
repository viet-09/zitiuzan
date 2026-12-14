// supabase/functions/_shared/ai-budget.js
// One durable daily AI budget per learner, shared by every Edge Function that
// spends Gemini quota (consume_ai_calls in supabase/schema.sql). A function's
// in-memory limit resets whenever its isolate restarts, so on its own it let
// one scripted account drain the key pool every learner shares.

/** Calls per learner per Tokyo day across all AI features; gemini-proxy uses the same ceiling. */
export const AI_DAILY_CALLS = 240;

/** Shown to the learner when the budget refuses a call. */
export const AI_BUDGET_MESSAGE = 'Bạn đã dùng hết lượt AI hôm nay. Hãy thử lại vào ngày mai.';

/**
 * Spend one call from the caller's daily budget. Fails closed: when the
 * database cannot answer, the call is refused rather than spent unmetered.
 * @param {{ rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown, error: unknown }> }} client
 *   a Supabase client that carries the caller's JWT
 * @returns {Promise<boolean>}
 */
export async function spendAiCall(client) {
  try {
    const { data, error } = await client.rpc('consume_ai_calls', { p_max: AI_DAILY_CALLS });
    return !error && !(typeof data === 'number' && data < 0);
  } catch (err) {
    console.warn('consume_ai_calls failed:', err instanceof Error ? err.message : err);
    return false;
  }
}
