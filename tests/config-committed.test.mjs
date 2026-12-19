// v56 review: config.json is committed on purpose (docs/OPERATIONS.md, "config.json"). It is
// the production deployment's public client configuration: the project URL and the
// *publishable* key, both shipped to every browser anyway, with Row Level Security guarding the
// data. These tests keep it that way: never a secret key in it, and nothing in the repo's own
// scripts or tests writes to it, so a test run or a build can never point production elsewhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

function filesUnder(dir) {
  const out = [];
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...filesUnder(rel));
    else if (/\.(?:mjs|cjs|js|py|sh|ps1)$/u.test(entry.name)) out.push(rel);
  }
  return out;
}

test('the committed config.json holds the public client configuration only', () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
  assert.deepEqual(Object.keys(config).sort(), ['anonKey', 'url']);
  assert.match(config.url, /^https:\/\/[a-z0-9]+\.supabase\.co$/u);
  // A publishable key is meant for browsers; a secret or service-role key must never be here.
  assert.match(config.anonKey, /^sb_publishable_[A-Za-z0-9_-]+$/u);
  assert.doesNotMatch(JSON.stringify(config), /sb_secret_|service_role|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./u);
});

test('no script or test of the repo writes config.json', () => {
  const files = [...filesUnder('scripts'), ...filesUnder('tests')];
  assert.ok(files.length > 50, `${files.length} files scanned`);
  const write = /\b(?:writeFile(?:Sync)?|appendFile(?:Sync)?|createWriteStream|copyFile(?:Sync)?|rename(?:Sync)?|cpSync|Set-Content|Out-File)\b|open\([^)]*['"][wa]['"]|>\s*config\.json/u;
  for (const file of files) {
    const lines = fs.readFileSync(path.join(root, file), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (!/config\.json/u.test(line)) return;
      assert.doesNotMatch(line, write, `${file}:${i + 1} writes config.json`);
    });
  }
});

test('the operations guide says why config.json is committed', () => {
  const guide = fs.readFileSync(path.join(root, 'docs', 'OPERATIONS.md'), 'utf8');
  assert.match(guide, /## config\.json/u);
  assert.match(guide, /publishable/u);
  assert.match(guide, /RLS|Row Level Security/u);
});

// v57: config.example.json used to say config.json "is .gitignored"; what it says must match the repo.
test('config.example.json says config.json is tracked and deployed, never that git ignores it', () => {
  const example = JSON.parse(fs.readFileSync(path.join(root, 'config.example.json'), 'utf8'));
  const notes = Object.entries(example).filter(([key]) => key.startsWith('_comment')).map(([, value]) => value).join('\n');
  const ignored = fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  assert.ok(!ignored.some((line) => /^\/?config\.json$/u.test(line)), '.gitignore keeps config.json tracked');
  assert.doesNotMatch(notes, /gitignored|git-ignored|ignored by git/iu);
  assert.match(notes, /config\.json/u);
  assert.match(notes, /tracked|committed/iu);
  assert.match(notes, /PUBLIC/u);
  assert.match(fs.readFileSync(path.join(root, '.vercelignore'), 'utf8'), /^!\/config\.json$/mu, 'config.json is deployed');
  assert.deepEqual(Object.keys(example).filter((key) => !key.startsWith('_comment')).sort(), ['anonKey', 'url']);
});
