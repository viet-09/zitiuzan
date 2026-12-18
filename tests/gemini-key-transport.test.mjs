import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  GEMINI_API_BASE,
  generateContentUrl,
  geminiHeaders,
  redactSecrets,
} from '../supabase/functions/_shared/gemini-models.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const functionsDir = path.join(root, 'supabase/functions');
const sources = fs.readdirSync(functionsDir, { recursive: true })
  .filter((name) => /\.(ts|js)$/.test(name))
  .map((name) => [name, fs.readFileSync(path.join(functionsDir, name), 'utf8')]);

test('the Gemini endpoint carries no API key; the key goes in a header', () => {
  const url = generateContentUrl('gemini-3.5-flash-lite');
  assert.equal(url, `${GEMINI_API_BASE}/models/gemini-3.5-flash-lite:generateContent`);
  assert.doesNotMatch(url, /key=/);
  assert.deepEqual(geminiHeaders('AIzaSECRET123'), {
    'Content-Type': 'application/json',
    'x-goog-api-key': 'AIzaSECRET123',
  });
});

test('no Edge Function puts the Gemini key in a query string', () => {
  for (const [name, source] of sources) {
    const code = source.replace(/^\s*(\/\/|\*).*$/gm, '');
    assert.doesNotMatch(code, /[?&]key=/, `${name} must not send ?key= in a URL`);
  }
});

test('every Edge Function that calls generateContent sends the key as a header', () => {
  for (const [name, source] of sources) {
    if (!name.endsWith('index.ts') || !/withGemini(Model|Key)/.test(source)) continue;
    assert.match(source, /geminiHeaders\(key\)|'x-goog-api-key': key/, `${name} must send x-goog-api-key`);
  }
});

test('secrets are scrubbed from error text before it is logged', () => {
  const key = 'AIzaSyD-very-secret-key_123';
  const text = `fetch failed for https://x/models/m:generateContent?key=${key} (${encodeURIComponent(key)})`;
  const clean = redactSecrets(text, [key]);
  assert.doesNotMatch(clean, /very-secret/);
  assert.match(clean, /\[redacted\]/);
  // Short strings are not keys and are left alone.
  assert.equal(redactSecrets('a b c', ['a']), 'a b c');
  assert.equal(redactSecrets(undefined, [key]), '');

  const pool = fs.readFileSync(path.join(functionsDir, '_shared/gemini-key-pool.ts'), 'utf8');
  assert.match(pool, /redactSecrets\(result\.errorText, KEY_POOL\)/, 'the key pool scrubs every failure');
});
