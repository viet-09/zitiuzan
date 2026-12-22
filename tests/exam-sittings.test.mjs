// v60 (carry-over 4): a sheet handed in as "Thi thật" is stored as real only for a sitting
// exam-fetch started and no answer was shown during. The shipped handlers (see
// tests/helpers/edge-function.mjs) and static checks of 20261221090000_exam_sittings.sql, its
// mirror in supabase/schema.sql, its rollback and scripts/verify-schema.mjs. The SQL runs
// against a real Postgres in tests/exam-sittings.db.test.mjs (needs SCHEMA_TEST_PG).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEdgeFunction, post } from './helpers/edge-function.mjs';
import { MODE_NOTES, cleanSittingId, storedExamMode } from '../supabase/functions/_shared/exam-rules.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const USER_ID = '00000000-0000-4000-8000-000000000001';
const SITTING_ID = '6f1c2d3e-4b5a-4c6d-8e7f-90a1b2c3d4e5';
/** The handlers run in their own realm: compare their objects as plain JSON. */
const plain = (value) => JSON.parse(JSON.stringify(value));

function fakeClient({ rows = {}, rpc = {}, insertError = null } = {}) {
  const log = { rpc: [], insert: [] };
  return {
    log,
    auth: { getUser: async () => ({ data: { user: { id: USER_ID } }, error: null }) },
    async rpc(name, args) {
      log.rpc.push({ name, args });
      const handler = rpc[name];
      if (!handler) return { data: null, error: { message: `Could not find the function public.${name}`, code: 'PGRST202' } };
      return handler(args);
    },
    from(table) {
      let inserting = false;
      const query = {
        select() { return query; },
        eq() { return query; },
        maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
        single: async () => (inserting && insertError ? { data: null, error: insertError } : inserting ? { data: { id: 'attempt-1', created_at: '2026-12-19T00:00:00Z' }, error: null } : { data: rows[table] ?? null, error: null }),
        insert(row) { inserting = true; log.insert.push({ table, row }); return query; },
        then: undefined,
      };
      return query;
    },
  };
}

const content = {
  level: 'N2', sitting: '2024-07',
  sections: [{ id: 'reading', parts: [{ part: '問題10', questions: [6, 7].map((number) => ({ number, prompt: `読${number}`, options: ['正', '誤'], answerIndex: 1, referenceNote: 'key note' })) }] }],
};

test('storedExamMode: "real" holds only for a clean sitting; a v59 database keeps the client\'s word', () => {
  assert.deepEqual(storedExamMode('practice', 'clean'), { mode: 'practice', note: '' });
  assert.deepEqual(storedExamMode('real', 'clean'), { mode: 'real', note: '' });
  assert.deepEqual(storedExamMode('real', 'checked'), { mode: 'practice', note: 'checked' });
  assert.deepEqual(storedExamMode('real', 'unknown'), { mode: 'practice', note: 'unverified' });
  assert.deepEqual(storedExamMode('real', null), { mode: 'real', note: '' });
  assert.deepEqual(storedExamMode(undefined, 'unknown'), { mode: 'practice', note: 'unverified' });
  assert.equal(cleanSittingId(SITTING_ID.toUpperCase()), SITTING_ID);
  for (const bad of ['', 'x', 42, null, `${SITTING_ID}'--`, '../etc']) assert.equal(cleanSittingId(bad), null);
});

test('exam-fetch starts a real sitting and returns its id; nothing else changes, and practice starts none', async () => {
  const client = fakeClient({ rows: { exam_content: { content } }, rpc: { start_exam_sitting: async () => ({ data: SITTING_ID, error: null }) } });
  const handle = loadEdgeFunction('exam-fetch', { createClient: () => client });
  const real = await (await handle(post({ level: 'N2', sitting: '2024-07', start: 'real' }))).json();
  assert.equal(real.sitting_id, SITTING_ID);
  assert.deepEqual(plain(client.log.rpc), [{ name: 'start_exam_sitting', args: { p_user_id: USER_ID, p_level: 'N2', p_sitting: '2024-07' } }]);
  assert.ok(!JSON.stringify(real).includes('answerIndex') && !JSON.stringify(real).includes('key note'), 'still no key');
  const practice = await (await handle(post({ level: 'N2', sitting: '2024-07' }))).json();
  assert.equal(practice.sitting_id, undefined);
  assert.equal(client.log.rpc.length, 1);
  // A v59 database: served as before, without an id.
  const old = fakeClient({ rows: { exam_content: { content } } });
  const served = await (await loadEdgeFunction('exam-fetch', { createClient: () => old })(post({ level: 'N2', sitting: '2024-07', start: 'real' }))).json();
  assert.equal(served.sitting_id, undefined);
  assert.equal(served.sections.length, 1);
});

