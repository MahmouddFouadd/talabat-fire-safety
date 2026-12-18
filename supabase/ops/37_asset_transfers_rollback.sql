-- ROLLBACK of migration 37 (moving units between branches) — run ONLY after approval, by hand in the SQL editor.
-- Removes transfer_asset(), the move log and the branch-change guard on assets (after rollback a direct
-- update of assets.store_code is possible again, unlogged, exactly as before migration 37). Units that were moved STAY in their new branch (rolling back does not
-- move anything back); faults, maintenance and audits keep the branch they were recorded in, as always.
-- It STOPS and changes nothing while the move log has rows, unless this session confirms the log may be discarded
-- after exporting it:   select jsonb_agg(t) from public.asset_transfers t;   then   set app.rollback37_discard = 'yes';
-- (the moves also stay in audit_logs as updates of the units' store_code / number, with the reason).
-- Re-applying migration 37 afterwards is safe (idempotent).
begin;
do $$
begin
  if exists (select 1 from public.asset_transfers) and coalesce(current_setting('app.rollback37_discard', true), '') <> 'yes' then
    raise exception 'ROLLBACK_BLOCKED: units have been moved — export public.asset_transfers, then set app.rollback37_discard = ''yes''';
  end if;
end $$;
drop trigger if exists trg_asset_store_guard on public.assets;
drop function if exists public._asset_store_guard();
drop function if exists public.transfer_asset(jsonb);
drop table if exists public.asset_transfers;
drop function if exists public._asset_transfers_append_only();
commit;
