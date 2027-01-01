// supabase/functions/exam-check/index.ts
// v57 "chế độ luyện": grades ONE answered question of a mock exam the moment the
// learner asks to see it, so practice mode can show the answer after each
// question. Nothing is recorded as an attempt; the whole sitting is still graded
// and stored by exam-review when it is handed in. v60: a check also marks the
// learner's open real sittings of the exam (mark_exam_sittings_checked), so a sheet
// handed in as "real" after peeking is stored as practice.
//
// The key of a question goes back only for a question the learner has answered
// (a valid selectedIndex), the same rule exam-review applies to a whole sheet:
// a blank question reveals nothing. Each check spends one of the learner's
// EXAM_CHECKS_PER_DAY checks for the Tokyo day (consume_exam_checks, from
// 20261220090000_exam_scoring.sql); without that RPC the function fails closed
// with 503 and the app keeps answers hidden until the sitting is handed in.
//
// POST /functions/v1/exam-check
// Body: { level: "N2", sitting: "2019-12", section, part, number, selectedIndex }
// Response: { check: { question_id, gradable: true, is_correct, correct_index, remaining,
//             explanation? } } — v111: the authored explanation of an answered
//             question, right or wrong; reference_note only as a legacy
//             fallback for a wrong answer with no authored explanation.
//        or { check: { question_id, gradable: false } } for a question with no key.
//
// Auth: Supabase verifies the Authorization JWT automatically. Anonymous → 401.
// Secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (auto-injected).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.0';
import { EXAM_CHECKS_PER_DAY } from '../_shared/exam-rules.js';
import { guardRequest, jsonResponse as respondJson } from '../_shared/http.js';
import { readJsonBody } from '../_shared/proxy-request.js';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Promise<Response> | Response): void;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

function findQuestion(content: Record<string, unknown>, section: string, part: string, number: number) {
  const sections = Array.isArray(content?.sections) ? content.sections : [];
  for (const s of sections as Array<Record<string, unknown>>) {
    if (String(s?.id ?? '') !== section) continue;
    for (const p of (Array.isArray(s.parts) ? s.parts : []) as Array<Record<string, unknown>>) {
      if (String(p?.part ?? '') !== part) continue;
      for (const q of (Array.isArray(p.questions) ? p.questions : []) as Array<Record<string, unknown>>) {
        if (Number(q?.number) === number) return q;
      }
    }
  }
  return null;
}

Deno.serve(async (req) => {
  // CORS for the app's own origins only, POST only (_shared/http.js).
  const refused = guardRequest(req);
  if (refused) return refused;
  const jsonResponse = (body: unknown, status = 200) => respondJson(req, body, status);

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
    return jsonResponse({ error: 'Server misconfigured: missing secrets' }, 500);
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return jsonResponse({ error: 'Missing bearer token' }, 401);

  const authedClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: userErr } = await authedClient.auth.getUser();
  if (userErr || !user) return jsonResponse({ error: 'Invalid session' }, 401);

  const body = await readJsonBody(req, 2_000);
  if (!body.ok) return jsonResponse({ error: body.error }, body.status);
  const raw = body.value as Record<string, unknown>;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return jsonResponse({ error: 'Body must be a JSON object' }, 400);

  const level = typeof raw.level === 'string' ? raw.level.slice(0, 8) : '';
  const sitting = typeof raw.sitting === 'string' ? raw.sitting.slice(0, 16) : '';
  const section = typeof raw.section === 'string' ? raw.section.slice(0, 32) : '';
  const part = typeof raw.part === 'string' ? raw.part.slice(0, 32) : '';
  const number = Number(raw.number);
  const selectedIndex = Number.isInteger(raw.selectedIndex) ? Number(raw.selectedIndex) : -1;
  if (!level || !sitting || !section || !part || !Number.isSafeInteger(number)) {
    return jsonResponse({ error: 'level, sitting, section, part and number are required' }, 400);
  }
  // Only an answered question is graded: a blank one would hand out its key for free.
  if (selectedIndex < 0) return jsonResponse({ error: 'Chọn một đáp án trước khi xem kết quả.' }, 400);

  const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: examRow, error: examErr } = await serviceClient
    .from('exam_content')
    .select('content')
    .eq('jlpt_level', level)
    .eq('sitting', sitting)
    .maybeSingle();
  if (examErr) return jsonResponse({ error: 'Failed to load exam' }, 500);
  if (!examRow) return jsonResponse({ error: 'Exam not found' }, 404);

  const question = findQuestion(examRow.content as Record<string, unknown>, section, part, number);
  if (!question) return jsonResponse({ error: 'Question not found' }, 404);
  const options = Array.isArray(question.options) ? question.options : [];
  if (selectedIndex >= options.length) return jsonResponse({ error: 'selectedIndex is out of range' }, 400);
  const questionId = `${section}:${part}:${number}`;
  const answerIndex = typeof question.answerIndex === 'number' ? question.answerIndex : -1;
  // A question whose key was never extracted is not graded anywhere (exam-review skips it too).
  if (!Number.isInteger(answerIndex) || answerIndex < 0 || answerIndex >= options.length) {
    return jsonResponse({ check: { question_id: questionId, gradable: false } });
  }

  // Durable daily allowance; fails closed when it cannot be checked.
  let used: number | null = null;
  try {
    const { data, error } = await serviceClient.rpc('consume_exam_checks', { p_user_id: user.id, p_max: EXAM_CHECKS_PER_DAY });
    if (!error && typeof data === 'number') used = data;
  } catch { /* reported below */ }
  if (used === null) {
    return jsonResponse({ error: 'Chưa xem được đáp án lúc này. Đáp án sẽ hiện khi bạn nộp bài.', reason: 'unavailable' }, 503);
  }
  if (used < 0) {
    return jsonResponse({ error: `Hôm nay bạn đã xem đáp án ${EXAM_CHECKS_PER_DAY} lần. Làm tiếp, đáp án sẽ hiện khi nộp bài.`, reason: 'limit' }, 429);
  }

  // v60: an answer shown while a real sitting of this exam is open makes that sitting
  // practice (exam-review reads it). Best effort: without the migration nothing is marked.
  try {
    await serviceClient.rpc('mark_exam_sittings_checked', { p_user_id: user.id, p_level: level, p_sitting: sitting });
  } catch { /* v59 database */ }

  const isCorrect = selectedIndex === answerIndex;
  return jsonResponse({
    check: {
      question_id: questionId,
      gradable: true,
      is_correct: isCorrect,
      correct_index: answerIndex,
      remaining: Math.max(0, EXAM_CHECKS_PER_DAY - used),
      // v111: authored explanation goes out for an answered question, right
      // or wrong (quota and sitting-seen above still gate it);
      // sanitizeExamContent still strips it before answering. The raw
      // reference note is only a legacy fallback when there is no authored
      // text and the answer was wrong — new clients never render it.
      ...(typeof question.explanation === 'string' && question.explanation.trim()
        ? { explanation: question.explanation.trim().slice(0, 1200) } : {}),
      ...(!isCorrect && !(typeof question.explanation === 'string' && question.explanation.trim())
        && typeof question.referenceNote === 'string' && question.referenceNote.trim()
        ? { reference_note: question.referenceNote.slice(0, 600) } : {}),
    },
  });
});
