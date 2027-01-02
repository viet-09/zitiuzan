// supabase/functions/mint-live-token/index.ts
// Edge Function (Supabase Deno) — mints a short-lived Gemini Live API
// ephemeral token so js/live.js can open its voice WebSocket directly
// against Gemini without ever holding the real GEMINI_API_KEY.
//
// POST /functions/v1/mint-live-token
// Body: { model?: string }
// Response: { accessToken: string, expiresAt: string }
//
// Reference: https://ai.google.dev/gemini-api/docs/live-api/ephemeral-tokens
// Every token is bounded three ways (TOKEN_LIMITS below): single-use
// (uses: 1), it must open its session within 1 minute (newSessionExpireTime),
// and that session ends after 15 minutes (expireTime) — the same ceiling
// Google puts on an audio-only Live session, so no real call is cut short.
// It is pinned to one allow-listed Live model, and minting it spends one call
// from the same durable daily AI budget, per learner and shared, as every
// other AI feature (consume_ai_budget). js/live.js connects with
// `?access_token=` against the *v1alpha* "Constrained" WebSocket variant.
//
// The auth_tokens.create request schema constraining a token to a specific
// Live model/config is `bidiGenerateContentSetup` (verified directly against
// the live API on 2026-08-10) — NOT `liveConnectConstraints`, which the
// public docs still describe but the API now rejects with "Cannot find
// field". Using the v1beta endpoint (confirmed working); the WebSocket
// connect in js/live.js is a separate endpoint and stays on v1alpha.
//
// Auth: Supabase verifies the Authorization JWT automatically. Anonymous → 401.
// Secrets (set via `supabase secrets set`):
//   GEMINI_API_KEYS      — comma-separated pool of Google AI Studio keys
//                          (see _shared/gemini-key-pool.ts; falls back to
//                          the single GEMINI_API_KEY secret if unset)
//   AI_GLOBAL_DAILY_CALLS — optional; calls per Tokyo day across ALL learners
//   SUPABASE_URL         — auto-injected
//   SUPABASE_ANON_KEY    — auto-injected (used only to verify the user's JWT)
//   SUPABASE_SERVICE_ROLE_KEY — auto-injected (charges the durable AI budget)
//
// Deploy:
//   supabase functions deploy mint-live-token --project-ref <ref>

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.0';
import { hasGeminiKeys, withGeminiKeyFailover } from '../_shared/gemini-key-pool.ts';
import { chargeAiBudget, configuredGlobalDailyCap } from '../_shared/ai-budget.js';
import { readJsonBody } from '../_shared/proxy-request.js';
import { guardRequest, jsonResponse as respondJson } from '../_shared/http.js';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Promise<Response> | Response): void;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const AI_GLOBAL_DAILY_CALLS = configuredGlobalDailyCap();
const DEFAULT_LIVE_MODEL = Deno.env.get('GEMINI_LIVE_MODEL') ?? 'gemini-3.1-flash-live-preview';

const ALLOWED_LIVE_MODELS = new Set([
  'gemini-3.1-flash-live-preview',
  'gemini-2.5-flash-native-audio-latest',
]);

/** How far one minted token reaches. */
const TOKEN_LIMITS = Object.freeze({
  uses: 1,
  newSessionWindowMs: 60_000,
  sessionMs: 15 * 60_000,
});

// Minting a session token happens once per call, not per message — a much
// tighter window than the chat proxy's rate limit is appropriate.
/** Per attempt; the key pool tries the next key after a timeout. */
const MINT_TIMEOUT_MS = 10_000;

const RATE_LIMIT_WINDOW_MS = 5 * 60_000;
const RATE_LIMIT_MAX_REQUESTS = 10;
const requestLogByUser = new Map<string, number[]>();

