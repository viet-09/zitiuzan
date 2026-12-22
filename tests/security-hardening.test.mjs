import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('the browser client uses the PKCE flow, not the implicit one', () => {
  // The implicit flow adopts any URL fragment carrying access_token, so a
  // crafted link signs the reader into the sender's account. PKCE refuses
  // without the verifier this browser generated.
  const source = read('js/supabase.js');
  assert.match(source, /flowType:\s*'pkce'/, 'the auth client must use PKCE');
  assert.doesNotMatch(source, /flowType:\s*'implicit'/);

  // The vendored client must actually support it, or the option is ignored.
  const vendor = read('vendor/supabase.js');
  assert.match(vendor, /flowType:"pkce"|"pkce"/, 'the vendored client must know the pkce flow');
});

test('exam-review only reveals the answer to the questions the learner got wrong', () => {
  // Returning the key for every question turned one throwaway submission
  // into the full answer key.
  const source = read('supabase/functions/exam-review/index.ts');
  assert.match(
    source,
    /const revealedAnswer = !isCorrect && selectedIndex >= 0 \? q\.options\[q\.answerIndex\] \?\? '' : '';/,
    'the correct answer must only be revealed for a wrong, answered question',
  );
  assert.doesNotMatch(
    source,
    /correct_answer:\s*q\.options\[q\.answerIndex\]/,
    'the response must not carry the whole answer key',
  );
});

test('exam-review-explain never hands the key of a correct or blank answer to the browser', () => {
  const source = read('supabase/functions/exam-review-explain/index.ts');
  assert.match(source, /import \{ attemptForClient, buildExplainItems, rowsToExplain \} from '\.\.\/_shared\/exam-rules\.js';/);
  const answers = [...source.matchAll(/return jsonResponse\((?!\{ error)(\w+)?/g)].map((match) => match[1]);
  assert.deepEqual(answers, ['attemptForClient', 'attemptForClient'], 'every answer goes through the shared filter (tests/exam-rules.test.mjs)');
  // Only answered-and-wrong rows are explained, and only the rows actually
  // sent may receive the model's answer.
  assert.match(source, /const pending = rowsToExplain\(detailedReview\)/);
  assert.match(source, /if \(!explainedIds\.has\(String\(row\.question_id\)\)\) continue;/);
  assert.doesNotMatch(source, /filter\(\(r: Record<string, unknown>\) => !r\.is_correct\)/, 'unanswered rows must not count as wrong');
  // The live key is re-read from exam_content.
  const rules = read('supabase/functions/_shared/exam-rules.js');
  assert.match(rules, /correctAnswerText: options\[q\.answerIndex\]/, 'the explanation step must take the key from exam_content');
});

test('the shared review-quiz table is not written from a client-supplied corpus or prompt list', () => {
  // The set is read by every learner, so a crafted corpus would seed it.
  const source = read('supabase/functions/lesson-review-quiz/index.ts');
  assert.match(source, /const lesson = \(await loadLesson\(lessonId\)\)\?\.lesson;/, 'the corpus must come from the server');
  assert.match(
    source,
    /if \(publish\) \{[\s\S]{0,200}from\('lesson_review_quiz'\)[\s\S]{0,300}upsert/,
    'the shared row must only be written for a server-side corpus',
  );
  assert.match(source, /const publish = Boolean\(lesson\);/, 'a client-supplied corpus must not be published');
  // The do-not-repeat list of a published set comes from the server's book.
  assert.match(source, /promptsForGeneration\(\{\s+publish,\s+serverPrompts: bookPrompts\(lesson\),\s+clientPrompts: raw\.existing_prompts,/);
  assert.doesNotMatch(source, /const fromBook = Array\.isArray\(raw\.existing_prompts\)/);
});

test('replacing the shared review set waits out a per-lesson cooldown kept in the database', () => {
  const source = read('supabase/functions/lesson-review-quiz/index.ts');
  const handler = source.slice(source.indexOf('Deno.serve'));
  assert.match(handler, /const replacesShared = publish && refresh && previous\.length > 0;/);
  const dryRun = handler.indexOf("p_dry_run: true");
  const spend = handler.indexOf('chargeAiBudget(');
  const claim = handler.indexOf("rpc('claim_lesson_review_refresh'", dryRun + 1);
  assert.ok(dryRun > 0 && dryRun < spend, 'the cooldown is checked before any budget is spent');
  assert.ok(claim > spend, 'the slot is claimed atomically once the budget is paid');
  assert.ok(claim < handler.indexOf('withGeminiModelFallback<'), 'and before Gemini is called');
  assert.match(handler, /refreshAvailable: false/, 'inside the cooldown the current set comes back, not an error');
  assert.match(source, /created_at: new Date\(\)\.toISOString\(\)/, 'a replaced set restarts the cooldown');
});

test('the AI quota is enforced by a durable ledger that fails closed', () => {
  const source = read('supabase/functions/gemini-proxy/index.ts');
  assert.match(source, /chargeAiBudget\(service, user\.id/, 'the proxy must charge the durable ledger');
  assert.doesNotMatch(source, /falling back to in-memory/);

  const schema = read('supabase/schema.sql');
  assert.match(schema, /create table if not exists public\.ai_call_ledger/);
  assert.match(schema, /create or replace function public\.consume_ai_calls\(p_max integer\)/);
  // The ceiling has to be applied inside the statement, or two concurrent
  // requests both pass the check.
  assert.match(schema, /where public\.ai_call_ledger\.call_count < p_max/);
  // Learners may read their own row but never write one.
  assert.match(schema, /revoke insert, update, delete on public\.ai_call_ledger from anon, authenticated;/);
  assert.match(schema, /revoke all on function public\.consume_ai_calls\(integer\) from public, anon;/);
});

test('the settings key is wiped with the rest of the account data', () => {
  // The exam target date is the previous learner's exam schedule.
  const source = read('js/account-storage.js');
  assert.match(source, /'n2_settings_v2'/, 'settings must be user-scoped');
});
