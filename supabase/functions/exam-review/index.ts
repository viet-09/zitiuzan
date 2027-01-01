// supabase/functions/exam-review/index.ts
// Grades a submitted mock-exam attempt INSTANTLY against exam_content's
// stored answer key and persists the attempt — no Gemini call on the
// critical submit path, so the score always comes back immediately. The
// optional AI explanation/weakness-diagnosis/retest is a separate opt-in
// step — see exam-review-explain — triggered only if the user asks to see
// details, never generated eagerly here.
//
// A client can never supply its own score — grading happens here, server
// side, against exam_content (no client select/insert policy — see
// supabase/schema.sql §11-12; service-role bypasses RLS).
//
// POST /functions/v1/exam-review
// Body: { level: "N2", sitting: "2019-12",
//          answers: [{ section, part, number, selectedIndex }],
//          mode?: "real" | "practice",            (v57; default "real")
//          section_ms?: { vocab_grammar, reading, listening },  (v57; time spent, informational)
//          sitting_id?: uuid }                    (v60; the id exam-fetch issued for a real sitting;
//                                                  v86: a practice sheet's own, made on the device)
// Response: { session_id, timestamp, jlpt_level, source_file, score, detailed_review,
//             estimate, mode, section_ms, mode_note? }
//   v60: "real" is stored only for a sitting exam-fetch started for this learner and exam
//   and no answer was shown during (exam_sitting_verdict); otherwise "practice", with
//   mode_note saying why. Without 20261221090000_exam_sittings the client's mode stands.
//   The attempt is stored under the sitting's id, so the same hand-in sent again (its answer
//   was lost on the way) gets that attempt back instead of a second one.
//   estimate (v57) is the JLPT-style 0–60 / 0–180 estimate computed HERE from the
//   graded answers (_shared/exam-score.js) and stored with the attempt; the client
//   never supplies it. Questions may carry `weight` (or their part) in exam_content.
//   detailed_review rows carry the authored explanation (v111) for answered
//   questions, right or wrong, and '' for blank ones; remediation_rule stays
//   empty until exam-review-explain fills it in. Each row also carries
//   `answered`.
//
// A submission with no answers at all (a timed-out blank sheet) is graded as
// all-unanswered rather than refused. Attempts are capped per learner by the
// exam_attempts_rate_limit trigger (20 per rolling 24 h) — answered here as 429.
//
// Auth: Supabase verifies the Authorization JWT automatically. Anonymous → 401.
// Secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (auto-injected).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.0';
import { MODE_NOTES, UNANSWERED_LABEL, attemptForClient, cleanSittingId, storedExamMode } from '../_shared/exam-rules.js';
import { cleanSectionMs, questionWeight, scaledEstimate } from '../_shared/exam-score.js';
import { guardRequest, jsonResponse as respondJson } from '../_shared/http.js';
import { readJsonBody } from '../_shared/proxy-request.js';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Promise<Response> | Response): void;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

interface Question {
  section: string;
  part: string;
  number: number;
  options: string[];
  answerIndex: number;
  weight: number;
  explanation: string;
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
          options: Array.isArray(q.options) ? q.options.map(String) : [],
          answerIndex: typeof q.answerIndex === 'number' ? q.answerIndex : -1,
          weight: questionWeight(q, part),
          explanation: typeof q.explanation === 'string' ? q.explanation : '',
        });
      }
    }
  }
  return out;
}