test('exam-check marks the learner\'s open real sittings of that exam, after a check is spent', async () => {
  const client = fakeClient({
    rows: { exam_content: { content } },
    rpc: { consume_exam_checks: async () => ({ data: 3, error: null }), mark_exam_sittings_checked: async () => ({ data: 1, error: null }) },
  });
  const res = await loadEdgeFunction('exam-check', { createClient: () => client })(post({ level: 'N2', sitting: '2024-07', section: 'reading', part: '問題10', number: 6, selectedIndex: 0 }));
  assert.equal(res.status, 200);
  assert.deepEqual(client.log.rpc.map((call) => call.name), ['consume_exam_checks', 'mark_exam_sittings_checked']);
  assert.deepEqual(plain(client.log.rpc[1].args), { p_user_id: USER_ID, p_level: 'N2', p_sitting: '2024-07' });
  // A blank answer reveals nothing and marks nothing.
  const blank = fakeClient({ rows: { exam_content: { content } }, rpc: { consume_exam_checks: async () => ({ data: 1, error: null }) } });
  await loadEdgeFunction('exam-check', { createClient: () => blank })(post({ level: 'N2', sitting: '2024-07', section: 'reading', part: '問題10', number: 6 }));
  assert.deepEqual(blank.log.rpc, []);
  // Without the v60 migration the check is still answered.
  const old = fakeClient({ rows: { exam_content: { content } }, rpc: { consume_exam_checks: async () => ({ data: 1, error: null }) } });
  const answered = await loadEdgeFunction('exam-check', { createClient: () => old })(post({ level: 'N2', sitting: '2024-07', section: 'reading', part: '問題10', number: 6, selectedIndex: 1 }));
  assert.equal((await answered.json()).check.is_correct, true);
});

async function handIn(verdict, body = {}) {
  const rpc = { close_exam_sitting: async () => ({ data: null, error: null }) };
  if (verdict) rpc.exam_sitting_verdict = async () => ({ data: verdict, error: null });
  const client = fakeClient({ rows: { exam_content: { content } }, rpc });
  const res = await loadEdgeFunction('exam-review', { createClient: () => client })(post({ level: 'N2', sitting: '2024-07', answers: [{ section: 'reading', part: '問題10', number: 6, selectedIndex: 1 }], ...body }));
  assert.equal(res.status, 200);
  return { data: await res.json(), client };
}

test('exam-review stores "real" only for a clean sitting, spends its id, and says why otherwise', async () => {
  const clean = await handIn('clean', { mode: 'real', sitting_id: SITTING_ID });
  assert.equal(clean.data.mode, 'real');
  assert.equal(clean.data.mode_note, undefined);
  assert.equal(clean.client.log.insert[0].row.mode, 'real');
  assert.deepEqual(clean.client.log.rpc.map((call) => call.name), ['exam_sitting_verdict', 'close_exam_sitting']);
  assert.deepEqual(plain(clean.client.log.rpc[0].args), { p_user_id: USER_ID, p_id: SITTING_ID, p_level: 'N2', p_sitting: '2024-07' });

  const peeked = await handIn('checked', { mode: 'real', sitting_id: SITTING_ID });
  assert.equal(peeked.data.mode, 'practice');
  assert.equal(peeked.client.log.insert[0].row.mode, 'practice');
  assert.equal(peeked.data.mode_note, MODE_NOTES.checked);

  // No id (a v59 client, or one that skipped exam-fetch), or a forged one: practice.
  for (const body of [{ mode: 'real' }, {}, { mode: 'real', sitting_id: 'not-an-id' }]) {
    const { data, client } = await handIn('unknown', body);
    assert.equal(data.mode, 'practice');
    assert.equal(data.mode_note, MODE_NOTES.unverified);
    assert.equal(client.log.rpc[0].args.p_id, null);
    assert.ok(!client.log.rpc.some((call) => call.name === 'close_exam_sitting'), 'nothing to spend');
  }
  // Practice asks nothing.
  const practice = await handIn('clean', { mode: 'practice', sitting_id: SITTING_ID });
  assert.equal(practice.data.mode, 'practice');
  assert.ok(!practice.client.log.rpc.some((call) => call.name === 'exam_sitting_verdict'));
});

