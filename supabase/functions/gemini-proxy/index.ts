// supabase/functions/gemini-proxy/index.ts
// Edge Function (Supabase Deno) — the AI tutor's Gemini proxy.
// POST /functions/v1/gemini-proxy
//
// v58 body: { mode: string, context?: object, history?: Array<{role:'user'|'model', text:string}>,
//             user?: string, audio?: { base64: string, mimeType: string } }
//   `mode` is one of _shared/tutor-modes.js CLIENT_MODES, or 'status'.
//   The server builds the system prompt, the output schema and the generation
//   limits from the mode and the structured `context` (lesson id, the item the
//   learner asks about, recent mistakes, preferences). Book content named by
//   the context is read by the server itself (_shared/book-source.js).
// Response: { text, protocol: 2, cached?: true, budget?: { used, limit, remaining } }
//   mode 'status' answers { protocol: 2, budget } and spends nothing.
//
// v57 body (transition only): { system, history?, user?, schema?, audio? }
//   Accepted only when `system` (and `schema`) is one of the v57 app's own
//   templates (_shared/legacy-prompts.js), and then answered with the server's
//   prompt for that mode — never with the browser's text. Anything else gets
//   400 { reason: 'outdated' } with a Vietnamese "reload the app" message.
//   Turn the transition off with `supabase secrets set AI_LEGACY_PROMPTS=off`.
//
// The raw GEMINI_API_KEY never reaches the browser: this function is the
// only thing that calls generativelanguage.googleapis.com.
//
// Auth: Supabase verifies the Authorization JWT automatically. Anonymous → 401.
// Secrets (set via `supabase secrets set`):
//   GEMINI_API_KEYS      — comma-separated pool of Google AI Studio keys
//                          (see _shared/gemini-key-pool.ts; falls back to
//                          the single GEMINI_API_KEY secret if unset)
//   AI_GLOBAL_DAILY_CALLS — optional; calls per Tokyo day across ALL learners
//                          (default in _shared/ai-budget.js)
//   TUTOR_BOOK_BASE_URL  — optional; where /data/book/*.json is read from
//                          (else LESSON_CORPUS_BASE_URL, else the production site)
//   AI_LEGACY_PROMPTS    — optional; 'off' refuses v57 clients' raw prompts
//   SUPABASE_URL         — auto-injected
//   SUPABASE_ANON_KEY    — auto-injected (used only to verify the user's JWT)
//   SUPABASE_SERVICE_ROLE_KEY — auto-injected (budget ledger, explanation cache)
//
// Limits, in the order they are applied:
//   1. an in-memory burst brake (30/min per isolate) — cheap, not the authority;
//   2. request size and shape (_shared/proxy-request.js, tutor-modes.js) —
//      400/413 before anything is spent;
//   3. the shared explanation cache (_shared/ai-cache.js) — a repeat of a
//      cacheable explanation is answered from it and spends no budget;
//   4. the durable daily budget, per learner and shared (consume_ai_budget) —
//      fails CLOSED: if the database cannot answer, the call is refused (503).
//
// Responses are not streamed: the app calls through supabase-js
// functions.invoke, which reads whole bodies; the chat model answers in about
// a second; and a whole answer is what the practice validation and the cache
// need. See docs/OPERATIONS.md (AI tutor).
//
// Deploy:
//   supabase functions deploy gemini-proxy --project-ref <ref>

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.0';
import { hasGeminiKeys, withGeminiModelFallback } from '../_shared/gemini-key-pool.ts';
import { REQUEST_TIMEOUT_MS, generateContentUrl, geminiHeaders, textFromResponse } from '../_shared/gemini-models.js';
import { budgetSummary, chargeAiBudget, configuredGlobalDailyCap, readAiBudget } from '../_shared/ai-budget.js';
import { readJsonBody, validateProxyBody } from '../_shared/proxy-request.js';
import { guardRequest, jsonResponse as respondJson } from '../_shared/http.js';
import { CLIENT_MODES, MODES, TUTOR_PROTOCOL, buildModeRequest, sanitizeContext, validatePracticeItems } from '../_shared/tutor-modes.js';
import { OUTDATED_CLIENT_MESSAGE, legacyPromptsEnabled, matchLegacyRequest } from '../_shared/legacy-prompts.js';
import { explanationCacheKey, readCachedExplanation, storeCachedExplanation } from '../_shared/ai-cache.js';
import { loadLesson } from '../_shared/book-source.js';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Promise<Response> | Response): void;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const AI_GLOBAL_DAILY_CALLS = configuredGlobalDailyCap();
const LEGACY_PROMPTS = legacyPromptsEnabled();

