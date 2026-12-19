// config.example.json documents config.json; what it says about that file must match the repo
// (v57: it used to claim config.json "is .gitignored", while .gitignore tracks it on purpose).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const example = JSON.parse(read('config.example.json'));
const notes = Object.entries(example).filter(([key]) => key.startsWith('_comment')).map(([, value]) => value).join('\n');
const gitignore = read('.gitignore').split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));

test('config.example.json never says config.json is git-ignored, since it is tracked', () => {
  assert.ok(!gitignore.some((line) => /^\/?config\.json$/u.test(line)), '.gitignore keeps config.json tracked');
  assert.doesNotMatch(notes, /gitignored|git-ignored|ignored by git/iu);
});

test('config.example.json says config.json is committed and deployed as is, and holds only public values', () => {
  assert.match(notes, /config\.json/u);
  assert.match(notes, /tracked|committed/iu);
  assert.match(notes, /public/iu);
  assert.match(read('.vercelignore'), /^!\/config\.json$/mu, 'config.json is deployed');
  assert.deepEqual(Object.keys(example).filter((key) => !key.startsWith('_comment')).sort(), ['anonKey', 'url']);
  assert.deepEqual(Object.keys(JSON.parse(read('config.json'))).sort(), ['anonKey', 'url']);
});
