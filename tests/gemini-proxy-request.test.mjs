import test from 'node:test';
import assert from 'node:assert/strict';
import { PROXY_LIMITS, readJsonBody, validateProxyBody } from '../supabase/functions/_shared/proxy-request.js';

const ok = (raw) => {
  const result = validateProxyBody(raw);
  assert.equal(result.ok, true, result.error);
  return result.value;
};
const refused = (raw, status, pattern) => {
  const result = validateProxyBody(raw);
  assert.equal(result.ok, false);
  assert.equal(result.status, status);
  if (pattern) assert.match(result.error, pattern);
};

test('a normal tutor request passes and is trimmed to what is forwarded', () => {
  const history = Array.from({ length: 120 }, (_, i) => ({ role: i % 2 ? 'model' : 'user', text: `turn ${i}` }));
  const value = ok({ system: 's'.repeat(16_000), user: 'こんにちは', history });
  assert.equal(value.system.length, PROXY_LIMITS.forwardTextChars);
  assert.equal(value.history.length, PROXY_LIMITS.forwardHistoryTurns);
  assert.equal(value.history.at(-1).text, 'turn 119');
  assert.equal(value.userText, 'こんにちは');
  assert.equal(value.audio, null);
});

test('oversized fields are refused with 413, never silently cut', () => {
  refused({ user: 'x'.repeat(PROXY_LIMITS.maxUserChars + 1) }, 413, /user/);
  refused({ user: 'hi', system: 'x'.repeat(PROXY_LIMITS.maxSystemChars + 1) }, 413, /system/);
  refused({ user: 'hi', history: Array.from({ length: PROXY_LIMITS.maxHistoryEntries + 1 }, () => ({ text: 'a' })) }, 413, /history/);
  refused({ user: 'hi', history: [{ role: 'user', text: 'x'.repeat(PROXY_LIMITS.maxHistoryTurnChars + 1) }] }, 413, /history/);
  refused({ user: 'hi', schema: { type: 'object', description: 'x'.repeat(PROXY_LIMITS.maxSchemaChars) } }, 413, /schema/);
  refused({ audio: { mimeType: 'audio/webm', base64: 'A'.repeat(PROXY_LIMITS.maxAudioBase64Chars + 1) } }, 413, /audio/);
});

test('malformed fields are refused with 400', () => {
  refused(null, 400);
  refused([], 400);
  refused({}, 400, /user/);
  refused({ user: 42 }, 400, /user/);
  refused({ user: 'hi', history: 'nope' }, 400, /history/);
  refused({ user: 'hi', schema: [] }, 400, /schema/);
  let deep = { type: 'string' };
  for (let i = 0; i < PROXY_LIMITS.maxSchemaDepth + 2; i += 1) deep = { items: deep };
  refused({ user: 'hi', schema: deep }, 400, /nested/);
  refused({ audio: { base64: 'not base64!' } }, 400, /base64/);
  refused({ audio: { base64: 'AAAA', mimeType: 'text/html' } }, 400, /mimeType/);
});

test('audio with a real recorder mime type passes', () => {
  const value = ok({ audio: { mimeType: 'audio/webm;codecs=opus', base64: 'AAAA' } });
  assert.deepEqual(value.audio, { mimeType: 'audio/webm;codecs=opus', base64: 'AAAA' });
  assert.equal(ok({ audio: { base64: 'AAAA' } }).audio.mimeType, 'audio/webm');
});

test('readJsonBody refuses a body over the limit before parsing it', async () => {
  const big = new Request('https://x.invalid/', { method: 'POST', body: JSON.stringify({ user: 'x'.repeat(200) }) });
  assert.deepEqual(await readJsonBody(big, 100), { ok: false, status: 413, error: 'Request body too large (max 100 characters)' });
  const declared = new Request('https://x.invalid/', { method: 'POST', body: '{}', headers: { 'content-length': '999999' } });
  assert.equal((await readJsonBody(declared, 100)).status, 413);
  const bad = new Request('https://x.invalid/', { method: 'POST', body: '{nope' });
  assert.equal((await readJsonBody(bad, 100)).status, 400);
  const good = new Request('https://x.invalid/', { method: 'POST', body: '{"a":1}' });
  assert.deepEqual(await readJsonBody(good, 100), { ok: true, value: { a: 1 } });
});
