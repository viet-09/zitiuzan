// supabase/functions/lesson-review-quiz/index.ts
// The "Ôn lại" set for one lesson: extra JLPT-N2-style practice written from
// that lesson's own material, on top of the questions printed in the book.
//
// POST /functions/v1/lesson-review-quiz
// Body: { lesson_id: "g1d1", content: {...}, existing_prompts: ["…"], refresh?: true }
// `content` and `existing_prompts` are only used as a fallback, and a set
// generated from them is returned to the caller without being stored — see
// fetchLessonCorpus. A published set is shaped by the server's copy of the
// book alone.
// Response: { lessonId, questions: [{prompt, options, answerIndex, note}], cached,
//             refreshAvailable?: false }
//
// `refresh` replaces the set every learner sees, so it is limited per lesson,
// across all learners, by a cooldown stored in the database
// (claim_lesson_review_refresh; LESSON_REVIEW_REFRESH_COOLDOWN_MINUTES,
// default 6 h). A refresh inside the cooldown gets the current set back with
// `refreshAvailable: false`.
//
// The result is stored in public.lesson_review_quiz, which is shared by every
// learner rather than cached per user. That is the whole point: the questions
// belong to the lesson, and the Gemini free tier is a couple of dozen calls a
// day — per-user caching would multiply one lesson into one call per learner.
// Clients cannot write that table; this function does, with the service role.
//
// Auth: Supabase verifies the Authorization JWT automatically. Anonymous → 401.
// Secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
//          (auto-injected), GEMINI_API_KEYS — see _shared/gemini-key-pool.ts.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.0';
import { hasGeminiKeys, withGeminiModelFallback } from '../_shared/gemini-key-pool.ts';
import {
  MIN_QUESTIONS,
  bookPrompts,
  promptsForGeneration,
  refreshCooldownSeconds,
  sanitiseQuestions,
  targetQuestionCount,
} from '../_shared/lesson-review-rules.js';
import { REQUEST_TIMEOUT_MS, generateContentUrl, geminiHeaders, textFromResponse } from '../_shared/gemini-models.js';
import { chargeAiBudget, configuredGlobalDailyCap } from '../_shared/ai-budget.js';
import { readJsonBody } from '../_shared/proxy-request.js';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Promise<Response> | Response): void;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
// Empty unless an operator pins one; the shared chain supplies the rest.
const GEMINI_MODEL = Deno.env.get('GEMINI_MODEL') ?? '';
const AI_GLOBAL_DAILY_CALLS = configuredGlobalDailyCap();
const REFRESH_COOLDOWN_SECONDS = refreshCooldownSeconds(Deno.env.get('LESSON_REVIEW_REFRESH_COOLDOWN_MINUTES'));

const COOLDOWN_MS = 20_000;
const lastCallByUser = new Map<string, number>();

// Where the deployed book content lives, so the corpus the model studies from
// can come from the server instead of the request. Left unset in most
// environments: the function then still generates for the caller, it just
// refuses to publish the result to the table every learner reads.
const CORPUS_BASE_URL = (Deno.env.get('LESSON_CORPUS_BASE_URL') ?? '').replace(/\/$/, '');

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

/**
 * The lesson corpus, fetched from the deployed book data. A request body must
 * never be able to choose what the model studies from: the result is written
 * to a table every learner reads, so a crafted corpus would seed the shared
 * practice set with whatever answers its author wanted.
 */
