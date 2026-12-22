// supabase/functions/exam-review-explain/index.ts
// Optional, opt-in deep-dive for an already-graded exam attempt: AI-written
// per-question explanations, a weakness diagnosis, and a targeted retest
// quiz. Only called when the user actually clicks "Xem chi tiết" on the
// score screen — exam-review's submit path never calls Gemini itself, so
// the score always comes back instantly regardless of this step.
//
// POST /functions/v1/exam-review-explain
// Body: { attempt_id: "<uuid>" }
// Response: same shape as exam-review's, now with explanations/weakness_tags/
//   retest_questions filled in.
//
// Auth: Supabase verifies the Authorization JWT automatically. Anonymous → 401.
// Idempotent: if the attempt was already explained (or has nothing wrong to
// explain), returns the existing row without calling Gemini again. Explained but
// without its retest (that call failed), only the retest is made (v86).
//
// Only questions the learner ANSWERED and got wrong are explained, at most
// MAX_EXPLAINED_QUESTIONS of them and within MAX_EXPLAIN_PROMPT_CHARS of prompt
// (_shared/exam-rules.js). Blank questions used to count as wrong, so one
// answered question unlocked the key and an explanation for the whole sitting.
// Secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (auto-injected),
//          GEMINI_API_KEYS — comma-separated pool of keys (see
//          _shared/gemini-key-pool.ts; falls back to the single
//          GEMINI_API_KEY secret if unset).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.0';
import { hasGeminiKeys, withGeminiModelFallback } from '../_shared/gemini-key-pool.ts';
import { REQUEST_TIMEOUT_MS, generateContentUrl, geminiHeaders, textFromResponse } from '../_shared/gemini-models.js';
import { chargeAiBudget, configuredGlobalDailyCap } from '../_shared/ai-budget.js';
import { attemptForClient, buildExplainItems, rowsToExplain } from '../_shared/exam-rules.js';
import { guardRequest, jsonResponse as respondJson } from '../_shared/http.js';
import { readJsonBody } from '../_shared/proxy-request.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

const COOLDOWN_MS = 15_000;
const lastCallByUser = new Map<string, number>();

interface Question {
  section: string;
  part: string;
  number: number;
  prompt: string;
  options: string[];
  answerIndex: number;
  referenceNote: string;
}

function flattenQuestions(content: Record<string, unknown>): Question[] {
  const out: Question[] = [];
  const sections = Array.isArray(content.sections) ? content.sections : [];
  for (const section of sections as Array<Record<string, unknown>>) {
    const sectionId = String(section.id ?? '');
    const parts = Array.isArray(section.parts) ? section.parts : [];
    for (const part of parts as Array<Record<string, unknown>>) {
      const partLabel = String(part.part ?? '');
      const questions = Array.isArray(part.questions) ? part.questions : [];
      for (const q of questions as Array<Record<string, unknown>>) {
        out.push({
          section: sectionId,
          part: partLabel,
          number: Number(q.number),
          prompt: String(q.prompt ?? ''),
          options: Array.isArray(q.options) ? q.options.map(String) : [],
          answerIndex: Number(q.answerIndex),
          referenceNote: String(q.referenceNote ?? ''),
        });
      }
    }
  }
  return out;
}

function questionId(q: { section: string; part: string; number: number }): string {
  return `${q.section}:${q.part}:${q.number}`;
}

