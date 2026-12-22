// v85 (20261223090000_study_items) against a real Postgres: the sets kept a row an item, saved
// sentences and shadowing ratings. A learner's devices send what changed and get what changed;
// nobody reads or writes the table itself. Skipped without SCHEMA_TEST_PG:
//
//   SCHEMA_TEST_PG='postgres://postgres@localhost:5432/postgres' node --test tests/study-items.db.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { openSchemaDb, refused, skip } from './helpers/schema-db.mjs';

const DB = `study_items_${process.pid}`;
const A = '00000000-0000-4000-8000-0000000000a5';
const B = '00000000-0000-4000-8000-0000000000b5';

let ctx;

test.before(async () => {
  if (skip) return;
  ctx = await openSchemaDb(DB);
  await ctx.db.query(`insert into auth.users (id) values ('${A}'), ('${B}')`);
});

test.after(async () => {
  if (skip) return;
  await ctx?.close();
});

const merge = (user, changes, since = 0) => ctx.as('authenticated', user, async (q) => (
  (await q('select public.merge_study_items($1::jsonb, $2) as result', [JSON.stringify(changes), since])).rows[0].result), { commit: true });
const set = (kind, items) => ({ [kind]: { s: items } });
const reset = () => ctx.db.query('delete from public.user_study_items');

test('a learner reaches their own items through the function, and no browser reaches the table', { skip }, async () => {
  await reset();
  await merge(A, set('savedSentences', { 'mined:1': { t: 5, v: { text: '文' } } }));
  assert.deepEqual((await merge(B, {})).doc, {}, "B sees nothing of A's");
  assert.deepEqual((await merge(A, {})).doc, { savedSentences: { t: 5, s: { 'mined:1': { t: 5, v: { text: '文' } } } } });
  for (const [role, user] of [['authenticated', A], ['anon', null]]) {
    await ctx.as(role, user, async (q) => {
      await refused(q('select * from public.user_study_items'), /permission denied/);
      await refused(q(`insert into public.user_study_items values ('${A}', 'x', 'y', 1, '1', 1)`), /permission denied/);
      await refused(q('update public.user_study_items set t = 9'), /permission denied/);
      await refused(q('delete from public.user_study_items'), /permission denied/);
    });
  }
  await ctx.as('anon', null, (q) => refused(q(`select public.merge_study_items('{}', 0)`), /permission denied/));
  await ctx.as('authenticated', null, (q) => refused(q(`select public.merge_study_items('{}', 0)`), /Authentication required/));
});

test('a device gets what changed after its cursor, not its own changes back, and misses nothing', { skip }, async () => {
  await reset();
  const first = await merge(A, set('savedSentences', { a: { t: 1, v: 1 }, b: { t: 1, v: 1 } }));
  assert.deepEqual(first.doc, {}, 'what it just sent is not sent back');
  assert.ok(first.cursor > 0);
  const again = await merge(A, {}, first.cursor);
  assert.deepEqual([again.doc, again.cursor], [{}, first.cursor], 'nothing new');
  // Several merges within one millisecond still get later stamps, one after the other.
  let cursor = first.cursor;
  for (let i = 0; i < 20; i += 1) {
    const next = await merge(A, set('shadowing', { [`t|${i}`]: { t: 2 + i, v: 'ok' } }), cursor);
    assert.ok(next.cursor > cursor, `merge ${i}`);
    assert.deepEqual(next.doc, {});
    cursor = next.cursor;
  }
  const other = await merge(A, {}, first.cursor);
  assert.deepEqual(Object.keys(other.doc), ['shadowing']);
  assert.equal(Object.keys(other.doc.shadowing.s).length, 20);
  assert.equal(other.doc.shadowing.t, 21, 'the newest time of what is sent');
});

test('the newest change wins; one that loses gets the winner back; the clock is the server\'s', { skip }, async () => {
  await reset();
  const { cursor } = await merge(A, set('savedSentences', { a: { t: 100, v: 'new' } }));
  const lost = await merge(A, set('savedSentences', { a: { t: 50, v: 'old' } }), cursor);
  assert.deepEqual(lost.doc.savedSentences.s, { a: { t: 100, v: 'new' } });
  assert.equal(lost.cursor, cursor, 'nothing was written');
  // The same time: the larger JSON text, byte by byte, so every device settles on the same one.
  await merge(A, set('savedSentences', { a: { t: 100, v: 'zz' } }));
  assert.equal((await merge(A, {})).doc.savedSentences.s.a.v, 'zz');
  // A removal is a change like any other, and a later one brings the item back.
  await merge(A, set('savedSentences', { a: { t: 200, v: null } }));
  assert.deepEqual((await merge(A, {})).doc.savedSentences.s.a, { t: 200, v: null });
  await merge(A, set('savedSentences', { a: { t: 300 } }));
  assert.equal((await merge(A, {})).doc.savedSentences.s.a.v, null, 'no value is a removal too');
  // A device whose clock runs a year ahead cannot win for a year.
  const ahead = await merge(A, set('savedSentences', { b: { t: Date.now() + 365 * 86_400_000, v: 1 }, c: { t: -5.5, v: 1 } }));
  const { b, c } = (await merge(A, {})).doc.savedSentences.s;
  assert.ok(b.t <= ahead.now && ahead.now - b.t < 60_000);
  assert.equal(c.t, 0);
});

