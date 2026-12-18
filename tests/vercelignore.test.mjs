// .vercelignore is an allowlist of what gets deployed. These tests read it with .gitignore
// semantics (what the Vercel CLI uses) and check both directions: everything the app loads
// at runtime is uploaded, and nothing private or build-only is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

/** gitignore pattern -> { negate, dirOnly, regex } (enough of the syntax for this file). */
function compile(line) {
  let pattern = line;
  const negate = pattern.startsWith('!');
  if (negate) pattern = pattern.slice(1);
  const dirOnly = pattern.endsWith('/');
  if (dirOnly) pattern = pattern.slice(0, -1);
  const anchored = pattern.includes('/');
  pattern = pattern.replace(/^\//, '');
  let source = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    if (pattern.startsWith('**/', i)) { source += '(?:.*/)?'; i += 2; }
    else if (pattern.startsWith('/**', i) && i + 3 === pattern.length) { source += '/.*'; i += 2; }
    else if (char === '*') source += '[^/]*';
    else if (char === '?') source += '[^/]';
    else source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return { negate, dirOnly, regex: new RegExp(anchored ? `^${source}$` : `(?:^|/)${source}$`) };
}

const rules = read('.vercelignore').split('\n')
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'))
  .map(compile);

function matches(relPath, isDir) {
  let ignored = false;
  for (const rule of rules) {
    if (rule.dirOnly && !isDir) continue;
    if (rule.regex.test(relPath)) ignored = !rule.negate;
  }
  return ignored;
}

/** A path is deployed unless it, or any directory above it, is ignored. */
function deployed(relPath) {
  const parts = relPath.split('/');
  for (let depth = 1; depth < parts.length; depth += 1) {
    if (matches(parts.slice(0, depth).join('/'), true)) return false;
  }
  return !matches(relPath, false);
}

const repoFiles = () => {
  const listed = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' });
  if (listed.status === 0) return listed.stdout.split('\n').filter(Boolean).filter((file) => fs.existsSync(path.join(root, file)));
  const walk = (dir) => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (['.git', 'node_modules'].includes(entry.name)) return [];
    return entry.isDirectory() ? walk(rel) : [rel];
  });
  return walk('');
};

