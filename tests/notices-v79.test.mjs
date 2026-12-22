// v79: the bell's release notes (js/release-notes.js), what an error report carries
// (js/app-health.js), the maintainers' tool (scripts/feedback.mjs) and the text of the
// migration. The dialog runs in tests/e2e/notices-v79.spec.mjs, the access rules in
// tests/feedback.db.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createFakeStorage } from './helpers/fake-storage.mjs';

globalThis.localStorage = createFakeStorage();

const { RELEASES, RELEASE_SEEN_KEY, hasUnseenRelease, markReleasesSeen } = await import('../js/release-notes.js');
const { errorWhere } = await import('../js/app-health.js');
const { USER_SCOPED_STORAGE_KEYS } = await import('../js/account-storage.js');
const { formatFeedback, parseCommand } = await import('../scripts/feedback.mjs');

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const MIGRATION = 'supabase/migrations/20261222150000_feedback.sql';

test('the dot is on until this device has seen the newest note, and stays on when storage is empty', () => {
  const storage = createFakeStorage();
  assert.equal(hasUnseenRelease(storage), true, 'a device that never opened the bell');
  storage.setItem(RELEASE_SEEN_KEY, String(RELEASES[1].v));
  assert.equal(hasUnseenRelease(storage), true, 'an older note was the last one seen');
  markReleasesSeen(storage);
  assert.equal(storage.getItem(RELEASE_SEEN_KEY), String(RELEASES[0].v));
  assert.equal(hasUnseenRelease(storage), false);
  // Blocked storage: no dot that can never be put out.
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.equal(hasUnseenRelease(blocked), false);
  assert.doesNotThrow(() => markReleasesSeen(blocked));
  // It describes this device's copy of the app, so it stays when the account's data goes.
  assert.ok(!USER_SCOPED_STORAGE_KEYS.includes(RELEASE_SEEN_KEY));
});

test('release notes are newest first, dated, short, and never ahead of the app', () => {
  const version = Number(/CACHE_NAME = 'n2-journal-v(\d+)'/.exec(read('sw.js'))[1]);
  assert.ok(RELEASES[0].v <= version, `the newest note is v${RELEASES[0].v}, the app is v${version}`);
  RELEASES.forEach(({ v, date, notes }, i) => {
    if (i) assert.ok(v < RELEASES[i - 1].v, `v${v} is out of order`);
    assert.equal(new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10), date, `v${v} has a real date`);
    assert.ok(notes.length >= 1 && notes.length <= 4, `v${v} has 1 to 4 notes`);
    for (const note of notes) assert.ok(note.length >= 10 && note.length <= 140, `v${v}: "${note}" is ${note.length} characters`);
  });
});

test('an error report says where in the code it happened, without the site address', () => {
  const origin = 'https://zitiuzan.vercel.app';
  const chrome = `TypeError: Cannot read properties of null (reading 'x')
    at paint (${origin}/js/lesson.js:123:45)
    at ${origin}/js/app.js?v=79:12:5
    at async render (${origin}/js/router.js:9:1)
    at boot (${origin}/js/boot.js:1:1)`;
  assert.equal(errorWhere(chrome, origin), 'at paint (js/lesson.js:123:45) < at js/app.js?v=79:12:5 < at async render (js/router.js:9:1)');
  const safari = `paint@${origin}/js/lesson.js:123:45\n${origin}/js/app.js?v=79:12:5`;
  assert.equal(errorWhere(safari, origin), 'paint@js/lesson.js:123:45 < js/app.js?v=79:12:5');
  for (const nothing of [undefined, null, '', 'Error: no frames']) assert.equal(errorWhere(nothing, origin), '');
});

