// supabase/functions/_shared/ai-cache.js
// The shared explanation cache (public.ai_explanation_cache, v58).
//
// An explanation of a book item, a tapped word or a tapped sentence is the same
// for every learner who asks the same thing, so gemini-proxy answers a repeat
// from this cache for a week instead of spending Gemini quota again. The key is
// a SHA-256 of the prompt version, the mode and either the question's
// canonical identity (the automatic brief) or the exact prompt the server
// built — never a user id — and only modes whose prompt carries nothing
// personal are cached (tutor-modes.js MODES[mode].cacheable: no chat history,
// no learner memory, no typed answer). A cache hit is free: it spends no AI budget.
//
// Every call fails soft: a cache that cannot be read or written costs nothing
// but the Gemini call it would have saved.
//
// Plain JavaScript so Deno bundles it and Node tests import the very same file.

import { sha256Hex } from './legacy-prompts.js';
import { PROMPT_VERSION, EXPLANATION_CACHE_TTL_SECONDS } from './tutor-modes.js';

/** Longest answer the cache stores (the table's check allows 16,000). */
export const MAX_CACHED_CHARS = 12_000;

/**
 * The cache key of one built request. A built request may carry a canonical
 * `cacheIdentity` (v96: the automatic answer brief, keyed by the question
 * itself so every surface shares one entry); otherwise the exact prompt is
 * the identity, as before.
 * @param {string} mode
 * @param {{ system: string, user: string, schema?: object|null, cacheIdentity?: unknown }} built
 */
export function explanationCacheKey(mode, built) {
  if (built.cacheIdentity) {
    return sha256Hex(JSON.stringify([PROMPT_VERSION, mode, 'identity', built.cacheIdentity]));
  }
  return sha256Hex(JSON.stringify([PROMPT_VERSION, mode, built.system, built.user, built.schema ? JSON.stringify(built.schema) : '']));
}

/**
 * @param {{ rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown, error: unknown }> }} service
 * @returns {Promise<string>} the cached text, or '' on a miss or any failure
 */
export async function readCachedExplanation(service, key) {
  try {
    const { data, error } = await service.rpc('ai_cache_get', { p_key: key });
    return !error && typeof data === 'string' ? data : '';
  } catch {
    return '';
  }
}

/** Stores an answer for the explanation TTL; failures are ignored. */
export async function storeCachedExplanation(service, key, mode, text) {
  if (typeof text !== 'string' || !text || text.length > MAX_CACHED_CHARS) return false;
  try {
    const { error } = await service.rpc('ai_cache_put', {
      p_key: key, p_mode: mode, p_body: text, p_ttl_seconds: EXPLANATION_CACHE_TTL_SECONDS,
    });
    return !error;
  } catch {
    return false;
  }
}
