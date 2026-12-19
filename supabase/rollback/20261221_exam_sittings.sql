-- supabase/rollback/20261221_exam_sittings.sql
-- Undoes 20261221090000_exam_sittings.sql, for use only if it misfires in production.
-- Roll this back before 20261220_ai_tutor.sql.
--
-- Afterwards the v60 exam functions keep working as v59 did: every sitting RPC fails soft,
-- exam-fetch issues no sitting id and exam-review stores the mode the client sends.
-- What is lost: the record of real sittings in progress (at most two days of them).

drop function if exists public.close_exam_sitting(uuid, uuid);
drop function if exists public.exam_sitting_verdict(uuid, uuid, text, text);
drop function if exists public.mark_exam_sittings_checked(uuid, text, text);
drop function if exists public.start_exam_sitting(uuid, text, text);
drop table if exists public.exam_sittings;
