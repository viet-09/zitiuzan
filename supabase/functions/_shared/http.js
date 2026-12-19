// supabase/functions/_shared/http.js
// CORS and JSON responses shared by every Edge Function.
//
// The functions used to answer `Access-Control-Allow-Origin: *`. Every one of
// them still requires a signed-in learner's JWT, so CORS was never the lock,
// but a wildcard let any web page drive a learner's session (and spend their
// AI budget) once it had a token. Now only the app's own origins are answered:
//
//   - the production site, https://zitiuzan.vercel.app;
//   - http://localhost and http://127.0.0.1 on any port, for local development;
//   - anything listed in the ALLOWED_ORIGINS secret (comma-separated, exact
//     origins such as https://my-preview.vercel.app), for a custom domain or a
//     preview deployment:
//       supabase secrets set ALLOWED_ORIGINS="https://n2.example.com"
//
// A browser request from any other origin is refused with 403 before the
// function does any work. A request without an Origin header (curl, a server)
// is not a browser and is left to the JWT check, as before.
//
// Plain JavaScript so Deno bundles it and the Node tests import the same file.

export const PRODUCTION_ORIGIN = 'https://zitiuzan.vercel.app';

const LOCAL_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/;
const EXACT_ORIGIN = /^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?$/i;

const BASE_HEADERS = Object.freeze({
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '600',
  Vary: 'Origin',
});

/**
 * The extra origins from the ALLOWED_ORIGINS secret. Malformed entries (paths,
 * wildcards, other schemes) are dropped rather than widening the list.
 * @param {unknown} raw
 * @returns {string[]}
 */
export function parseAllowedOrigins(raw) {
  return String(raw ?? '')
    .split(',')
    .map((entry) => entry.trim().replace(/\/+$/, '').toLowerCase())
    .filter((entry) => EXACT_ORIGIN.test(entry));
}

/** The ALLOWED_ORIGINS secret of this function's environment. */
export function configuredOrigins() {
  const env = /** @type {any} */ (globalThis).Deno?.env;
  return parseAllowedOrigins(env?.get('ALLOWED_ORIGINS'));
}

/**
 * @param {string | null | undefined} origin the request's Origin header
 * @param {string[]} [extra] origins from ALLOWED_ORIGINS
 */
export function isAllowedOrigin(origin, extra = configuredOrigins()) {
  if (typeof origin !== 'string' || !origin) return false;
  const value = origin.toLowerCase();
  return value === PRODUCTION_ORIGIN || LOCAL_ORIGIN.test(value) || extra.includes(value);
}

/**
 * CORS headers for this request: the caller's own origin when it is allowed,
 * otherwise the production origin (which a foreign page cannot match).
 * @param {Request} req
 */
export function corsHeaders(req) {
  const origin = req.headers.get('Origin');
  return { ...BASE_HEADERS, 'Access-Control-Allow-Origin': isAllowedOrigin(origin) ? origin : PRODUCTION_ORIGIN };
}

/**
 * A JSON response with CORS for `req`. Never cached: every answer is per learner.
 * @param {Request} req
 * @param {unknown} body
 * @param {number} [status]
 */
export function jsonResponse(req, body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(req),
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/**
 * The common front door: answers a preflight, refuses a foreign browser origin
 * and any method but POST. Returns null when the request may go on.
 * @param {Request} req
 * @returns {Response | null}
 */
export function guardRequest(req) {
  const origin = req.headers.get('Origin');
  const foreign = origin !== null && !isAllowedOrigin(origin);
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: foreign ? 403 : 204, headers: corsHeaders(req) });
  }
  if (foreign) return jsonResponse(req, { error: 'Origin not allowed' }, 403);
  if (req.method !== 'POST') return jsonResponse(req, { error: 'Method not allowed' }, 405);
  return null;
}