const clean = (url) => decodeURIComponent(url.split(/[?#]/)[0]).replace(/^\.\//, '').replace(/^\//, '');

/** Every same-origin path the app can request at runtime. */
function runtimePaths() {
  const paths = new Set(['index.html', 'sw.js', 'manifest.webmanifest', 'config.json']);
  const index = read('index.html');
  for (const [, url] of index.matchAll(/\s(?:href|src)="([^"#][^"]*)"/g)) {
    if (!/^[a-z]+:|^\/\//i.test(url)) paths.add(clean(url));
  }
  for (const icon of JSON.parse(read('manifest.webmanifest')).icons) paths.add(clean(icon.src));
  // Crawlers and link previews ask for these by absolute URL on the production origin.
  paths.add('robots.txt');
  for (const file of ['index.html', 'robots.txt']) {
    for (const [, url] of read(file).matchAll(/https:\/\/zitiuzan\.vercel\.app\/([^"'\s<]+)/g)) paths.add(clean(url));
  }
  for (const [, url] of read('sitemap.xml').matchAll(/<loc>https:\/\/zitiuzan\.vercel\.app\/([^<]*)<\/loc>/g)) paths.add(clean(url) || 'index.html');
  for (const [, url] of read('sw.js').matchAll(/'(\.\/[^']*)'/g)) paths.add(clean(url) || 'index.html');
  for (const [, url] of read('css/styles.css').matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
    if (!/^(?:data:|[a-z]+:|\/\/|#)/i.test(url)) paths.add(path.posix.normalize(path.posix.join('css', clean(url))));
  }
  for (const file of fs.readdirSync(path.join(root, 'js'))) {
    paths.add(`js/${file}`);
    const code = read(`js/${file}`);
    for (const [, url] of code.matchAll(/fetch\(\s*['"]([^'"]+)['"]/g)) if (!/^[a-z]+:/i.test(url)) paths.add(clean(url));
    for (const [, url] of code.matchAll(/from\s*['"](\.\.?\/[^'"]+)['"]/g)) paths.add(path.posix.normalize(path.posix.join('js', clean(url))));
  }
  // js/book-content.js loads each category's book file and its enrichment files.
  const manifest = JSON.parse(read('data/book/manifest.json'));
  paths.add('data/book/manifest.json');
  for (const [category, entry] of Object.entries(manifest.categories)) {
    paths.add(`data/book/${entry.file}`);
    for (const suffix of entry.enrichmentFiles || []) {
      paths.add(`data/book/${suffix === 'kanji-words.vietnamese.json' ? suffix : `${category}.${suffix}`}`);
    }
  }
  // The book viewer and the printed figures (js/book-layout.js) load the page scans.
  for (const file of fs.readdirSync(path.join(root, 'data/book')).filter((name) => name.endsWith('.images.json'))) {
    for (const entries of Object.values(JSON.parse(read(`data/book/${file}`)))) {
      for (const entry of entries) paths.add(`data/book/${clean(entry.src)}`);
    }
  }
  for (const [, file] of read('js/book-layout.js').matchAll(/file: `((?:reading|listening)\/)\$\{page\}/g)) {
    for (const name of fs.readdirSync(path.join(root, 'data/book/images', file))) paths.add(`data/book/images/${file}${name}`);
  }
  return [...paths];
}

test('every path the app loads at runtime is deployed and exists', () => {
  const paths = runtimePaths();
  assert.ok(paths.length > 2500, `only found ${paths.length} runtime paths`);
  for (const file of paths) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} is referenced but missing`);
    assert.ok(deployed(file), `${file} is loaded at runtime but excluded by .vercelignore`);
  }
  for (const file of ['vendor/supabase.js', 'assets/pets/skins/rabbit-cosmic.webp', 'vercel.json']) {
    assert.ok(deployed(file), `${file} must be deployed`);
  }
});

test('private, build-only and unused paths are never deployed', () => {
  for (const file of [
    '.env', '.env.local', '.env.production.local', 'supabase/.env',
    'scripts/bump-version.mjs', 'tests/pwa-security.test.mjs', 'tests/e2e/app.spec.mjs',
    'docs/EXTRACT_SPEC.md', 'supabase/functions/x/index.ts', 'supabase/migrations/001.sql',
    '.claude/settings.local.json', '.github/workflows/ci.yml', '.vercel/project.json', '.git/config',
    'package.json', 'package-lock.json', 'playwright.config.mjs', 'node_modules/pg/index.js',
    'data/ai-eval/last-run.json', 'data/book/verification/reading-w1-2.json', 'data/exams/n2-2023.json',
    'data/exams/answers.private.sql', 'answers.private.sql', 'data/content/grammar-w1-3.json',
    'data/book/kanji-w1.json', 'data/bot-toc/x.json',
    'N2_somatome/book.pdf', 'N2/x.pdf', 'tmp/a.png', 'scratchpad/a.txt', 'std/a', 'scratch_1.png', 'js/scratch_x.js',
    'README.md', 'data/book/verification/README.md', 'js/NOTES.md', 'js/app.js.map',
    'assets/pets/src/fox-motion-sprites.png', 'assets/pets/src/skins/fox-high-noon.png',
    'assets/pets/fox-motion-sprites.png', 'assets/pets/skins/fox-high-noon.png',
    'data/book/images/grammar/stray.png', 'config.example.json', '.vercelignore', '.gitignore',
    'new-folder/secret.json', 'dump.sql',
  ]) {
    assert.equal(deployed(file), false, `${file} must not be deployed`);
  }
});

test('the deployment holds only runtime files', () => {
  const runtime = new Set(runtimePaths());
  const uploaded = repoFiles().filter(deployed);
  const unexpected = uploaded.filter((file) => !runtime.has(file) && file !== 'vercel.json');
  assert.deepEqual(unexpected, [], 'deployed files that nothing loads');
  const bytes = uploaded.reduce((sum, file) => sum + fs.statSync(path.join(root, file)).size, 0);
  assert.ok(bytes < 160_000_000, `deployment is ${(bytes / 1e6).toFixed(1)} MB`);
});

test('this reading of .vercelignore agrees with git\'s own .gitignore matcher', (t) => {
  const probe = spawnSync('git', ['--version']);
  if (probe.status !== 0) return t.skip('git not available');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vercelignore-'));
  try {
    spawnSync('git', ['init', '-q'], { cwd: dir });
    fs.copyFileSync(path.join(root, '.vercelignore'), path.join(dir, '.gitignore'));
    const files = [...new Set([...repoFiles(), '.env.local', '.claude/x.json', 'data/exams/a.json', 'x.private.sql'])];
    const result = spawnSync('git', ['check-ignore', '--no-index', '--stdin', '-v', '-n'], {
      cwd: dir, input: files.join('\n'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    });
    const gitDeployed = new Set();
    for (const line of result.stdout.split('\n').filter(Boolean)) {
      const [rule, file] = line.split('\t');
      // "::" = no rule matched; a "!" rule = re-included. Either way git does not ignore it.
      if (rule === '::' || /:!/.test(rule)) gitDeployed.add(file);
    }
    for (const file of files) {
      assert.equal(deployed(file), gitDeployed.has(file), `${file}: this matcher and git disagree`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
