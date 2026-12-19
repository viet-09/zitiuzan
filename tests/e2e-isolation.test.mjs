// v55: every e2e spec runs under the shared fixture (tests/e2e/support/test.mjs) that answers
// config.json with an isolated backend and fails a test that reaches the real one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const dir = new URL('./e2e/', import.meta.url);
const specs = fs.readdirSync(dir).filter((name) => name.endsWith('.spec.mjs'));

test('every e2e spec takes `test` from the shared isolation fixture', () => {
  assert.ok(specs.length > 20);
  for (const name of specs) {
    const source = fs.readFileSync(new URL(name, dir), 'utf8');
    assert.doesNotMatch(source, /import\s*\{[^}]*\btest\b[^}]*\}\s*from\s*'@playwright\/test'/, `${name} imports test from @playwright/test`);
    assert.match(source, /from '\.\/support\/test\.mjs'/, `${name} does not use ./support/test.mjs`);
  }
});

test('the fixture answers config.json for every context and blocks the real backend host', () => {
  const source = fs.readFileSync(new URL('support/test.mjs', dir), 'utf8');
  assert.match(source, /auto: true/);
  assert.match(source, /context\.route\('\*\*\/config\.json'/);
  assert.match(source, /routeWebSocket/);
  assert.match(source, /browser\.newContext = /);
  // A page opened with browser.newPage() lives in a context of its own: it is isolated too (v56).
  assert.match(source, /browser\.newPage = /);
  assert.match(source, /isolateBackend\(opened\.context\(\), hits\)/);
  const real = new URL(JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url), 'utf8')).url).host;
  // No spec names the real host.
  for (const name of specs) assert.ok(!fs.readFileSync(new URL(name, dir), 'utf8').includes(real), name);
});
