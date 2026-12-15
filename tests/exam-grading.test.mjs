import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';

// Run the actual Edge handler with isolated authentication and in-memory tables.
const source = readFileSync('supabase/functions/exam-review/index.ts', 'utf8');
const { code } = transformSync(source.replace(/^import .*createClient.*$/m, ''), { loader: 'ts' });
const first = { section: 'listening', part: '問題1', number: 1 };
const question = { number: 1, options: ['一', '二'], answerIndex: 0 };

async function submit(questions, answers) {
  const writes = [];
  const content = { sections: [{ id: first.section, parts: [{ part: first.part, questions }] }] };
  const client = {
    auth: { getUser: () => ({ data: { user: { id: 'test-user' } } }) },
    from() { return this; },
    select() { return this; },
    eq() { return this; },
    maybeSingle: () => ({ data: { content } }),
    insert(row) { writes.push(row); return this; },
    single: () => ({ data: { id: 'attempt' } }),
  };
  let handle;
  runInNewContext(code, {
    Response, createClient: () => client,
    Deno: { env: { get: () => 'fixture' }, serve: fn => { handle = fn; } },
  });
  const response = await handle(new Request('https://example.invalid/', {
    method: 'POST', headers: { Authorization: 'Bearer fixture' },
    body: JSON.stringify({ level: 'N2', sitting: '2099-07', answers }),
  }));
  return { status: response.status, data: await response.json(), writes };
}

test('duplicate source identifiers never produce a stored score', async () => {
  const result = await submit([question, question], [{ ...first, selectedIndex: 0 }]);
  assert.equal(result.status, 422);
  assert.equal(result.writes.length, 0);
});

test('grading rejects missing keys, ignores repeated answers and conceals skipped keys', async () => {
  const result = await submit([question, { ...question, number: 2 }, { ...question, number: 3, answerIndex: null }], [
    { ...first, selectedIndex: 0 }, { ...first, selectedIndex: 1 }, { ...first, number: 2, selectedIndex: 99 },
  ]);
  assert.equal(result.status, 200);
  assert.equal(result.data.score.max, 2);
  assert.equal(result.data.score.total, 1);
  assert.equal(result.data.detailed_review[1].correct_answer, '');
  assert.equal(result.writes.length, 1);
});