test('the same hand-in sent again gets the stored attempt back, not a second one', async () => {
  const first = await handIn('clean', { mode: 'real', sitting_id: SITTING_ID });
  assert.equal(first.client.log.insert[0].row.id, SITTING_ID, 'stored under the id this server issued');
  assert.equal((await handIn('checked', { mode: 'real', sitting_id: SITTING_ID })).client.log.insert[0].row.id, SITTING_ID);
  // v90: handed in more than 12 hours after its start (or with an id this server never gave), it is
  // stored as practice, under the id it came with: sent again, it was stored twice.
  const late = (await handIn('unknown', { mode: 'real', sitting_id: SITTING_ID })).client.log.insert[0].row;
  assert.deepEqual([late.id, late.mode], [SITTING_ID, 'practice']);
  // Without a sitting record (a v59 database) a real one never takes the client's id.
  assert.equal((await handIn(null, { mode: 'real', sitting_id: SITTING_ID })).client.log.insert[0].row.id, undefined);
  // v86: a practice sheet has an id of its own, made on the device: it counts for nothing.
  const practice = (await handIn(null, { mode: 'practice', sitting_id: SITTING_ID })).client.log.insert[0].row;
  assert.deepEqual([practice.id, practice.mode], [SITTING_ID, 'practice']);
  assert.equal((await handIn(null, { mode: 'practice' })).client.log.insert[0].row.id, undefined, 'an older client sends none');

  const stored = { ...first.client.log.insert[0].row, created_at: '2026-12-19T00:00:00Z' };
  for (const [mode, row, note] of [['real', stored, undefined], ['real', { ...stored, mode: 'practice' }, MODE_NOTES.again], ['practice', { ...stored, mode: 'practice' }, undefined]]) {
    const client = fakeClient({ rows: { exam_content: { content }, exam_attempts: row } });
    const res = await loadEdgeFunction('exam-review', { createClient: () => client })(post({ level: 'N2', sitting: '2024-07', answers: [], mode, sitting_id: SITTING_ID }));
    const again = await res.json();
    assert.equal(again.session_id, SITTING_ID);
    assert.deepEqual(plain(again.score), plain(first.data.score), 'the first grade stands');
    assert.equal(again.mode_note, note);
    assert.deepEqual([client.log.insert, client.log.rpc], [[], []], 'nothing stored, nothing spent');
  }

  // Sent twice at once: the other request stored it between this one's look and its insert.
  let looks = 0;
  const client = fakeClient({
    rows: { exam_content: { content }, get exam_attempts() { looks += 1; return looks > 1 ? stored : null; } },
    rpc: { exam_sitting_verdict: async () => ({ data: 'clean', error: null }) },
    insertError: { code: '23505', message: 'duplicate key value violates unique constraint "exam_attempts_pkey"' },
  });
  const res = await loadEdgeFunction('exam-review', { createClient: () => client })(post({ level: 'N2', sitting: '2024-07', answers: [], mode: 'real', sitting_id: SITTING_ID }));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).session_id, SITTING_ID);
});

test('exam-review on a database without the v60 migration keeps the client\'s mode', async () => {
  const { data } = await handIn(null, { mode: 'real', sitting_id: SITTING_ID });
  assert.equal(data.mode, 'real');
  assert.equal(data.mode_note, undefined);
});