async function callGemini(systemInstruction: string, prompt: string, schema: Record<string, unknown>) {
  const attempt = await withGeminiModelFallback<unknown>(GEMINI_MODEL, async (model, key) => {
    let res: Response;
    try {
      // The key rides in the x-goog-api-key header, never in the URL.
      res = await fetch(generateContentUrl(model), {
        method: 'POST',
        headers: geminiHeaders(key),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.3, responseMimeType: 'application/json', responseSchema: schema },
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      const timedOut = (err as { name?: string })?.name === 'TimeoutError';
      return { ok: false, status: timedOut ? 504 : 502, errorText: String(err).slice(0, 200) };
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      return { ok: false, status: res.status, errorText: detail.slice(0, 300) };
    }
    const json = await res.json();
    const text = textFromResponse(json);
    if (!text) return { ok: false, status: 502, errorText: 'Gemini returned no content' };
    try {
      return { ok: true, value: JSON.parse(text) };
    } catch (err) {
      return { ok: false, status: 502, errorText: `JSON parse failed: ${err}` };
    }
  });
  if (!attempt.ok) throw new Error(`Gemini HTTP ${attempt.status}: ${attempt.errorText}`);
  return attempt.value;
}

const REVIEW_SCHEMA = {
  type: 'OBJECT',
  properties: {
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          questionId: { type: 'STRING' },
          explanation: { type: 'STRING' },
          remediationRule: { type: 'STRING' },
        },
        required: ['questionId', 'explanation', 'remediationRule'],
      },
    },
    weaknessTags: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['items', 'weaknessTags'],
};

const RETEST_SCHEMA = {
  type: 'OBJECT',
  properties: {
    questions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          prompt: { type: 'STRING' },
          options: { type: 'ARRAY', items: { type: 'STRING' } },
          answerIndex: { type: 'INTEGER' },
          explanation: { type: 'STRING' },
        },
        required: ['prompt', 'options', 'answerIndex', 'explanation'],
      },
    },
  },
  required: ['questions'],
};

/** New questions on the learner's weak points, or none: the explanations stand without them. */
async function makeRetest(level: string, tags: string[], wrong: Array<Record<string, unknown>>): Promise<unknown[]> {
  try {
    const retestCount = Math.min(5, Math.max(3, wrong.length));
    const retestPrompt = [
      `Điểm yếu cần luyện: ${tags.join(', ') || '(xem câu sai dưới đây)'}`,
      'Câu sai gốc để tham khảo phong cách/độ khó (không lặp lại nguyên câu):',
      JSON.stringify(wrong.slice(0, 8).map((w) => ({ prompt: w.prompt, options: w.options }))),
    ].join('\n');
    const retestResult = await callGemini(
      `Bạn là người soạn đề JLPT ${level}. Soạn ${retestCount} câu hỏi trắc nghiệm MỚI (tiếng Nhật, 4 lựa chọn, đúng 1 đáp án) nhắm đúng vào các điểm yếu đã cho — không sao chép câu gốc. Mỗi câu có explanation ngắn bằng tiếng Việt giải thích đáp án đúng. Trả về JSON đúng schema.`,
      retestPrompt,
      RETEST_SCHEMA,
    );
    // A question without its right answer among four options cannot be graded: left out.
    return (Array.isArray(retestResult.questions) ? retestResult.questions : [])
      .filter((q: Record<string, unknown>) => typeof q?.prompt === 'string' && Array.isArray(q.options) && q.options.length === 4 && typeof q.options[q.answerIndex as number] === 'string')
      .slice(0, retestCount);
  } catch (err) {
    console.error('Retest generation failed:', err);
    return [];
  }
}

