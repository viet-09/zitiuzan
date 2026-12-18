import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));

/** A Vercel `source` (path-to-regexp: groups are regex, everything else literal) as a RegExp. */
function sourceRegex(source) {
  let out = '';
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (char === '(') {
      let depth = 0;
      let j = i;
      for (; j < source.length; j += 1) {
        if (source[j] === '(') depth += 1;
        if (source[j] === ')' && (depth -= 1) === 0) break;
      }
      out += source.slice(i, j + 1);
      i = j;
    } else if (char === '\\') {
      out += `\\${source[i + 1]}`;
      i += 1;
    } else {
      out += char.replace(/[.+*?^${}|[\]]/g, '\\$&');
    }
  }
  return new RegExp(`^${out}$`);
}

/** Every header Vercel sends for a path; with several rules setting one key, we demand they agree. */
function headersFor(pathname) {
  const found = {};
  for (const rule of config.headers) {
    if (!sourceRegex(rule.source).test(pathname)) continue;
    for (const { key, value } of rule.headers) {
      const name = key.toLowerCase();
      assert.ok(!(name in found) || found[name] === value, `${pathname}: conflicting ${key} rules`);
      found[name] = value;
    }
  }
  return found;
}

const MEDIA = /^public, max-age=(\d+), stale-while-revalidate=(\d+)$/;

test('static media are cached for a week and revalidated in the background', () => {
  for (const pathname of [
    '/data/book/images/grammar/g1d1_p14_1.webp', '/data/book/images/reading/r1d2_p15_3.webp',
    '/assets/pets/fox-motion-atlas.webp', '/assets/pets/skins/rabbit-cosmic-recall-act-2.webp',
    '/icons/app-icon-192.png', '/icons/apple-touch-icon.png', '/icons/app-icon.svg',
  ]) {
    const [, maxAge, swr] = headersFor(pathname)['cache-control']?.match(MEDIA) || [];
    assert.ok(Number(maxAge) >= 86_400, `${pathname} should be cached by the browser`);
    assert.ok(Number(swr) >= Number(maxAge), `${pathname} should revalidate in the background`);
  }
});

test('code, styles and lesson data always revalidate, because most module URLs carry no version', () => {
  for (const pathname of [
    '/js/app.js', '/js/book-layout.js', '/css/styles.css', '/vendor/supabase.js',
    '/data/lessons.json', '/data/book/grammar.json', '/data/book/manifest.json', '/data/kanji-strokes.json',
    '/manifest.webmanifest',
  ]) {
    assert.equal(headersFor(pathname)['cache-control'], 'public, max-age=0, must-revalidate', pathname);
  }
});

test('the page, the service worker and the runtime config are never served from a cache unchecked', () => {
  for (const pathname of ['/', '/index.html', '/sw.js', '/config.json']) {
    assert.equal(headersFor(pathname)['cache-control'], 'no-cache', pathname);
  }
});

test('the security headers still apply to every path', () => {
  for (const pathname of ['/', '/index.html', '/sw.js', '/js/app.js', '/data/book/images/kanji/k1d1_p12_1.webp', '/assets/pets/skins/fox-high-noon.webp']) {
    const headers = headersFor(pathname);
    assert.match(headers['content-security-policy'], /default-src 'self'; script-src 'self';/);
    assert.match(headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal(headers['x-content-type-options'], 'nosniff');
    assert.equal(headers['referrer-policy'], 'strict-origin-when-cross-origin');
  }
});
