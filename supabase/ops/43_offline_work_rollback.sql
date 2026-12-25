-- ROLLBACK of migration 43 (work done without internet) — run ONLY after approval, by hand in the SQL editor.
-- Removes the two functions. The table work_receipts stays, unused, with what was received (nothing is deleted).
-- The app made for migration 43 then sends the same work through the older functions, with the time of arrival.
begin;
drop function if exists public.submit_work(jsonb);
drop function if exists public._work_done_at(text, uuid, timestamptz);
commit;
