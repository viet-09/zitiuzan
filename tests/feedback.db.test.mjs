// v79 (20261222150000_feedback) against a real Postgres: a learner sends a message and reads
// their own, and nothing else; the server alone answers it. Skipped without SCHEMA_TEST_PG:
//
//   SCHEMA_TEST_PG='postgres://postgres@localhost:5432/postgres' node --test tests/feedback.db.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { openSchemaDb, refused, skip } from './helpers/schema-db.mjs';

const DB = `feedback_${process.pid}`;
const A = '00000000-0000-4000-8000-0000000000af';
const B = '00000000-0000-4000-8000-0000000000bf';
const SEND = 'insert into public.app_feedback (message, context) values ($1, $2)';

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

test('a learner sends feedback, the server answers it, and only the sender reads both', { skip }, async () => {
  await ctx.as('authenticated', A, (q) => q(SEND, ['Nút Gửi không bấm được', { v: '79', page: '#/' }]), { commit: true });
  await ctx.as('authenticated', B, (q) => q(SEND, ['Muốn có thêm bài nghe', {}]), { commit: true });
  const { rows: [mine] } = await ctx.db.query('select * from public.app_feedback where user_id = $1', [A]);
  assert.deepEqual([mine.message, mine.context, mine.status, mine.reply], ['Nút Gửi không bấm được', { v: '79', page: '#/' }, 'new', null]);

  await ctx.as('service_role', null, (q) => q(`update public.app_feedback set status = 'fixed', reply = 'Đã sửa ở v80' where id = $1`, [mine.id]), { commit: true });
  await ctx.as('authenticated', A, async (q) => {
    const { rows } = await q('select message, status, reply from public.app_feedback');
    assert.deepEqual(rows, [{ message: 'Nút Gửi không bấm được', status: 'fixed', reply: 'Đã sửa ở v80' }]);
  });
});

test('a browser sets no other column, changes nothing afterwards, and a visitor has no access', { skip }, async () => {
  await ctx.as('authenticated', A, async (q) => {
    for (const [column, value] of [['user_id', B], ['status', 'fixed'], ['reply', 'x'], ['created_at', '2020-01-01']]) {
      await refused(q(`insert into public.app_feedback (message, ${column}) values ('x', $1)`, [value]), /permission denied/);
    }
    await refused(q(`update public.app_feedback set message = 'x'`), /permission denied/);
    await refused(q('delete from public.app_feedback'), /permission denied/);
    await refused(q('truncate public.app_feedback'), /permission denied/);
  });
  await ctx.as('anon', null, async (q) => {
    await refused(q('select * from public.app_feedback'), /permission denied/);
    await refused(q(SEND, ['x', {}]), /permission denied/);
  });
});

test('size, status and row limits hold', { skip }, async () => {
  await ctx.as('authenticated', B, async (q) => {
    for (const [message, context] of [['', {}], [' \n ', {}], ['x'.repeat(2001), {}], ['x', { ua: 'x'.repeat(4000) }], ['x', '[1]']]) {
      await refused(q(SEND, [message, context]), /violates check constraint/);
    }
    await q(SEND, ['x'.repeat(2000), { ua: 'x'.repeat(3900) }]);
  });
  // Fill B to the 200-row total with old rows (outside the 24h rate window).
  // B has one stored message; the size probes above rolled back.
  await ctx.as('service_role', null, async (q) => {
    await q(`insert into public.app_feedback (user_id, message, created_at)
             select $1, 'x', now() - interval '2 days' from generate_series(1, 199)`, [B]);
  }, { commit: true });
  await ctx.as('authenticated', B, async (q) => {
    await refused(q(SEND, ['x', {}]), /row_limit_reached/);
  });
  await ctx.as('service_role', null, async (q) => {
    await refused(q(`update public.app_feedback set status = 'later'`), /violates check constraint/);
    await refused(q('update public.app_feedback set reply = $1', ['x'.repeat(501)]), /violates check constraint/);
  });
});

test('at most 20 in any rolling 24 hours; older rows free the window', { skip }, async () => {
  // A already has one recent message; add 19 more as the server.
  await ctx.as('service_role', null, async (q) => {
    await q(`insert into public.app_feedback (user_id, message) select $1, 'x' from generate_series(1, 19)`, [A]);
  }, { commit: true });
  await ctx.as('authenticated', A, async (q) => {
    await refused(q(SEND, ['thứ 21', {}]), /feedback_rate_limited/);
  });
  // Move one message outside the rolling window: sending works again.
  await ctx.db.query(`update public.app_feedback set created_at = now() - interval '24 hours 1 minute'
                       where id = (select min(id) from public.app_feedback where user_id = $1)`, [A]);
  await ctx.as('authenticated', A, async (q) => { await q(SEND, ['sau cửa sổ', {}]); });
  // Migration is idempotent and its rollback keeps every message.
  await ctx.db.query(ctx.read('supabase/migrations/20270101120000_feedback_rate_limit.sql'));
  const before = (await ctx.db.query('select count(*)::int as n from public.app_feedback where user_id = $1', [A])).rows[0].n;
  await ctx.db.query(ctx.read('supabase/rollback/20270101_feedback_rate_limit.sql'));
  assert.equal((await ctx.db.query('select count(*)::int as n from public.app_feedback where user_id = $1', [A])).rows[0].n, before);
  await ctx.db.query(ctx.read('supabase/migrations/20270101120000_feedback_rate_limit.sql'));
});

test('it goes with the account, runs again cleanly, and the rollback removes it', { skip }, async () => {
  await ctx.db.query(`delete from auth.users where id = '${B}'`);
  const { rows } = await ctx.db.query('select distinct user_id from public.app_feedback');
  assert.deepEqual(rows.map((row) => row.user_id), [A]);

  const verify = /const feedbackQuery = `([\s\S]*?)`;/.exec(ctx.read('scripts/verify-schema.mjs'))[1];
  const state = async () => (await ctx.db.query(`select ${verify} as state`)).rows[0].state;
  assert.deepEqual(await state(), { has_feedback_table: true, browser_can_answer_feedback: false, has_feedback_rate_limit: true });
  const kept = (await ctx.db.query('select count(*)::int as n from public.app_feedback')).rows[0].n;
  await ctx.db.query(ctx.read('supabase/migrations/20261222150000_feedback.sql'));
  assert.equal((await ctx.db.query('select count(*)::int as n from public.app_feedback')).rows[0].n, kept, 'kept by a second run');
  await ctx.db.query(ctx.read('supabase/rollback/20261222_feedback.sql'));
  assert.deepEqual(await state(), { has_feedback_table: false, browser_can_answer_feedback: false, has_feedback_rate_limit: false });
});
