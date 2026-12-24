import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  AI_BUDGET_MESSAGE,
  AI_BUDGET_UNAVAILABLE_MESSAGE,
  AI_DAILY_CALLS,
  AI_GLOBAL_BUDGET_MESSAGE,
  AI_GLOBAL_DAILY_CALLS_DEFAULT,
  chargeAiBudget,
  globalDailyCap,
} from '../supabase/functions/_shared/ai-budget.js';

const USER = '0f8fad5b-d9cb-469f-a165-70867728950e';

const client = (answer) => ({
  calls: [],
  rpc(fn, args) {
    this.calls.push([fn, args]);
    return typeof answer === 'function' ? answer() : Promise.resolve(answer);
  },
});

test('the shared AI budget charges the learner and the global ledger in one call', async () => {
  const ok = client({ data: 3, error: null });
  assert.deepEqual(await chargeAiBudget(ok, USER, { globalMax: 500 }), { ok: true, count: 3 });
  assert.deepEqual(ok.calls, [['consume_ai_budget', { p_user_id: USER, p_user_max: AI_DAILY_CALLS, p_global_max: 500 }]]);

  const fallback = client({ data: 1, error: null });
  await chargeAiBudget(fallback, USER);
  assert.equal(fallback.calls[0][1].p_global_max, AI_GLOBAL_DAILY_CALLS_DEFAULT);
});

test('each refusal says whose ceiling refused it', async () => {
  assert.deepEqual(await chargeAiBudget(client({ data: -1, error: null }), USER),
    { ok: false, reason: 'user', status: 429, message: AI_BUDGET_MESSAGE });
  assert.deepEqual(await chargeAiBudget(client({ data: -2, error: null }), USER),
    { ok: false, reason: 'global', status: 429, message: AI_GLOBAL_BUDGET_MESSAGE });
});

test('the budget fails closed when the ledger cannot answer', async () => {
  const unavailable = { ok: false, reason: 'unavailable', status: 503, message: AI_BUDGET_UNAVAILABLE_MESSAGE };
  assert.deepEqual(await chargeAiBudget(client({ data: null, error: { message: 'boom' } }), USER), unavailable, 'rpc error');
  assert.deepEqual(await chargeAiBudget(client(() => Promise.reject(new Error('network'))), USER), unavailable, 'rpc throws');
  assert.deepEqual(await chargeAiBudget(client({ data: 'x', error: null }), USER), unavailable, 'odd answer');
  assert.deepEqual(await chargeAiBudget(client({ data: 0, error: null }), USER), unavailable, 'no count');
  const untouched = client({ data: 1, error: null });
  assert.deepEqual(await chargeAiBudget(untouched, 'not-a-uuid'), unavailable, 'no user id');
  assert.equal(untouched.calls.length, 0);
});

test('the global cap is configurable and falls back to a sane default', () => {
  assert.equal(globalDailyCap(undefined), AI_GLOBAL_DAILY_CALLS_DEFAULT);
  assert.equal(globalDailyCap(''), AI_GLOBAL_DAILY_CALLS_DEFAULT);
  assert.equal(globalDailyCap('abc'), AI_GLOBAL_DAILY_CALLS_DEFAULT);
  assert.equal(globalDailyCap('0'), AI_GLOBAL_DAILY_CALLS_DEFAULT);
  assert.equal(globalDailyCap(' 750 '), 750);
  assert.equal(globalDailyCap('1e12'), 1_000_000);
});

test('every Edge Function that spends Gemini quota draws from the durable budget first', () => {
  for (const [name, firstGeminiUse] of [
    ['gemini-proxy', 'withGeminiModelFallback<'],
    ['exam-review-explain', 'callGemini('],
    ['lesson-review-quiz', 'withGeminiModelFallback<'],
    ['mint-live-token', 'withGeminiKeyFailover<'],
  ]) {
    const source = readFileSync(new URL(`../supabase/functions/${name}/index.ts`, import.meta.url), 'utf8');
    const handler = source.slice(source.indexOf('Deno.serve'));
    const spend = handler.indexOf('chargeAiBudget(');
    assert.ok(spend > 0, `${name} must call chargeAiBudget`);
    assert.ok(spend < handler.indexOf(firstGeminiUse), `${name} must spend the budget before calling Gemini`);
    assert.ok(handler.indexOf('auth.getUser()') < spend, `${name} must spend the budget only for an authenticated caller`);
    assert.match(handler, /chargeAiBudget\(\w+, user\.id, \{ globalMax: AI_GLOBAL_DAILY_CALLS(, auto)? \}\)/, `${name} must pass the caller and the global cap`);
    assert.match(handler, /if \(!budget\.ok\) [\s\S]{0,400}budget\.status/, `${name} must refuse with the budget's status`);
    assert.match(source, /SUPABASE_SERVICE_ROLE_KEY/, `${name} charges with the service role`);
    assert.doesNotMatch(source, /spendAiCall|consume_ai_calls/, `${name} must not use the per-learner-only ledger`);
  }
});

test('the proxy no longer falls back to its in-memory limiter when the ledger fails', () => {
  const source = readFileSync(new URL('../supabase/functions/gemini-proxy/index.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /falling back to in-memory/i);
  assert.doesNotMatch(source, /catch \(err\) \{\s*console\.warn\('consume_ai_calls failed/);
});
