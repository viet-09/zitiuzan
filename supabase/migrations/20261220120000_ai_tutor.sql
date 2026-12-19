-- supabase/migrations/20261220120000_ai_tutor.sql
--
-- v58: the AI tutor builds its prompts on the server, and answers a repeated
-- explanation from a shared cache for a day.
-- Idempotent: safe to run again, and safe to run after supabase/schema.sql (which mirrors
-- every statement below). Needs 20261218090000_abuse_limits.sql (consume_ai_budget) first.
-- Rollback: supabase/rollback/20261220_ai_tutor.sql.
--
-- ai_explanation_cache holds the text of an explanation the model wrote for a book item,
-- a tapped word or a tapped sentence, keyed by a SHA-256 of the exact prompt the server
-- built (supabase/functions/_shared/ai-cache.js). It holds no user id and no personal
-- data: gemini-proxy only caches modes whose prompt carries no chat history, no learner
-- memory and no typed answer. Rows expire after a day; expired rows are dropped as new
-- ones are written. Service role only: browsers can neither read nor write it.
--
-- Compatibility: v57 clients never touch it. The v58 gemini-proxy works without this
-- migration too — every cache call fails soft and the request goes to Gemini as before.

do $$
begin
  if to_regprocedure('public.consume_ai_budget(uuid,integer,integer)') is null then
    raise exception 'apply supabase/migrations/20261218090000_abuse_limits.sql before 20261220120000_ai_tutor.sql';
  end if;
end $$;

create table if not exists public.ai_explanation_cache (
  cache_key   text primary key check (cache_key ~ '^[0-9a-f]{64}$'),
  mode        text not null check (char_length(mode) between 1 and 40),
  body        text not null check (char_length(body) between 1 and 16000),
  hits        integer not null default 0 check (hits >= 0),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null
);
create index if not exists ai_explanation_cache_expires_idx on public.ai_explanation_cache (expires_at);
alter table public.ai_explanation_cache enable row level security;
-- No policy: browsers never read or write it, only gemini-proxy (service role) does.
revoke all on public.ai_explanation_cache from public, anon, authenticated;

-- The cached answer for a key, or null when there is none or it has expired.
create or replace function public.ai_cache_get(p_key text)
returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_body text;
begin
  update public.ai_explanation_cache
     set hits = hits + 1
   where cache_key = p_key and expires_at > now()
  returning body into v_body;
  return v_body;
end;
$$;
revoke all on function public.ai_cache_get(text) from public, anon, authenticated;
grant execute on function public.ai_cache_get(text) to service_role;

-- Stores an answer for p_ttl_seconds (1 minute to 7 days); a later answer for the
-- same key replaces it. Expired rows are dropped on the way, a few hundred at a time.
create or replace function public.ai_cache_put(p_key text, p_mode text, p_body text, p_ttl_seconds integer)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' then
    raise exception 'ai_cache_put: key must be a sha-256 hex digest';
  end if;
  if p_ttl_seconds is null or p_ttl_seconds < 60 or p_ttl_seconds > 604800 then
    raise exception 'ai_cache_put: ttl must be between 60 and 604800 seconds';
  end if;
  delete from public.ai_explanation_cache
   where cache_key in (select cache_key from public.ai_explanation_cache where expires_at <= now() limit 500);
  insert into public.ai_explanation_cache (cache_key, mode, body, expires_at)
  values (p_key, p_mode, p_body, now() + make_interval(secs => p_ttl_seconds))
  on conflict (cache_key) do update
    set mode = excluded.mode, body = excluded.body, hits = 0,
        created_at = now(), expires_at = excluded.expires_at;
end;
$$;
revoke all on function public.ai_cache_put(text, text, text, integer) from public, anon, authenticated;
grant execute on function public.ai_cache_put(text, text, text, integer) to service_role;
