import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// A browser keys ES modules by their full URL, so './x.js' and './x.js?v=49'
// are two separate instances with separate state (two stores, two caches).
// Every module must be imported under one specifier across the app.
test('each module is imported under one URL everywhere, so it loads once', () => {
  const seen = new Map();
  for (const name of readdirSync(join(root, 'js')).filter((f) => f.endsWith('.js'))) {
    const source = readFileSync(join(root, 'js', name), 'utf8');
    const pattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.\/[^'"]+)['"]/g;
    for (const [, specifier] of source.matchAll(pattern)) {
      const file = specifier.replace(/\?.*$/, '');
      if (!seen.has(file)) seen.set(file, new Map());
      const uses = seen.get(file);
      if (!uses.has(specifier)) uses.set(specifier, []);
      uses.get(specifier).push(name);
    }
  }
  const split = [...seen].filter(([, uses]) => uses.size > 1)
    .map(([file, uses]) => `${file}: ${[...uses].map(([s, by]) => `${s} (${by.join(', ')})`).join(' vs ')}`);
  assert.deepEqual(split, []);
});
