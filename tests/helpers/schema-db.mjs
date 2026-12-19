// A scratch database with the real schema, for the *.db.test.mjs files: a minimal
// stand-in for what Supabase provides (the anon/authenticated/service_role roles,
// auth.users, auth.uid() read from the request JWT claims, storage.buckets and
// Supabase's default privileges), every migration in order, then schema.sql twice,
// exactly as an operator would. Needs SCHEMA_TEST_PG (a Postgres 14+ superuser URL).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import pg from 'pg';

export const ADMIN_URL = process.env.SCHEMA_TEST_PG;
export const skip = ADMIN_URL ? false : 'set SCHEMA_TEST_PG to a scratch Postgres superuser URL';

const STUB = `
create schema auth;
create schema storage;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
$$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
create table storage.buckets (id text primary key, name text, public boolean default false);
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`;

const ROLES = `
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
end $$;`;

/**
 * Creates Supabase's browser roles once per cluster. Roles are cluster-wide and the
 * *.db.test.mjs files run in parallel, so creation is serialised by an advisory lock
 * taken on the admin connection (advisory locks are per database: always the same one).
 */
export async function ensureRoles(admin) {
  await admin.query('select pg_advisory_lock(52052052)');
  try {
    await admin.query(ROLES);
  } finally {
    await admin.query('select pg_advisory_unlock(52052052)');
  }
}

function dbUrl(name) {
  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  return url.toString();
}

const read = (relative) => readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8');

/** Creates the database `name` with the full schema; returns { db, close, as, migrations }. */
export async function openSchemaDb(name, { through = null } = {}) {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await ensureRoles(admin);
  await admin.query(`drop database if exists ${name}`);
  await admin.query(`create database ${name}`);
  const db = new pg.Client({ connectionString: dbUrl(name) });
  await db.connect();
  await db.query(STUB);
  const dir = new URL('../../supabase/migrations/', import.meta.url);
  const files = readdirSync(dir).filter((file) => file.endsWith('.sql')).sort();
  for (const file of files) {
    if (through && file > through) break;
    await db.query(readFileSync(new URL(file, dir), 'utf8'));
  }
  if (!through) {
    const schema = read('supabase/schema.sql');
    await db.query(schema);
    await db.query(schema); // idempotent
  }

  /** Run `fn` inside a transaction as `role`, with `sub` as the JWT subject; rolled back unless `commit`. */
  async function as(role, sub, fn, { commit = false } = {}) {
    await db.query('begin');
    let ok = false;
    try {
      await db.query(`select set_config('request.jwt.claims', $1, true)`, [sub ? JSON.stringify({ sub, role }) : '']);
      await db.query(`set local role ${role}`);
      const q = async (sql, params) => {
        await db.query('savepoint step');
        try {
          const result = await db.query(sql, params);
          await db.query('release savepoint step');
          return result;
        } catch (error) {
          await db.query('rollback to savepoint step');
          throw error;
        }
      };
      const result = await fn(q);
      ok = true;
      return result;
    } finally {
      await db.query(commit && ok ? 'commit' : 'rollback');
    }
  }

  async function close() {
    await db.end();
    await admin.query(`drop database if exists ${name}`);
    await admin.end();
  }
  return { db, as, close, read };
}

export async function refused(promise, pattern) {
  await assert.rejects(promise, pattern);
}