async function fetchLessonCorpus(lessonId: string): Promise<{ corpus: string; prompts: string[] } | null> {
  if (!CORPUS_BASE_URL) return null;
  try {
    const res = await fetch(`${CORPUS_BASE_URL}/data/book/manifest.json`, { signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return null;
    const manifest = await res.json();
    const categories = (manifest?.categories ?? {}) as Record<string, { lessonIds?: unknown }>;
    const entry = Object.entries(categories).find(([, value]) => (
      Array.isArray(value?.lessonIds) && value.lessonIds.includes(lessonId)
    ));
    if (!entry) return null;
    const bookRes = await fetch(`${CORPUS_BASE_URL}/data/book/${encodeURIComponent(entry[1].file ?? `${entry[0]}.json`)}`, { signal: AbortSignal.timeout(8_000) });
    if (!bookRes.ok) return null;
    const book = await bookRes.json();
    const lesson = book?.[lessonId];
    return lesson ? { corpus: JSON.stringify(lesson), prompts: bookPrompts(lesson) } : null;
  } catch {
    return null;
  }
}

function buildPrompt(content: string, existing: string[], want: number): string {
  return [
    'Bạn là người ra đề JLPT N2. Dựa HOÀN TOÀN vào nội dung bài học dưới đây,',
    `hãy viết ${want} câu luyện tập trắc nghiệm mới theo đúng văn phong và định dạng đề thi JLPT N2 chính thức.`,
    '',
    'Quy tắc bắt buộc:',
    '- Mỗi câu có 3 hoặc 4 lựa chọn, đúng một đáp án đúng.',
    '- Câu hỏi và lựa chọn viết bằng tiếng Nhật, đúng trình độ N2.',
    '- Chú thích furigana cho kanji theo cú pháp {漢字|かんじ}.',
    '- TUYỆT ĐỐI không lặp lại, không diễn đạt lại các câu đã có ở phần "Câu đã có".',
    '- Các phương án sai phải hợp lý (cùng loại từ, cùng cấu trúc), không đánh đố vô lý.',
    '- "note" là giải thích ngắn bằng tiếng Việt vì sao đáp án đúng (dưới 200 ký tự).',
    '',
    'Trả về JSON thuần theo schema, không kèm markdown.',
    '',
    '### Nội dung bài học',
    content.slice(0, 12000),
    '',
    '### Câu đã có (không được trùng)',
    existing.slice(0, 60).map((line, index) => `${index + 1}. ${line}`).join('\n') || '(chưa có)',
  ].join('\n');
}

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          prompt: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
          answerIndex: { type: 'integer' },
          note: { type: 'string' },
        },
        required: ['prompt', 'options', 'answerIndex'],
      },
    },
  },
  required: ['questions'],
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
    return jsonResponse({ error: 'Server misconfigured: missing secrets' }, 500);
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return jsonResponse({ error: 'Missing bearer token' }, 401);

  const scoped = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: userErr } = await scoped.auth.getUser();
  if (userErr || !user) return jsonResponse({ error: 'Invalid session' }, 401);

  // A lesson digest is ~15k characters; anything far beyond is not the app.
  const body = await readJsonBody(req, 200_000);
  if (!body.ok) return jsonResponse({ error: body.error }, body.status);
  const raw = (body.value && typeof body.value === 'object' ? body.value : {}) as {
    lesson_id?: unknown; content?: unknown; existing_prompts?: unknown; refresh?: unknown;
  };

  const lessonId = typeof raw.lesson_id === 'string' ? raw.lesson_id.trim() : '';
  if (!/^[a-z0-9_-]{1,64}$/i.test(lessonId)) return jsonResponse({ error: 'Bad lesson id' }, 400);

  const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Shared cache first: the overwhelming majority of requests end here, which
  // is what keeps this affordable on the free tier. `refresh` is the learner
  // asking for a different set, so it skips the read — but it pays both the
  // per-learner cooldown and the per-lesson one below, because it spends real
  // quota and replaces what everyone else studies.
  const refresh = raw.refresh === true;
  const { data: cached } = await service
    .from('lesson_review_quiz')
    .select('questions')
    .eq('lesson_id', lessonId)
    .maybeSingle();
  const previous = Array.isArray(cached?.questions) ? cached.questions : [];
  if (!refresh && previous.length) {
    return jsonResponse({ lessonId, questions: previous, cached: true });
  }

  if (!hasGeminiKeys()) return jsonResponse({ error: 'Server misconfigured: missing Gemini key' }, 500);

  // Only generation is rate limited; a cache hit above never gets this far.
  const last = lastCallByUser.get(user.id) ?? 0;
  if (Date.now() - last < COOLDOWN_MS) {
    return jsonResponse({ error: 'Cooldown active', retryInSeconds: Math.ceil((COOLDOWN_MS - (Date.now() - last)) / 1000) }, 429);
  }
  lastCallByUser.set(user.id, Date.now());

  // Trusted corpus first. Without one the generator still runs for the caller
  // who asked, but its output is not published to the shared table — see the
  // `publish` flag where the row is written.
  const server = await fetchLessonCorpus(lessonId);
  const publish = server !== null;
  const content = server?.corpus
    ?? (typeof raw.content === 'string' ? raw.content : JSON.stringify(raw.content ?? ''));
  if (content.trim().length < 40) return jsonResponse({ error: 'Lesson content is empty' }, 400);

  // Replacing a set every learner already has is limited per lesson, across
  // all learners, by a cooldown kept in the database (an isolate's memory
  // would forget it on every cold start). Inside the window the caller simply
  // gets the current set back — no error, nothing spent.
  const replacesShared = publish && refresh && previous.length > 0;
  if (replacesShared) {
    const { data: ready, error: readyErr } = await service.rpc('claim_lesson_review_refresh', {
      p_lesson_id: lessonId, p_cooldown_seconds: REFRESH_COOLDOWN_SECONDS, p_dry_run: true,
    });
    if (readyErr || ready !== true) {
      if (readyErr) console.error('claim_lesson_review_refresh (dry run) failed:', readyErr.message);
      return jsonResponse({ lessonId, questions: previous, cached: true, refreshAvailable: false });
    }
  }

  // Charged only once the request is known to reach Gemini. Fails closed.
  const budget = await chargeAiBudget(service, user.id, { globalMax: AI_GLOBAL_DAILY_CALLS });
  if (!budget.ok) return jsonResponse({ error: budget.message, reason: budget.reason }, budget.status);

  if (replacesShared) {
    // The atomic claim: of two refreshes that both passed the dry run, one wins.
    const { data: claimed, error: claimErr } = await service.rpc('claim_lesson_review_refresh', {
      p_lesson_id: lessonId, p_cooldown_seconds: REFRESH_COOLDOWN_SECONDS,
    });
    if (claimErr || claimed !== true) {
      if (claimErr) console.error('claim_lesson_review_refresh failed:', claimErr.message);
      return jsonResponse({ lessonId, questions: previous, cached: true, refreshAvailable: false });
    }
  }

  // A refresh has to differ from the set being replaced as well, or "làm mới"
  // hands back the same questions in a new order. When the result is
  // published, the client's list is ignored: the server's book decides.
  const previousPrompts = previous
    .map((question: unknown) => (question && typeof question === 'object' ? String((question as { prompt?: unknown }).prompt ?? '') : ''))
    .filter(Boolean);
  const { fromBook, existing } = promptsForGeneration({
    publish,
    serverPrompts: server?.prompts ?? [],
    clientPrompts: raw.existing_prompts,
    previousPrompts,
  });

  const want = targetQuestionCount(fromBook.length);
  const prompt = buildPrompt(content, existing, want);

  let usedModel = '';
  const attempt = await withGeminiModelFallback<ReturnType<typeof sanitiseQuestions>>(GEMINI_MODEL, async (model, key) => {
    usedModel = model;
    try {
      // The key rides in the x-goog-api-key header, never in the URL.
      const res = await fetch(generateContentUrl(model), {
        method: 'POST',
        headers: geminiHeaders(key),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: RESPONSE_SCHEMA,
            temperature: 0.7,
          },
        }),
      });
      if (!res.ok) {
        return { ok: false, status: res.status, errorText: (await res.text().catch(() => '')).slice(0, 200) };
      }
      const text = textFromResponse(await res.json());
      const parsed = JSON.parse(text.replace(/```json|```/g, '').trim());
      const questions = sanitiseQuestions(parsed?.questions, existing);
      // Fewer than the floor means the model mostly repeated the book; storing
      // that would freeze a bad set in the shared cache for everyone.
      if (questions.length < MIN_QUESTIONS) {
        return { ok: false, status: 502, errorText: `only ${questions.length} usable questions` };
      }
      return { ok: true, value: questions };
    } catch (err) {
      return { ok: false, status: 502, errorText: String(err).slice(0, 200) };
    }
  });

  if (!attempt.ok) {
    console.error('lesson-review-quiz generation failed:', attempt.status, attempt.errorText);
    return jsonResponse({ error: 'Chưa tạo được phần ôn lại, thử lại sau.' }, 502);
  }

  if (publish) {
    const { error: writeErr } = await service
      .from('lesson_review_quiz')
      // created_at moves with every write: it is when the set everyone sees
      // was last replaced, which the refresh cooldown reads.
      .upsert({ lesson_id: lessonId, questions: attempt.value, model: usedModel, created_at: new Date().toISOString() });
    // A failed write only costs the next reader one more generation.
    if (writeErr) console.error('lesson-review-quiz cache write failed:', writeErr.message);
  }

  return jsonResponse({ lessonId, questions: attempt.value, cached: false });
});
