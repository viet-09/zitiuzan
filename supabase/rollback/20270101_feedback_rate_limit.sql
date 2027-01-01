-- Rollback of 20270101120000_feedback_rate_limit.sql: removes only the rolling
-- 20-per-24-hours cap. Feedback rows and the 200-row total cap stay.
drop trigger if exists app_feedback_rate_limit on public.app_feedback;
drop function if exists public.limit_feedback_rate();
drop index if exists public.app_feedback_user_created_idx;
