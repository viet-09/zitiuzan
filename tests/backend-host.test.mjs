// v54 review: the app contacts only the backend its config.json names. No runtime file
// (the page, the service worker, the scripts, the styles) names a Supabase project of its
// own; config.json is the one place a deployment says which backend it uses, and the
// Content-Security-Policy allows any *.supabase.co so that a fixture or another project works.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const runtimeFiles = [
  'index.html', 'sw.js', 'manifest.webmanifest', 'vercel.json',
  ...fs.readdirSync(path.join(root, 'js')).filter((name) => name.endsWith('.js')).map((name) => `js/${name}`),
  ...fs.readdirSync(path.join(root, 'css')).filter((name) => name.endsWith('.css')).map((name) => `css/${name}`),
];
const PROJECT_HOST = /\b[a-z0-9]{12,}\.supabase\.(?:co|in)\b/i;

test('no runtime file names a Supabase project: config.json alone does', () => {
  for (const file of runtimeFiles) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    assert.doesNotMatch(text, PROJECT_HOST, `${file} names a backend of its own`);
    assert.doesNotMatch(text, /rel=["']?(?:preconnect|dns-prefetch)["']?[^>]*supabase/i, `${file} preconnects to a backend`);
  }
  const config = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
  assert.match(config.url, PROJECT_HOST);
});