Deno.serve(async (req) => {
  // CORS for the app's own origins only, POST only (_shared/http.js).
  const refused = guardRequest(req);
  if (refused) return refused;
  const jsonResponse = (body: unknown, status = 200) => respondJson(req, body, status);

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY || !hasGeminiKeys()) {
    return jsonResponse({ error: 'Server misconfigured: missing secrets' }, 500);
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) {
    return jsonResponse({ error: 'Missing bearer token' }, 401);
  }

  const authedClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: userErr } = await authedClient.auth.getUser();
  if (userErr || !user) return jsonResponse({ error: 'Invalid session' }, 401);

  const body = await readJsonBody(req, 2_000);
  if (!body.ok) return jsonResponse({ error: body.error }, body.status);
  const raw = (body.value && typeof body.value === 'object' ? body.value : {}) as { attempt_id?: unknown };
  const attemptId = typeof raw.attempt_id === 'string' ? raw.attempt_id : '';
  if (!attemptId) return jsonResponse({ error: 'attempt_id is required' }, 400);
  // exam_attempts.id is a uuid; anything else would only reach the database as
  // a cast error.
  if (!UUID.test(attemptId)) return jsonResponse({ error: 'attempt_id must be a uuid' }, 400);

  // RLS ("exam attempts read self") scopes this to the caller's own attempt —
  // a stranger's attempt_id simply comes back empty, never someone else's data.
  const { data: attempt, error: attemptErr } = await authedClient
    .from('exam_attempts')
    // '*': the v57 columns (estimate, mode, section_ms) when the database has them,
    // without failing on one that does not yet.
    .select('*')
    .eq('id', attemptId)
    .maybeSingle();
  if (attemptErr) return jsonResponse({ error: 'Failed to load attempt' }, 500);
  if (!attempt) return jsonResponse({ error: 'Attempt not found' }, 404);

  const detailedReview = Array.isArray(attempt.detailed_review) ? attempt.detailed_review : [];
  // Answered AND wrong, in exam order, capped — never a blank question. A row
  // already sent to the model once (explain_attempted) is not sent again, so a
  // row the model skipped cannot make every later click call Gemini again.
  const pending = rowsToExplain(detailedReview)
    .filter((r: Record<string, unknown>) => !r.explanation && !r.explain_attempted);

  // Explained, but the retest never came (that call failed or was cut off): it is made by itself.
  const explained = rowsToExplain(detailedReview).filter((r: Record<string, unknown>) => r.explanation);
  const retestOnly = pending.length === 0 && explained.length > 0 && !attempt.retest_generated;

  // Nothing left to make — return as-is, no Gemini call.
  if (pending.length === 0 && !retestOnly) return jsonResponse(attemptForClient(attempt));

  const last = lastCallByUser.get(user.id) ?? 0;
  if (Date.now() - last < COOLDOWN_MS) {
    return jsonResponse({ error: 'Vừa nhờ AI xong, vui lòng đợi vài giây rồi thử lại.' }, 429);
  }
  lastCallByUser.set(user.id, Date.now());

  const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: examRow, error: examErr } = await serviceClient
    .from('exam_content')
    .select('content')
    .eq('jlpt_level', attempt.jlpt_level)
    .eq('sitting', attempt.source_file)
    .maybeSingle();
  if (examErr || !examRow) return jsonResponse({ error: 'Failed to load exam content' }, 500);

  const byId = new Map(flattenQuestions(examRow.content as Record<string, unknown>).map((q) => [questionId(q), q]));
  // Bounded in count and in characters; `explainedIds` is what made it in, and
  // the only rows the model's answer may write to. Rows that did not fit are
  // left pending for the next request, which sends the next batch.
  const { items: wrongForAi, ids: explainedIds, json: wrongJson } = buildExplainItems(retestOnly ? explained : pending, byId);
  if (wrongForAi.length === 0) return jsonResponse({ error: 'Không tìm thấy câu cần giải thích trong đề.' }, 422);

  // Durable per-learner + shared daily budget; fails closed. Charged only
  // once the request is known to reach Gemini.
  const budget = await chargeAiBudget(serviceClient, user.id, { globalMax: AI_GLOBAL_DAILY_CALLS });
  if (!budget.ok) return jsonResponse({ error: budget.message, reason: budget.reason }, budget.status);

  let weaknessTags: string[] = Array.isArray(attempt.weakness_tags) ? attempt.weakness_tags.map(String) : [];
  const save = async (patch: Record<string, unknown>) => {
    const { error } = await serviceClient.from('exam_attempts').update(patch).eq('id', attemptId);
    if (error) console.error('exam_attempts update failed:', error);
  };

  if (retestOnly) {
    const questions = await makeRetest(attempt.jlpt_level, weaknessTags, wrongForAi);
    if (!questions.length) return jsonResponse({ error: 'Chưa soạn được bài luyện tập củng cố, vui lòng thử lại sau.' }, 502);
    const made = { retest_generated: true, retest_questions: questions };
    await save(made);
    return jsonResponse(attemptForClient({ ...attempt, ...made }));
  }

  try {
    const reviewPrompt = [
      'Danh sách câu sai (JSON), mỗi câu có prompt/options/userAnswerText/correctAnswerText/referenceNote (referenceNote là ghi chú tham khảo gốc, có thể tiếng Trung — chỉ dùng để tra cứu, không copy nguyên văn):',
      wrongJson,
    ].join('\n');
    const reviewResult = await callGemini(
      'Bạn là gia sư JLPT. Với mỗi câu sai, giải thích bằng tiếng Việt: vì sao lựa chọn của người học sai (lỗi/hiểu nhầm thường gặp) và quy tắc ngữ pháp/từ vựng đúng cho đáp án chính xác, có ví dụ minh họa ngắn. Dùng referenceNote làm tài liệu tra cứu, diễn giải lại bằng tiếng Việt — không sao chép nguyên văn tiếng Trung. remediationRule là một câu ngắn nêu quy tắc cần nhớ. Cuối cùng, tổng hợp weaknessTags: danh sách ngắn (tiếng Việt) các điểm yếu kỹ thuật cốt lõi rút ra từ toàn bộ câu sai (ví dụ: "Nhầm lẫn thể bị động-sai khiến", "Nhầm trợ từ に và で"). Trả về JSON đúng schema.',
      reviewPrompt,
      REVIEW_SCHEMA,
    );
    const byQid = new Map((reviewResult.items ?? []).map((it: Record<string, unknown>) => [it.questionId, it]));
    for (const row of detailedReview) {
      // Only the rows that were actually sent; a hallucinated id for any other
      // question (a blank one included) is ignored.
      if (!explainedIds.has(String(row.question_id))) continue;
      row.explain_attempted = true;
      const aiItem = byQid.get(row.question_id) as Record<string, unknown> | undefined;
      if (aiItem) {
        row.explanation = String(aiItem.explanation ?? '').slice(0, 4000);
        row.remediation_rule = String(aiItem.remediationRule ?? '').slice(0, 1000);
      }
    }
    const freshTags = Array.isArray(reviewResult.weaknessTags)
      ? reviewResult.weaknessTags.map((tag: unknown) => String(tag).slice(0, 200))
      : [];
    // A later batch adds to what an earlier one diagnosed.
    weaknessTags = [...new Set([...weaknessTags, ...freshTags])].slice(0, 10);
  } catch (err) {
    console.error('AI review generation failed:', err);
    return jsonResponse({ error: 'Không thể tạo nhận xét AI lúc này, vui lòng thử lại.' }, 502);
  }

  // Saved before the second call: the runtime may cut that one off, and the learner has
  // already paid for these explanations.
  await save({ weakness_tags: weaknessTags, detailed_review: detailedReview });

  let retestQuestions = await makeRetest(attempt.jlpt_level, weaknessTags, wrongForAi);
  // A later batch whose retest failed keeps the one an earlier batch wrote.
  if (retestQuestions.length === 0 && Array.isArray(attempt.retest_questions)) {
    retestQuestions = attempt.retest_questions;
  }

  const retest = { retest_generated: retestQuestions.length > 0, retest_questions: retestQuestions.length > 0 ? retestQuestions : null };
  // One that failed writes nothing: it could wipe the retest another tab has just stored.
  if (retest.retest_generated) await save(retest);

  return jsonResponse(attemptForClient({ ...attempt, weakness_tags: weaknessTags, detailed_review: detailedReview, ...retest }));
});