test('two devices merging at the same moment wait for each other', { skip }, async () => {
  await reset();
  const { default: pg } = await import('pg');
  const url = new URL(process.env.SCHEMA_TEST_PG);
  url.pathname = `/${DB}`;
  const clients = await Promise.all(Array.from({ length: 6 }, async () => {
    const client = new pg.Client({ connectionString: url.toString() });
    await client.connect();
    await client.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: A, role: 'authenticated' })]);
    await client.query('set role authenticated');
    return client;
  }));
  try {
    const cursors = await Promise.all(clients.map(async (client, i) => {
      const mine = [];
      for (let n = 0; n < 10; n += 1) {
        const { rows: [row] } = await client.query('select public.merge_study_items($1::jsonb, 0) as r', [JSON.stringify(set('shadowing', { [`${i}|${n}`]: { t: 1, v: 'ok' } }))]);
        mine.push(row.r.cursor);
      }
      return mine;
    }));
    const all = cursors.flat();
    assert.equal(new Set(all).size, all.length, 'every merge has a stamp of its own');
    const { rows: [{ n }] } = await ctx.db.query('select count(*)::int as n from public.user_study_items');
    assert.equal(n, 60);
  } finally {
    await Promise.all(clients.map((client) => client.end()));
  }
});

test('malformed or oversized changes are refused whole', { skip }, async () => {
  await reset();
  await ctx.as('authenticated', A, async (q) => {
    const bad = [
      '[1]', '"x"', '{"Bad": {"s": {}}}', '{"ok": 1}', '{"ok": {"t": 1}}', '{"ok": {"s": [1]}}',
      '{"ok": {"s": {"": {"t": 1}}}}', `{"ok": {"s": {"${'x'.repeat(161)}": {"t": 1}}}}`, '{"ok": {"s": {"a": 1}}}',
      '{"ok": {"s": {"a": {"v": 1}}}}', '{"ok": {"s": {"a": {"t": "1"}}}}',
      JSON.stringify(set('ok', { fine: { t: 1, v: 1 }, a: { t: 1, v: 'x'.repeat(4001) } })),
      JSON.stringify(set('ok', Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`i${i}`, { t: 1, v: 'x'.repeat(2600) }])))),
    ];
    for (const changes of bad) await refused(q('select public.merge_study_items($1::jsonb, 0)', [changes]), /study_items_invalid/);
    assert.deepEqual((await q('select public.merge_study_items(null, null) as r')).rows[0].r.doc, {}, 'nothing was kept of them');
  });
});

test('6,000 rows a learner: the oldest removals make room, then the oldest mistakes, then more is refused', { skip }, async () => {
  await reset();
  await ctx.db.query(`insert into public.user_study_items
    select '${A}'::uuid, 'savedSentences', 'i' || n, n, case when n <= 3 then 'null'::jsonb else '1'::jsonb end, n from generate_series(1, 6000) as n`);
  await merge(A, set('savedSentences', { x: { t: 9000, v: 1 }, y: { t: 9001, v: 1 } }));
  const { rows } = await ctx.db.query(`select item from public.user_study_items where v = 'null'::jsonb`);
  assert.deepEqual(rows.map((row) => row.item), ['i3']);
  await merge(A, set('savedSentences', { z: { t: 9002, v: 1 } }));
  await assert.rejects(merge(A, set('savedSentences', { full: { t: 9003, v: 1 } })), /study_items_full/);
  // An old mistake gives way to a new card, never the other way round.
  await ctx.db.query(`update public.user_study_items set kind = 'notebook' where user_id = '${A}' and item in ('i7', 'i9')`);
  await merge(A, set('savedSentences', { full: { t: 9003, v: 1 } }));
  assert.deepEqual((await ctx.db.query(`select item from public.user_study_items where kind = 'notebook'`)).rows.map((row) => row.item), ['i9']);
  await merge(A, set('savedSentences', { x: { t: 9004, v: 2 } }));
  assert.equal((await ctx.db.query('select count(*)::int as n from public.user_study_items')).rows[0].n, 6000, 'a change to an item already there is still taken');
  await merge(B, set('savedSentences', { other: { t: 1, v: 1 } }));
});

