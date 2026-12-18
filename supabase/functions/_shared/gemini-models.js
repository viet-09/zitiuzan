// The one place the Gemini text-model order is written down.
//
// Model names used to be hardcoded in eight files — three Edge Functions, the
// proxy's allow-list, four build scripts and the client's settings dialog — so
// changing which model runs meant finding all of them and hoping none drifted.
// Everything now reads this chain, and tests keep the client copy honest.
//
// Order matters: each entry is tried only after the one before it runs out of
// quota. The free tier gives each model its own small daily allowance, so
// walking down the list is what keeps the AI features alive for a whole day
// rather than until the first model is spent.
//
// Plain JavaScript on purpose: Deno bundles it into the functions, and Node
// imports the same file from tests.

export const TEXT_MODEL_CHAIN = Object.freeze([
  'gemini-3.7-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
]);

/** What to use when nothing else is specified. */
export const DEFAULT_TEXT_MODEL = TEXT_MODEL_CHAIN[0];

/**
 * The chain to actually try, honouring an operator override.
 *
 * A GEMINI_MODEL secret (or a model the learner picked in settings) goes
 * first, then the standard order minus that entry — so an override changes
 * what is preferred without giving up the fallbacks behind it.
 *
 * @param {string} [preferred]
 * @returns {string[]}
 */
export function modelChain(preferred) {
  const head = String(preferred || '').trim();
  const rest = TEXT_MODEL_CHAIN.filter((model) => model !== head);
  return head ? [head, ...rest] : [...TEXT_MODEL_CHAIN];
}

/**
 * Upstream statuses that mean "this model cannot serve the request, try the
 * next one": out of quota, model unavailable to this key, or a transient
 * upstream fault. A 400 is a bad request and would fail identically on every
 * model, so it stops the walk instead of burning the whole chain.
 */
export const MODEL_FALLBACK_STATUSES = Object.freeze([404, 429, 500, 502, 503, 504]);

/** How long one generate call may take before the chain gives up on it. */
export const REQUEST_TIMEOUT_MS = 45_000;

/**
 * How long a whole walk down the model chain (every model, every key) may run
 * before it stops starting new attempts. Four models times a few keys at 45 s
 * each could outlast the Edge runtime's own request limit, and the learner
 * would get the platform's bare timeout page instead of our message.
 */
export const CHAIN_DEADLINE_MS = 100_000;

/**
 * The reply text out of a generateContent response.
 *
 * Reading `parts[0].text` is not safe on the newer models: they think before
 * answering and emit the reasoning as its own part, so the first part can
 * carry no text at all while the answer sits behind it. Joining every part
 * keeps the reply whole whichever shape comes back.
 *
 * @param {unknown} body parsed JSON from generateContent
 * @returns {string}
 */
export function textFromResponse(body) {
  const parts = body?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('').trim();
}

/** Root of the Gemini REST API every Edge Function calls. */
export const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

/**
 * The generateContent endpoint for one model. Deliberately carries no API key:
 * a `?key=` query string ends up in fetch error messages, proxy logs and stack
 * traces, so the key travels in the x-goog-api-key header instead
 * (see geminiHeaders).
 * @param {string} model
 * @returns {string}
 */
export function generateContentUrl(model) {
  return `${GEMINI_API_BASE}/models/${encodeURIComponent(String(model || ''))}:generateContent`;
}

/**
 * Request headers for a Gemini REST call, with the key in a header.
 * @param {string} key
 * @returns {Record<string, string>}
 */
export function geminiHeaders(key) {
  return { 'Content-Type': 'application/json', 'x-goog-api-key': String(key || '') };
}

/**
 * Replace every occurrence of a secret in a piece of text before it is logged
 * or returned. Upstream error bodies and exception strings are copied into
 * logs verbatim; this keeps an API key out of them even if a future endpoint
 * starts echoing it back.
 * @param {unknown} text
 * @param {Iterable<string>} secrets
 * @returns {string}
 */
export function redactSecrets(text, secrets) {
  let out = String(text ?? '');
  for (const secret of secrets || []) {
    const value = String(secret || '');
    // Very short values are not keys and would shred ordinary words.
    if (value.length < 8) continue;
    out = out.split(value).join('[redacted]');
    const encoded = encodeURIComponent(value);
    if (encoded !== value) out = out.split(encoded).join('[redacted]');
  }
  return out;
}
