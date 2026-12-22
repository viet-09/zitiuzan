-- supabase/rollback/20261223_study_items.sql
-- Undoes 20261223090000_study_items.sql, for use only if it misfires in production.
--
-- Afterwards v85 clients find merge_study_items missing and keep saved sentences and
-- shadowing ratings on each device, as v84 did. What is lost: the account's copy. Every
-- device still has its own; after the migration is applied again it sends what changes
-- from then on, and a device signed in anew sends everything it holds.

drop function if exists public.merge_study_items(jsonb, bigint);
drop table if exists public.user_study_items;
