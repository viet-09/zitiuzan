import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { AI_DAILY_CALLS, spendAiCall } from '../supabase/functions/_shared/ai-budget.js';

const client = (answer) => ({
  calls: [],
  rpc(fn, args) {
    this.calls.push([fn, args]);
    return typeof answer === 'function' ? answer() : Promise.resolve(answer);
  },
});

test('the shared AI budget spends one call and refuses when the ledger says no', async () => {
  const ok = client({ data: 3, error: null });
  assert.equal(await spendAiCall(ok), true);
  assert.deepEqual(ok.calls, [['consume_ai_calls', { p_max: AI_DAILY_CALLS }]]);

  assert.equal(await spendAiCall(client({ data: -1, error: null })), false, 'ceiling reached');
  assert.equal(await spendAiCall(client({ data: null, error: { message: 'boom' } })), false, 'fails closed on error');
  assert.equal(await spendAiCall(client(() => Promise.reject(new Error('network')))), false, 'fails closed on throw');
});

test('every Edge Function that spends Gemini quota draws from the durable daily budget first', () => {
  for (const [name, firstGeminiUse] of [
    ['exam-review-explain', 'callGemini('],
    ['lesson-review-quiz', 'withGeminiModelFallback<'],
    ['mint-live-token', 'withGeminiKeyFailover<'],
  ]) {
    const source = readFileSync(new URL(`../supabase/functions/${name}/index.ts`, import.meta.url), 'utf8');
    const handler = source.slice(source.indexOf('Deno.serve'));
    const spend = handler.indexOf('spendAiCall(');
    assert.ok(spend > 0, `${name} must call spendAiCall`);
    assert.ok(spend < handler.indexOf(firstGeminiUse), `${name} must spend the budget before calling Gemini`);
    assert.ok(handler.indexOf('auth.getUser()') < spend, `${name} must spend the budget only for an authenticated caller`);
  }
});
