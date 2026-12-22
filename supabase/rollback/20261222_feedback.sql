-- supabase/rollback/20261222_feedback.sql
-- Undoes 20261222150000_feedback.sql, for use only if it misfires in production.
--
-- Afterwards the v79 app says that a message was not sent and keeps the text on screen.
-- What is lost: every message received and its answer. Save them first with
-- `npm run feedback all`.

drop table if exists public.app_feedback;
