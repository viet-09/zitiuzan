// supabase/functions/_shared/gemini-key-pool.ts
// Shared multi-key pool + automatic failover for every Edge Function that
// calls the Gemini API directly. Previously each function picked a single
// key (with a feature-specific override falling back to one shared key) —
// if that one key hit its free-tier daily quota, the feature broke outright
// until the quota reset, even while other unused keys sat idle. Now every
// function tries each configured key in turn and only fails if all of them
// are exhausted/invalid.
//
// Configure via the GEMINI_API_KEYS secret: a comma-separated list of keys.
// Falls back to the single GEMINI_API_KEY secret (back-compat) if
// GEMINI_API_KEYS is unset.
//
//   supabase secrets set GEMINI_API_KEYS="key1,key2,key3" --project-ref <ref>

import { CHAIN_DEADLINE_MS, MODEL_FALLBACK_STATUSES, modelChain, redactSecrets } from './gemini-models.js';
import { createCooldownLedger } from './gemini-cooldown.js';

declare const Deno: { env: { get(name: string): string | undefined } };

function loadKeyPool(): string[] {
  const multi = Deno.env.get('GEMINI_API_KEYS') ?? '';
  const keys = [...new Set(multi.split(',').map((k) => k.trim()).filter(Boolean))];
  if (keys.length > 0) return keys;
  const single = (Deno.env.get('GEMINI_API_KEY') ?? '').trim();
  return single ? [single] : [];
}

const KEY_POOL = loadKeyPool();

// Cooldowns are per (model, key) and their length depends on why the call
// failed — see gemini-cooldown.js, and the bug that made that necessary.
// State is per-isolate and lost on cold start; at worst one request is wasted
// on a pair already known bad.
const cooldowns = createCooldownLedger();
let stickyIndex = 0;

// Statuses worth trying the next key for: invalid/revoked key (401/403),
// quota exhausted (429), or a transient upstream error (5xx). A genuine
// 400 (bad request shape) would fail identically on every key, so it is
// NOT in this set — the caller should surface it immediately instead of
// burning through the whole pool for no reason.
const RETRYABLE_STATUSES = new Set([401, 403, 429, 500, 502, 503, 504]);
/**
 * Google answers 400, not 401, to a key that is wrong, revoked or expired. Matched where its
 * message begins: a learner's text quoted further on (its quotes arrive escaped) benches no key.
 */
const BAD_KEY = /"message":\s*"API key (?:not valid|expired)/;

export type GeminiTry<T> =
  | { ok: true; value: T }
  | { ok: false; status: number; errorText: string };

export function hasGeminiKeys(): boolean {
  return KEY_POOL.length > 0;
}

/**
 * Tries each key in the pool, starting from the last key that succeeded
 * (so warm requests don't keep re-trying already-known-bad keys from the
 * front of the list), skipping any currently in cooldown. `attempt(key)`
 * performs the actual fetch and reports the outcome; a retryable failure
 * moves on to the next key, a non-retryable one is returned immediately.
 */
export async function withGeminiKeyFailover<T>(
  attempt: (key: string) => Promise<GeminiTry<T>>,
  scope = 'default',
  deadline = Date.now() + CHAIN_DEADLINE_MS,
): Promise<GeminiTry<T>> {
  if (KEY_POOL.length === 0) {
    return { ok: false, status: 500, errorText: 'Server misconfigured: no Gemini API key configured' };
  }

  const now = Date.now();
  const order = KEY_POOL.map((_, i) => (stickyIndex + i) % KEY_POOL.length);
  // 503 when every key is benched, not 500: this is "temporarily unavailable",
  // and the model chain above needs to read it as a reason to try the next
  // model rather than as a configuration error.
  let last: GeminiTry<T> = { ok: false, status: 503, errorText: `No Gemini key available for ${scope}` };

  for (const idx of order) {
    const key = KEY_POOL[idx];
    if (cooldowns.blocked(scope, key, now)) continue;
    // Out of time: answer with what failed so far instead of starting a call
    // the runtime would cut off mid-way.
    if (Date.now() >= deadline) return { ...last, status: 504, errorText: `deadline reached (${last.errorText})` };

    let result: GeminiTry<T>;
    try {
      result = await attempt(key);
    } catch (err) {
      // An attempt that throws instead of reporting is a transient upstream
      // fault; never let its message (which could carry a URL) escape raw.
      result = { ok: false, status: 502, errorText: String(err) };
    }
    // Whatever upstream wrote back is logged and bubbled up; the key must not
    // ride along with it. Keys go in the x-goog-api-key header, never the URL,
    // but an error body or exception string is still scrubbed here so no
    // caller has to remember to.
    if (!result.ok) result = { ...result, status: result.status === 400 && BAD_KEY.test(result.errorText) ? 401 : result.status, errorText: redactSecrets(result.errorText, KEY_POOL).slice(0, 300) };
    if (result.ok) {
      cooldowns.clear(scope, key);
      stickyIndex = idx;
      return result;
    }
    last = result;
    if (!RETRYABLE_STATUSES.has(result.status)) return result;
    const wait = cooldowns.penalise(scope, key, result.status, now);
    console.error(`Gemini key #${idx} failed on ${scope} (status ${result.status}) — benched ${wait}ms, trying next key`);
  }

  return last;
}

// A refused key ends the walk only when every key is refused on every model: the pool's
// other keys may just be out of quota (or benched) for this one.
const MODEL_RETRY = new Set([...MODEL_FALLBACK_STATUSES, 401, 403]);

/**
 * Walk the model chain, and inside each model the whole key pool.
 *
 * Key failover alone was not enough: every key shares one project's per-model
 * daily allowance, so once a model is spent no key can serve it and the
 * feature went dark for the rest of the day. Dropping to the next model is
 * what keeps it working, because each model has its own allowance.
 *
 * @param preferred a model to try first, e.g. the GEMINI_MODEL secret
 * @param attempt performs the call for one (model, key) pair
 */
export async function withGeminiModelFallback<T>(
  preferred: string,
  attempt: (model: string, key: string) => Promise<GeminiTry<T>>,
): Promise<GeminiTry<T>> {
  const chain = modelChain(preferred);
  const deadline = Date.now() + CHAIN_DEADLINE_MS;
  let last: GeminiTry<T> = { ok: false, status: 500, errorText: 'No Gemini model available' };

  for (const model of chain) {
    if (Date.now() >= deadline) return { ok: false, status: 504, errorText: `deadline reached (${last.errorText})` };
    // The scope is what keeps one model's outage from benching every key for
    // the models below it, which is what used to break this whole loop.
    const result = await withGeminiKeyFailover((key) => attempt(model, key), model, deadline);
    if (result.ok) return result;
    last = result;
    if (!MODEL_RETRY.has(result.status)) return result;
    console.error(`Gemini model ${model} unavailable (status ${result.status}) — trying the next model`);
  }
  return last;
}