function questionId(q: { section: string; part: string; number: number }): string {
  return `${q.section}:${q.part}:${q.number}`;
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
  if (!authHeader.startsWith('Bearer ')) {
    return jsonResponse({ error: 'Missing bearer token' }, 401);
  }

  const authedClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: userErr } = await authedClient.auth.getUser();
  if (userErr || !user) return jsonResponse({ error: 'Invalid session' }, 401);

  // 200 answers of a section id, a part label, a number and an index are a
  // few KB; the cap refuses anything far larger before it is parsed.
  const body = await readJsonBody(req, 64_000);
  if (!body.ok) return jsonResponse({ error: body.error }, body.status);
  const raw = body.value as { level?: unknown; sitting?: unknown; answers?: unknown };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return jsonResponse({ error: 'Body must be a JSON object' }, 400);
  }

  const level = typeof raw.level === 'string' ? raw.level.slice(0, 8) : '';
  const sitting = typeof raw.sitting === 'string' ? raw.sitting.slice(0, 16) : '';
  if (!level || !sitting) return jsonResponse({ error: 'level and sitting are required' }, 400);
  // Missing or empty answers are a blank sheet — the timer ran out before the
  // learner chose anything — and grade as all-unanswered.
  if (raw.answers !== undefined && raw.answers !== null && !Array.isArray(raw.answers)) {
    return jsonResponse({ error: 'answers must be an array' }, 400);
  }
  const submitted = Array.isArray(raw.answers) ? raw.answers : [];
  // Informational, and only what the learner says about their own sitting: which mode
  // they took it in and how long each section took. Neither changes the grade.
  const claimedMode = (raw as { mode?: unknown }).mode === 'practice' ? 'practice' : 'real';
  const sittingId = cleanSittingId((raw as { sitting_id?: unknown }).sitting_id);
  const sectionMs = cleanSectionMs((raw as { section_ms?: unknown }).section_ms);
  if (submitted.length > 200) {
    return jsonResponse({ error: 'answers must have at most 200 entries' }, 400);
  }

  const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  /** The answer to a hand-in already stored under its sitting's id, or null. */
  const storedAnswer = async () => {
    if (!sittingId) return null;
    const { data: stored } = await serviceClient.from('exam_attempts').select('*').eq('id', sittingId).eq('user_id', user.id).maybeSingle();
    return stored && jsonResponse({ ...attemptForClient(stored), ...(claimedMode === 'real' && stored.mode === 'practice' ? { mode_note: MODE_NOTES.again } : {}) });
  };
  const again = await storedAnswer();
  if (again) return again;

  const { data: examRow, error: examErr } = await serviceClient
    .from('exam_content')
    .select('content')
    .eq('jlpt_level', level)
    .eq('sitting', sitting)
    .maybeSingle();
  if (examErr) return jsonResponse({ error: 'Failed to load exam' }, 500);
  if (!examRow) return jsonResponse({ error: 'Exam not found' }, 404);

  const questions = flattenQuestions(examRow.content as Record<string, unknown>);
  const byId = new Map(questions.map((q) => [questionId(q), q]));
  if (!questions.length || byId.size !== questions.length) {
    return jsonResponse({ error: 'Đề thiếu câu hỏi hoặc có số câu trùng. Vui lòng chọn đề khác.' }, 422);
  }

  // Grade server-side. Unknown/duplicate question ids in the submission are
  // ignored; missing questions count as unanswered (wrong).
  const answered = new Map<string, number>();
  for (const entry of submitted as Array<Record<string, unknown>>) {
    if (!entry || typeof entry !== 'object') continue;
    const section = String(entry.section ?? '');
    const part = String(entry.part ?? '');
    const number = Number(entry.number);
    const selectedIndex = Number.isInteger(entry.selectedIndex) ? Number(entry.selectedIndex) : -1;
    const id = questionId({ section, part, number });
    const question = byId.get(id);
    if (question && !answered.has(id) && selectedIndex >= 0 && selectedIndex < question.options.length) {
      answered.set(id, selectedIndex);
    }
  }

  const detailedReview: Array<Record<string, unknown>> = [];
  const sectionTotals = new Map<string, { correct: number; total: number }>();
  // The same totals in points (questionWeight), for the JLPT-style estimate.
  const sectionPoints = new Map<string, { correct: number; total: number }>();
  let weighted = false;

  for (const q of questions) {
    // A question can carry answerIndex === -1 (or out of range) when its
    // answer key was never successfully extracted — a data gap, not a real
    // "no answer" state. It must never be graded: counting it would let an
    // unanswered submission (selectedIndex also -1) score as "correct" by
    // pure coincidence, and there's no fair way to judge it either way since
    // the true answer is unknown. Excluded from numerator and denominator.
    if (!Number.isInteger(q.answerIndex) || q.answerIndex < 0 || q.answerIndex >= q.options.length) continue;

    const id = questionId(q);
    const selectedIndex = answered.has(id) ? answered.get(id)! : -1;
    const isCorrect = selectedIndex === q.answerIndex;
    const bucket = sectionTotals.get(q.section) ?? { correct: 0, total: 0 };
    bucket.total += 1;
    if (isCorrect) bucket.correct += 1;
    sectionTotals.set(q.section, bucket);
    const points = sectionPoints.get(q.section) ?? { correct: 0, total: 0 };
    points.total += q.weight;
    if (isCorrect) points.correct += q.weight;
    sectionPoints.set(q.section, points);
    if (q.weight !== 1) weighted = true;

    const wasAnswered = selectedIndex >= 0 && selectedIndex < q.options.length;
    const userAnswerText = wasAnswered ? q.options[selectedIndex] : UNANSWERED_LABEL;
    // The key only goes out for a question the learner answered wrong.
    // Returning it for every question turned a single throwaway submission
    // into a full answer key: post one answer, read all 200.
    const revealedAnswer = !isCorrect && selectedIndex >= 0 ? q.options[q.answerIndex] ?? '' : '';

    detailedReview.push({
      question_id: id,
      user_answer: userAnswerText,
      correct_answer: revealedAnswer,
      is_correct: isCorrect,
      answered: wasAnswered,
      // v111: authored explanation for an answered question, right or
      // wrong (capped like exam-check); a blank one reveals nothing, in
      // the response and in the stored row alike (history reads it back).
      explanation: wasAnswered ? q.explanation.trim().slice(0, 1200) : '',
      remediation_rule: '',
    });
  }

  const gradedTotal = detailedReview.length;
  const totalCorrect = detailedReview.filter((r) => r.is_correct).length;
  const scorePercentage = gradedTotal > 0 ? Math.round((totalCorrect / gradedTotal) * 1000) / 10 : 0;

  const estimate = scaledEstimate(Object.fromEntries(sectionPoints.entries()), { method: weighted ? 'weighted' : 'proportional' });

  const attempt = {
    user_id: user.id,
    jlpt_level: level,
    source_file: sitting,
    score: {
      total: totalCorrect,
      max: gradedTotal,
      percentage: `${scorePercentage}%`,
      bySection: Object.fromEntries(
        Array.from(sectionTotals.entries()).map(([id, v]) => [id, { correct: v.correct, total: v.total }]),
      ),
    },
    weakness_tags: [],
    detailed_review: detailedReview,
    retest_generated: false,
    retest_questions: null,
  };

  // v60: a real hand-in needs a clean sitting this server started (null: no sitting record).
  let verdict: string | null = null;
  if (claimedMode === 'real') {
    try {
      const { data: found, error: verdictErr } = await serviceClient.rpc('exam_sitting_verdict', { p_user_id: user.id, p_id: sittingId, p_level: level, p_sitting: sitting });
      if (!verdictErr && typeof found === 'string') verdict = found;
    } catch { /* v59 database: the client's mode stands */ }
  }
  const { mode, note } = storedExamMode(claimedMode, verdict as 'clean' | 'checked' | 'unknown' | null);
  // Stored as real, it takes only an id this server issued to this learner. One stored as practice
  // keeps the id it came with: that proves nothing, it only lets the same hand-in be recognised.
  if (sittingId && (mode === 'practice' || verdict === 'clean')) Object.assign(attempt, { id: sittingId });
  const v57Columns = { estimate, mode, section_ms: sectionMs };
  let { data: inserted, error: insertErr } = await serviceClient
    .from('exam_attempts')
    .insert({ ...attempt, ...v57Columns })
    .select('id, created_at')
    .single();
  // A database without 20261220090000_exam_scoring has none of the v57 columns: the
  // attempt is still recorded (the estimate still goes back to the learner below).
  if (insertErr && isMissingColumn(insertErr)) {
    ({ data: inserted, error: insertErr } = await serviceClient
      .from('exam_attempts')
      .insert(attempt)
      .select('id, created_at')
      .single());
  }
  if (insertErr) {
    // The same hand-in sent twice at once: the other request has just stored it.
    const twin = insertErr.code === '23505' ? await storedAnswer() : null;
    if (twin) return twin;
    if (String(insertErr.message ?? '').includes('exam_attempt_rate_limited')) {
      return jsonResponse({ error: 'Bạn đã nộp quá nhiều bài thi trong 24 giờ qua. Vui lòng thử lại sau.' }, 429);
    }
    console.error('exam_attempts insert failed:', insertErr);
    return jsonResponse({ error: 'Failed to save attempt' }, 500);
  }

  // The id is spent: it cannot make a second hand-in real.
  if (claimedMode === 'real' && sittingId) {
    try {
      await serviceClient.rpc('close_exam_sitting', { p_user_id: user.id, p_id: sittingId });
    } catch { /* best effort */ }
  }

  return jsonResponse({
    session_id: inserted.id,
    timestamp: inserted.created_at,
    jlpt_level: level,
    source_file: sitting,
    score: attempt.score,
    weakness_tags: [],
    detailed_review: detailedReview,
    retest_generated: false,
    retest_questions: null,
    estimate,
    mode,
    section_ms: sectionMs,
    ...(note ? { mode_note: MODE_NOTES[note as keyof typeof MODE_NOTES] } : {}),
  });
});

/** PostgREST's answer when a column the insert names does not exist (yet). */
function isMissingColumn(error: { code?: string; message?: string }): boolean {
  const message = String(error?.message ?? '');
  return error?.code === '42703' || error?.code === 'PGRST204'
    || (/column/i.test(message) && /(estimate|section_ms|mode)/.test(message));
}
