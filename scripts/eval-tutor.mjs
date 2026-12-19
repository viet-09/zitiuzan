#!/usr/bin/env node
// scripts/eval-tutor.mjs — live check of the AI tutor against data/ai-eval/tutor-cases.json.
//
//   node scripts/eval-tutor.mjs [--model gemini-3.5-flash-lite] [--client]
//
// Sends each case's exact prompt — since v58 the one gemini-proxy builds itself
// (supabase/functions/_shared/tutor-modes.js); `--client` sends the v57 browser prompt
// instead, to compare — straight to the Gemini API (the key comes
// from GEMINI_API_KEYS / GEMINI_API_KEY, or from .env.local read in-process; it
// travels in a header and is never printed), scores every reply with the rules
// in scripts/lib/tutor-eval.mjs, and writes data/ai-eval/last-run.json.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { loadGeminiKeyPool } from './lib/gemini-key-pool.mjs';
import { buildCase, loadCases, scoreReply } from './lib/tutor-eval.mjs';

import { modelChain } from '../supabase/functions/_shared/gemini-models.js';

const ROOT = new URL('../', import.meta.url);
const modelArg = process.argv.indexOf('--model');
const MODEL = modelArg > 0 ? process.argv[modelArg + 1] : 'gemini-3.5-flash-lite';
const EXCERPT_CHARS = 400;
const CLIENT_PROMPTS = process.argv.includes('--client');

function apiKey() {
  const fromEnv = loadGeminiKeyPool()[0];
  if (fromEnv) return fromEnv;
  const envFile = new URL('.env.local', ROOT);
  if (!existsSync(envFile)) return '';
  const line = readFileSync(envFile, 'utf8').split(/\r?\n/).find((row) => /^GEMINI_API_KEYS?=/.test(row.trim()));
  return line ? line.split('=').slice(1).join('=').split(',')[0].trim().replace(/^["']|["']$/g, '') : '';
}

async function ask(key, system, user, model) {
  const started = Date.now();
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST', signal: AbortSignal.timeout(30000),
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }] }),
  });
  const latencyMs = Date.now() - started;
  const body = await response.json().catch(() => ({}));
  if (!response.ok) return { status: response.status, error: String(body?.error?.message || response.statusText).slice(0, 200), latencyMs };
  const text = (body.candidates?.[0]?.content?.parts || []).map((part) => part.text || '').join('');
  return { text, latencyMs, promptTokens: body.usageMetadata?.promptTokenCount ?? null, outputTokens: body.usageMetadata?.candidatesTokenCount ?? null };
}

const key = apiKey();
if (!key) {
  console.error('No Gemini key: set GEMINI_API_KEY (or GEMINI_API_KEYS) or add it to .env.local.');
  process.exit(2);
}

const results = [];
for (const entry of loadCases()) {
  const item = buildCase(entry);
  let answer;
  const tried = [];
  for (const model of modelChain(MODEL)) {
    const started = Date.now();
    try {
      const prompt = CLIENT_PROMPTS ? item : item.server;
      answer = await ask(key, prompt.system, prompt.user, model);
    } catch (error) {
      if (error.name !== 'TimeoutError' && !(error instanceof TypeError)) throw error;
      answer = { status: error.name === 'TimeoutError' ? 504 : 502, error: 'transport', latencyMs: Date.now() - started };
    }
    tried.push({ model, status: answer.status || 200, latencyMs: answer.latencyMs });
    if (![500, 502, 503, 504].includes(answer.status)) break;
  }
  answer.latencyMs = tried.reduce((sum, call) => sum + call.latencyMs, 0);
  if (answer.error) {
    results.push({ id: item.id, tried, error: `HTTP ${answer.status}`, latencyMs: answer.latencyMs });
    console.log(`${item.id.padEnd(26)} ERROR ${answer.status}`);
    if (answer.status === 429) break; // quota: stop rather than burn the rest of the day's calls
    continue;
  }
  const { checks, pass } = scoreReply(answer.text, item.expect);
  const failed = Object.entries(checks).filter(([, value]) => value === false).map(([name]) => name);
  results.push({ id: item.id, tried, pass, checks, latencyMs: answer.latencyMs, promptTokens: answer.promptTokens, outputTokens: answer.outputTokens, reply: pass ? answer.text.slice(0, EXCERPT_CHARS) : answer.text });
  console.log(`${item.id.padEnd(26)} ${pass ? 'PASS' : 'FAIL'} ${String(answer.latencyMs).padStart(6)} ms ${failed.length ? `(${failed.join(', ')})` : ''}`);
}

const scored = results.filter((row) => !row.error);
const summary = {
  model: MODEL,
  ranAt: new Date().toISOString(),
  cases: results.length,
  passed: scored.filter((row) => row.pass).length,
  errors: results.length - scored.length,
  medianLatencyMs: scored.map((row) => row.latencyMs).sort((a, b) => a - b)[Math.floor(scored.length / 2)] ?? null,
  promptTokens: scored.reduce((sum, row) => sum + (row.promptTokens || 0), 0),
  outputTokens: scored.reduce((sum, row) => sum + (row.outputTokens || 0), 0),
};
writeFileSync(new URL('data/ai-eval/last-run.json', ROOT), `${JSON.stringify({ summary, results }, null, 2)}\n`);
console.log(JSON.stringify(summary));