// ── the migration ─────────────────────────────────────────────────────────────

const MIGRATION = 'supabase/migrations/20261221090000_exam_sittings.sql';
const migration = read(MIGRATION);
const schema = read('supabase/schema.sql');
const rollback = read('supabase/rollback/20261221_exam_sittings.sql');
const FUNCTIONS = ['start_exam_sitting', 'mark_exam_sittings_checked', 'exam_sitting_verdict', 'close_exam_sitting'];

function fnBody(sql, name) {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} must be defined`);
  return sql.slice(start, sql.indexOf('$$;', sql.indexOf('$$', start) + 2));
}

test('it says that it needs the exam scoring migration first', () => {
  assert.match(migration, /apply supabase\/migrations\/20261220090000_exam_scoring\.sql before 20261221090000_exam_sittings\.sql/);
});

test('every statement is mirrored in schema.sql, function bodies included, each defined once; re-runnable', () => {
  const statements = migration.split('\n').filter((line) => /^(alter|create|revoke|grant|drop|update) /.test(line));
  assert.ok(statements.length >= 12);
  for (const line of statements) assert.ok(schema.includes(line), `schema.sql lacks: ${line}`);
  for (const name of FUNCTIONS) {
    assert.equal(fnBody(schema, name), fnBody(migration, name), `${name} differs`);
    assert.equal(schema.split(`create or replace function public.${name}(`).length, 2, `${name} defined once`);
    assert.match(fnBody(migration, name), /security definer set search_path = public, pg_temp/);
  }
  for (const line of migration.split('\n')) {
    if (/^create table /.test(line)) assert.match(line, /create table if not exists/);
    if (/^create index /.test(line)) assert.match(line, /create index if not exists/);
    if (/^create (or replace )?function /.test(line)) assert.match(line, /create or replace function/);
  }
});

test('the sittings are closed to browsers', () => {
  for (const [name, sql] of [['migration', migration], ['schema.sql', schema]]) {
    assert.match(sql, /alter table public\.exam_sittings enable row level security;/, name);
    assert.match(sql, /revoke all on public\.exam_sittings from public, anon, authenticated;/, name);
    for (const fn of ['start_exam_sitting\\(uuid, text, text\\)', 'mark_exam_sittings_checked\\(uuid, text, text\\)', 'exam_sitting_verdict\\(uuid, uuid, text, text\\)', 'close_exam_sitting\\(uuid, uuid\\)']) {
      assert.match(sql, new RegExp(`revoke all on function public\\.${fn} from public, anon, authenticated;`), `${name} ${fn}`);
      assert.match(sql, new RegExp(`grant execute on function public\\.${fn} to service_role;`), `${name} ${fn}`);
    }
  }
  assert.doesNotMatch(migration, /create policy/);
});

test('the rollback drops only the v60 objects', () => {
  for (const name of FUNCTIONS) assert.match(rollback, new RegExp(`drop function if exists public\\.${name}\\(`));
  assert.match(rollback, /drop table if exists public\.exam_sittings;/);
  assert.doesNotMatch(rollback, /exam_attempts|exam_check_ledger|consume_exam_checks/);
});

test('scripts/verify-schema.mjs reports the v60 schema on both paths', () => {
  const script = read('scripts/verify-schema.mjs');
  assert.match(script, /const examSittingsQuery = `/);
  assert.match(script, /'exam_sittings', \$\{examSittingsQuery\}/);
  assert.match(script, /EXAM SITTINGS \(20261221090000\)/);
  assert.equal((script.match(/reportExamSittings\(/g) || []).length, 3, 'defined once, called on both paths');
});

test('the functions that use the sittings are the ones to redeploy', () => {
  assert.match(read('supabase/functions/exam-fetch/index.ts'), /rpc\('start_exam_sitting'/);
  assert.match(read('supabase/functions/exam-check/index.ts'), /rpc\('mark_exam_sittings_checked'/);
  const review = read('supabase/functions/exam-review/index.ts');
  assert.match(review, /rpc\('exam_sitting_verdict'/);
  assert.match(review, /rpc\('close_exam_sitting'/);
});