test('v86: the notebook moves from the document to rows, where every device finds it, and back on a rollback', { skip }, async () => {
  await reset();
  const migration = ctx.read('supabase/migrations/20261223120000_notebook_items.sql');
  const verify = /const notebookItemsQuery = `([\s\S]*?)`;/.exec(ctx.read('scripts/verify-schema.mjs'))[1];
  const state = async () => (await ctx.db.query(`select ${verify} as state`)).rows[0].state;
  const document = async () => (await ctx.db.query(`select doc from public.user_study_state where user_id = '${A}'`)).rows[0].doc;
  const mergeState = (changes) => ctx.as('authenticated', A, (q) => q('select public.merge_study_state($1::jsonb)', [JSON.stringify(changes)]), { commit: true });
  const rate = { t: 5, v: 1.25 };
  await ctx.db.query('insert into public.user_study_state (user_id, doc) values ($1, $2)', [A, { listeningRate: rate, notebook: { t: 30, s: {
    'k1d1:q0': { t: 10, v: [0, 1, 0] }, 'k1d1:q1': { t: 30, v: [2, 1, 0] }, 'k1d1:q2': { t: 20, v: null } } } }]);
  // This device has asked before the move, and answered one of the entries since.
  const { cursor } = await merge(A, set('notebook', { 'k1d1:q0': { t: 25, v: [1, 1, 0] } }));
  assert.deepEqual(await state(), { document_takes_notebook: false, documents_with_notebook: 1, has_sessions_index: true });
  await ctx.db.query(migration);
  assert.deepEqual(await state(), { document_takes_notebook: false, documents_with_notebook: 0, has_sessions_index: true });
  assert.deepEqual(await document(), { listeningRate: rate });
  assert.deepEqual((await merge(A, {}, cursor)).doc.notebook.s, { 'k1d1:q1': { t: 30, v: [2, 1, 0] } }, 'the newer answer stands, and what moved is new to it');
  // A device still on v85 puts its notebook in the document: only the rest is taken.
  await mergeState({ notebook: { t: 40, s: { 'k1d1:q9': { t: 40, v: [0, 1, 0] } } }, listeningRate: { t: 40, v: 0.75 } });
  assert.deepEqual(await document(), { listeningRate: { t: 40, v: 0.75 } });
  await ctx.db.query(migration);
  assert.equal((await ctx.db.query(`select count(*)::int as n from public.user_study_items where kind = 'notebook'`)).rows[0].n, 2);
  // Back to v85: the document holds the newest entries again, and takes new ones.
  await ctx.db.query(ctx.read('supabase/rollback/20261223_notebook_items.sql'));
  assert.deepEqual((await document()).notebook, { t: 30, s: { 'k1d1:q0': { t: 25, v: [1, 1, 0] }, 'k1d1:q1': { t: 30, v: [2, 1, 0] } } });
  await mergeState({ notebook: { t: 50, s: { 'k1d1:q9': { t: 50, v: [0, 1, 0] } } } });
  assert.equal(Object.keys((await document()).notebook.s).length, 3);
  await ctx.db.query(migration);
  assert.equal((await state()).documents_with_notebook, 0);
});

test('it goes with the account, runs again cleanly, is found by verify-schema, and the rollback removes it', { skip }, async () => {
  await ctx.db.query(`delete from auth.users where id = '${B}'`);
  assert.equal((await ctx.db.query(`select count(*)::int as n from public.user_study_items where user_id = '${B}'`)).rows[0].n, 0);
  const verify = /const studyItemsQuery = `([\s\S]*?)`;/.exec(ctx.read('scripts/verify-schema.mjs'))[1];
  const state = async () => (await ctx.db.query(`select ${verify} as state`)).rows[0].state;
  await ctx.db.query(ctx.read('supabase/migrations/20261223090000_study_items.sql'));
  assert.deepEqual(await state(), { has_study_items_table: true, has_merge_items_rpc: true, browser_can_touch_study_items: false });
  await ctx.db.query(ctx.read('supabase/rollback/20261223_study_items.sql'));
  assert.deepEqual(await state(), { has_study_items_table: false, has_merge_items_rpc: false, browser_can_touch_study_items: false });
});