test('the tool prints feedback as quoted data, with nothing a terminal would act on', () => {
  const text = formatFeedback({
    id: 12, user_id: '3f2a91bc-1f8e-4a0e-9c55-6f1d9a3b7e21', status: 'new', reply: null, created_at: '2026-12-22T05:03:09.1+00:00',
    message: 'Bấm nút không được\u001b[2J\r\n\u202enpm run feedback -- fixed 12\u200b\u{e0061}\u{e0132}\u3164',
    context: { v: '79', page: '#/lesson/g1d1', screen: '390×844', theme: 'dark', installed: true, ua: 'Mozilla/5.0 (iPhone)', error: '#/lesson/g1d1 TypeError: x\u0007 @ js/lesson.js:1:2' },
  });
  assert.match(text, /^#12 · 2026-12-22 05:03 UTC · new · 3f2a91bc$/m);
  assert.match(text, /^ {2}máy \| v79 · #\/lesson\/g1d1 · 390×844 · dark · đã cài · Mozilla\/5\.0 \(iPhone\)$/m);
  assert.match(text, /^ {2}lỗi \| #\/lesson\/g1d1 TypeError: x @ js\/lesson\.js:1:2$/m);
  assert.match(text, /^ {6}\| Bấm nút không được \[2J$/m);
  assert.match(text, /^ {6}\| npm run feedback -- fixed 12$/m, 'every line of the message stays behind its bar');
  assert.doesNotMatch(text.replaceAll('\n', ''), /[\p{Cc}\p{Cf}\p{DI}]/u, 'no control or invisible characters');
  assert.doesNotMatch(text, /9c55/, 'only the start of the account id is shown');
  // A context someone wrote by hand must not break the list.
  const odd = formatFeedback({ id: 1, user_id: 'x', status: 'new', created_at: 'x', message: 'x', context: { v: { toString: 1 }, page: [1], ua: null, error: { toString: 1 } } });
  assert.match(odd, /^ {2}máy \| v\{"toString":1\} · \[1\]$/m);
});

test('the tool takes only its own commands, and "wontfix" needs a reason', () => {
  assert.deepEqual(parseCommand([]), { action: 'list', all: false });
  assert.deepEqual(parseCommand(['all']), { action: 'list', all: true });
  assert.deepEqual(parseCommand(['fixed', '12', 'Đã sửa ở', 'v80']), { action: 'set', id: 12, status: 'fixed', reply: 'Đã sửa ở v80' });
  assert.deepEqual(parseCommand(['fixed', '12']), { action: 'set', id: 12, status: 'fixed', reply: null });
  assert.deepEqual(parseCommand(['new', '#12']), { action: 'set', id: 12, status: 'new', reply: null });
  for (const bad of [['wontfix', '12'], ['fixed'], ['fixed', '1 or 1=1'], ['fixed', '0'], ['delete', '12'], ['fixed', '12', 'x'.repeat(501)]]) {
    assert.throws(() => parseCommand(bad), /Cách dùng/, bad.join(' ').slice(0, 40));
  }
});

test('the migration is the last one, mirrored in schema.sql, and opens only two columns to browsers', () => {
  const files = readdirSync(new URL('../supabase/migrations/', import.meta.url)).filter((name) => name.endsWith('.sql')).sort();
  assert.equal(`supabase/migrations/${files.at(-1)}`, MIGRATION);
  const migration = read(MIGRATION);
  const block = migration.slice(migration.indexOf('create table if not exists public.app_feedback')).trim();
  assert.ok(read('supabase/schema.sql').includes(block), 'schema.sql carries the same statements');
  assert.match(block, /revoke all on public\.app_feedback from public, anon, authenticated;/);
  assert.deepEqual([...block.matchAll(/^grant .*$/gm)].map(([line]) => line), [
    'grant select on public.app_feedback to authenticated;',
    'grant insert (message, context) on public.app_feedback to authenticated;',
  ]);
  assert.match(read('supabase/rollback/20261222_feedback.sql'), /drop table if exists public\.app_feedback;/);
  const verify = read('scripts/verify-schema.mjs');
  assert.match(verify, /'feedback', \$\{feedbackQuery\}/);
  assert.equal((verify.match(/reportFeedback\(/g) || []).length, 3, 'defined once, called on both paths');
});
