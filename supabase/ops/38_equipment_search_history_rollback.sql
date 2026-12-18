-- ROLLBACK of migration 38 (equipment search + paginated unit history) — run ONLY after approval, by hand in the SQL editor.
-- Migration 38 only adds three read-only functions and eight indexes; it writes no data. Rolling back removes them.
-- The app keeps working: the unit page falls back to asset_history_full (unchanged by 38) and the search screen
-- says the database update is not applied. Re-applying migration 38 afterwards is safe (idempotent).
begin;
drop function if exists public.search_equipment(jsonb);
drop function if exists public.asset_overview(uuid);
drop function if exists public.asset_timeline(jsonb);
drop index if exists public.assets_type_number_idx;
drop index if exists public.assets_serial_lower_idx;
drop index if exists public.stores_code_lower_idx;
drop index if exists public.asset_faults_asset_page_idx;
drop index if exists public.asset_maint_fault_idx;
drop index if exists public.asset_maint_asset_page_idx;
drop index if exists public.asset_audits_asset_page_idx;
drop index if exists public.checklist_audits_asset_sub_idx;
commit;
