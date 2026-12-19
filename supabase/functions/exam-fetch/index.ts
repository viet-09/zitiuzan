// supabase/functions/exam-fetch/index.ts
// Serves mock-exam content to the client with answers stripped — the
// exam_content table has no client-facing RLS policy at all (see
// supabase/schema.sql §11), specifically so the answer key can never reach
// the browser before/during the test. This function is the only reader,
// using the service-role key, and responds only with an allowlist of fields
// (sanitizeExamContent) — never answerIndex/referenceNote or anything else.
//
// POST /functions/v1/exam-fetch
// Body: {} or {list:true}                    -> { exams: [{level, sitting}] }
// Body: { level: "N2", sitting: "2019-12" }  -> { level, sitting, sections: [...] } (no answers)
// Body: { level, sitting, start: "real" }    -> the same, plus sitting_id (v60): a real
//   sitting starts on the server (start_exam_sitting, 20261221090000_exam_sittings), and
//   exam-review stores the hand-in as real only with that id. Without the migration, or
//   past the daily cap, there is no sitting_id and the response is otherwise the same.
//
// Auth: Supabase verifies the Authorization JWT automatically. Anonymous → 401.
// Secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (both auto-injected).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.0';
// An explicit allowlist of the fields the exam screen renders — see
// _shared/exam-rules.js. Nothing else stored with a sitting reaches the client.
import { sanitizeExamContent } from '../_shared/exam-rules.js';
import { guardRequest, jsonResponse as respondJson } from '../_shared/http.js';
import { readJsonBody } from '../_shared/proxy-request.js';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Promise<Response> | Response): void;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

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

  // An empty or non-JSON body is a list request; anything large is refused
  // before it is parsed (the real body is a level and a sitting id).
  const body = await readJsonBody(req, 4_000);
  if (!body.ok && body.status === 413) return jsonResponse({ error: body.error }, 413);
  const parsed = body.ok ? body.value : null;
  const raw: { level?: unknown; sitting?: unknown; list?: unknown; start?: unknown } =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};

  const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const level = typeof raw.level === 'string' ? raw.level.slice(0, 8) : '';
  const sitting = typeof raw.sitting === 'string' ? raw.sitting.slice(0, 16) : '';

  if (!level || !sitting) {
    const { data, error } = await serviceClient.from('exam_content').select('jlpt_level,sitting');
    if (error) return jsonResponse({ error: 'Failed to list exams' }, 500);
    return jsonResponse({ exams: (data ?? []).map((row) => ({ level: row.jlpt_level, sitting: row.sitting })) });
  }

  const { data, error } = await serviceClient
    .from('exam_content')
    .select('content')
    .eq('jlpt_level', level)
    .eq('sitting', sitting)
    .maybeSingle();

  if (error) return jsonResponse({ error: 'Failed to load exam' }, 500);
  if (!data) return jsonResponse({ error: 'Exam not found' }, 404);

  // Listening audio is not served from here any more: it lives on a public
  // GitHub Release and the client derives its URLs (see js/audio-source.js),
  // which saves a Storage list plus one signing round trip per exam load.
  const content = sanitizeExamContent(data.content as Record<string, unknown>);
  if (raw.start !== 'real') return jsonResponse(content);
  // A real sitting starts here. Best effort: a database without the v60 migration answers
  // with an error and the sitting is served without an id (exam-review then keeps v59 rules).
  let sittingId: string | null = null;
  try {
    const { data: id, error: startErr } = await serviceClient.rpc('start_exam_sitting', { p_user_id: user.id, p_level: level, p_sitting: sitting });
    if (!startErr && typeof id === 'string') sittingId = id;
  } catch { /* served without an id */ }
  return jsonResponse(sittingId ? { ...content, sitting_id: sittingId } : content);
});