function isRateLimited(userId: string): boolean {
  const now = Date.now();
  const timestamps = (requestLogByUser.get(userId) ?? []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (timestamps.length >= RATE_LIMIT_MAX_REQUESTS) {
    requestLogByUser.set(userId, timestamps);
    return true;
  }
  timestamps.push(now);
  requestLogByUser.set(userId, timestamps);
  return false;
}

Deno.serve(async (req) => {
  // CORS for the app's own origins only, POST only (_shared/http.js).
  const refused = guardRequest(req);
  if (refused) return refused;
  const jsonResponse = (body: unknown, status = 200) => respondJson(req, body, status);

  if (!hasGeminiKeys() || !SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
    return jsonResponse({ error: 'Server misconfigured: missing secrets' }, 500);
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) {
    return jsonResponse({ error: 'Missing bearer token' }, 401);
  }

  const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: { user }, error: userErr } = await sb.auth.getUser();
  if (userErr || !user) return jsonResponse({ error: 'Invalid session' }, 401);

  if (isRateLimited(user.id)) {
    return jsonResponse({ error: 'Rate limit exceeded, please slow down' }, 429);
  }

  // Body is optional — model falls back to DEFAULT_LIVE_MODEL below — but it
  // is tiny, so anything large is refused rather than parsed.
  const body = await readJsonBody(req, 2_000);
  if (!body.ok && body.status === 413) return jsonResponse({ error: body.error }, 413);
  const raw = (body.ok && body.value && typeof body.value === 'object' ? body.value : {}) as { model?: unknown };

  // Same durable budget as every other AI feature; fails closed.
  const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const budget = await chargeAiBudget(service, user.id, { globalMax: AI_GLOBAL_DAILY_CALLS });
  if (!budget.ok) return jsonResponse({ error: budget.message, reason: budget.reason }, budget.status);

  const model = typeof raw.model === 'string' && ALLOWED_LIVE_MODELS.has(raw.model) ? raw.model : DEFAULT_LIVE_MODEL;

  const now = Date.now();
  const expireTime = new Date(now + TOKEN_LIMITS.sessionMs).toISOString();
  const newSessionExpireTime = new Date(now + TOKEN_LIMITS.newSessionWindowMs).toISOString();

  const attempt = await withGeminiKeyFailover<string>(async (key) => {
    try {
      const tokenRes = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key,
        },
        body: JSON.stringify({
          uses: TOKEN_LIMITS.uses,
          expireTime,
          newSessionExpireTime,
          bidiGenerateContentSetup: {
            model: `models/${model}`,
            generationConfig: { responseModalities: ['AUDIO'] },
          },
          // Only these are the token's; the rest (the learning prompt, voice detection, captions)
          // comes from js/live.js. Without a mask Google ignores the app's setup entirely.
          // `tools` is listed and left unset, so a token never gets any.
          fieldMask: 'model,generationConfig,tools',
        }),
        // Minting is one small request; a hang must fail over, not spin.
        signal: AbortSignal.timeout(MINT_TIMEOUT_MS),
      });
      if (!tokenRes.ok) {
        const errText = await tokenRes.text().catch(() => '');
        return { ok: false, status: tokenRes.status, errorText: errText.slice(0, 300) };
      }
      const tokenJson = await tokenRes.json();
      const accessToken = typeof tokenJson?.name === 'string' ? tokenJson.name : '';
      if (!accessToken) return { ok: false, status: 502, errorText: 'empty token' };
      return { ok: true, value: accessToken };
    } catch (err) {
      const timedOut = (err as { name?: string })?.name === 'TimeoutError';
      return { ok: false, status: timedOut ? 504 : 502, errorText: String(err).slice(0, 200) };
    }
  });

  if (!attempt.ok) {
    console.error('auth_tokens.create failed after trying all keys:', attempt.status, attempt.errorText);
    return jsonResponse({ error: 'Trợ lý AI tạm thời chưa trả lời được.' }, 502);
  }
  return jsonResponse({ accessToken: attempt.value, expiresAt: expireTime });
});