const PRACTICE_FAILED_MESSAGE = 'AI chưa tạo được câu luyện hợp lệ cho câu này. Hãy thử lại sau.';

// This proxy only ever carries a live chat or voice turn — the learner is
// staring at the screen waiting on it, not a background job. A thinking
// model can spend many seconds reasoning before it answers (measured 18s on
// a tutor prompt), which reads as "the chat is broken" long before it reads
// as "still working". The lite model answers in ~1s; the fallback chain
// behind it (see gemini-key-pool.ts) only kicks in if even that is out of
// quota, so a bad day never looks like silence. Content that can afford to
// wait for a smarter model — explaining an exam answer, writing new practice
// questions — is generated by dedicated functions that start at the top of
// the chain instead (exam-review-explain, lesson-review-quiz).
const CHAT_MODEL = 'gemini-3.5-flash-lite';

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 30; // generous for a chat UI, tight enough to block loops

// Tiny in-memory sliding-window limiter: a fast brake on obvious floods that
// costs no database round trip. Reset per isolate cold-start, which is why it
// is NOT the authority — the durable budget below is.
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

type ContentPart = Record<string, unknown>;
type Content = { role: string; parts: ContentPart[] };

Deno.serve(async (req) => {
  // CORS for the app's own origins only, POST only (_shared/http.js).
  const refused = guardRequest(req);
  if (refused) return refused;
  // Every answer, errors included, says which protocol this server speaks, so
  // the web app stops sending its v57 fallback prompt once it has seen one.
  const jsonResponse = (body: Record<string, unknown>, status = 200) => respondJson(req, { ...body, protocol: TUTOR_PROTOCOL }, status);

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

  // Size and shape first: a malformed or oversized body is refused before it
  // costs a database round trip or a slot in anyone's budget.
  const body = await readJsonBody(req);
  if (!body.ok) return jsonResponse({ error: body.error }, body.status);
  const parsed = validateProxyBody(body.value);
  if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status);
  const { system, history, userText, schema, audio, context } = parsed.value;

  const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // What the learner has left today, read without spending anything.
  if (parsed.value.mode === 'status') {
    const budget = await readAiBudget(service, user.id);
    return jsonResponse(budget ? { budget } : { error: 'Chưa đọc được số lượt AI.' }, budget ? 200 : 503);
  }

  // The mode: named by a v58 client, or recognised from a v57 template.
  let mode = parsed.value.mode;
  let rawContext: unknown = context;
  if (mode) {
    if (!CLIENT_MODES.includes(mode)) return jsonResponse({ error: 'Chế độ AI không hợp lệ.', reason: 'mode' }, 400);
  } else {
    const legacy = LEGACY_PROMPTS ? await matchLegacyRequest({ system, schema, audio }) : null;
    if (!legacy) return jsonResponse({ error: OUTDATED_CLIENT_MESSAGE, reason: 'outdated' }, 400);
    mode = legacy.mode;
    rawContext = legacy.context;
  }
  const spec = MODES[mode as keyof typeof MODES] as { history?: boolean; audio?: boolean; schema?: string };
  if (Boolean(audio) !== Boolean(spec.audio)) {
    return jsonResponse({ error: spec.audio ? 'Thiếu đoạn ghi âm.' : 'Chế độ này không nhận âm thanh.', reason: 'mode' }, 400);
  }
  const ctx = sanitizeContext(rawContext);

  // The book behind the ids, read by the server. A question key names its lesson.
  const lessonId = ctx.lessonId || (/^([kvgrl][1-9]\d?d[1-9]\d?):q\d+$/.exec(ctx.focus?.key ?? '')?.[1] ?? '');
  const book = lessonId ? await loadLesson(lessonId) : null;
  const built = buildModeRequest(mode, ctx, { user: userText, book });
  if (!built.ok) return jsonResponse({ error: built.error, reason: 'context' }, built.status);
  const turns = spec.history ? history : [];

  // A repeat of a cacheable explanation is free.
  const cacheKey = built.cacheable && !turns.length ? await explanationCacheKey(mode, built) : '';
  if (cacheKey) {
    const cached = await readCachedExplanation(service, cacheKey);
    if (cached) return jsonResponse({ text: cached, cached: true });
  }

  // Durable, cross-isolate budget: per learner AND shared by every learner.
  // Fails closed — when the ledger cannot be reached the call is refused
  // rather than spent unmetered. The call counts before it is spent, so a
  // model error does not hand the slot back: better a slightly pessimistic
  // count than an accountant that shrinks when things fail.
  // v96: automatic answer analysis may not spend the reserve kept for the
  // manual tutor; a cache hit above is still free either way.
  const auto = mode === 'tutor.explain' && ctx.focus?.explainFormat === 'distractors';
  const budget = await chargeAiBudget(service, user.id, { globalMax: AI_GLOBAL_DAILY_CALLS, auto });
  if (!budget.ok) {
    if (budget.reason === 'user') {
      // Set the in-memory brake too so the next burst pays no DB cost.
      requestLogByUser.set(user.id, new Array(RATE_LIMIT_MAX_REQUESTS + 1).fill(Date.now()));
    }
    return jsonResponse({ error: budget.message, reason: budget.reason, ...(budget.reason === 'user' ? { budget: budgetSummary(Number.MAX_SAFE_INTEGER) } : {}) }, budget.status);
  }

  const contents: Content[] = turns.map((turn) => ({ role: turn.role, parts: [{ text: turn.text }] }));
  const userParts: ContentPart[] = [];
  if (built.user) userParts.push({ text: built.user });
  if (audio) userParts.push({ inline_data: { mime_type: audio.mimeType, data: audio.base64 } });
  contents.push({ role: 'user', parts: userParts });

  const generationConfig: Record<string, unknown> = { temperature: built.temperature, maxOutputTokens: built.maxOutputTokens };
  if (built.schema) {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseSchema = built.schema;
  }

  const result = await withGeminiModelFallback<string>(CHAT_MODEL, async (attemptModel, key) => {
    try {
      // The key rides in the x-goog-api-key header, never in the URL.
      const geminiRes = await fetch(generateContentUrl(attemptModel), {
        method: 'POST',
        headers: geminiHeaders(key),
        body: JSON.stringify({
          system_instruction: { parts: [{ text: built.system }] },
          contents,
          generationConfig,
        }),
        // The thinking models are slow by design — one measured 18s on a tutor
        // prompt — but a model that hangs is indistinguishable from a broken
        // chat. The cap turns a hang into a fallback instead of a spinner.
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!geminiRes.ok) {
        const errText = await geminiRes.text().catch(() => '');
        return { ok: false, status: geminiRes.status, errorText: errText.slice(0, 200) };
      }
      const text = textFromResponse(await geminiRes.json());
      if (!text) return { ok: false, status: 502, errorText: 'empty response' };
      return { ok: true, value: text };
    } catch (err) {
      // A timeout is a 504 so the chain treats it as "try the next model".
      const timedOut = (err as { name?: string })?.name === 'TimeoutError';
      return { ok: false, status: timedOut ? 504 : 502, errorText: String(err).slice(0, 200) };
    }
  });

  const left = budgetSummary(budget.count);
  if (!result.ok) {
    // errorText has already been scrubbed of every key by the key pool.
    console.error('Gemini call failed after trying all keys:', result.status, result.errorText);
    const clientMsg = result.status === 429
      ? 'Đã hết lượt dùng AI hôm nay, vui lòng thử lại sau.'
      : 'Gemini request failed';
    return jsonResponse({ error: clientMsg, budget: left }, result.status === 429 ? 429 : 502);
  }

  let text = result.value;
  if (mode === 'tutor.practice') {
    // Only well-formed questions reach the learner (and the cache).
    let items: unknown[] = [];
    try { items = validatePracticeItems(JSON.parse(text)); } catch { items = []; }
    if (!items.length) return jsonResponse({ error: PRACTICE_FAILED_MESSAGE, reason: 'invalid-output', budget: left }, 502);
    text = JSON.stringify({ items });
  }
  if (cacheKey) await storeCachedExplanation(service, cacheKey, mode, text);
  return jsonResponse({ text, budget: left });
});
