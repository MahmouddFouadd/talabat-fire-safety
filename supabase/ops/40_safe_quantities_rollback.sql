-- ROLLBACK of migration 40 (safe quantities) — run ONLY after approval, by hand in the SQL editor.
-- Removes two functions and one trigger. No table or row is changed. App 1.29.0 and later cannot save quantities or branches
-- until migration 40 is applied again (they show an error and write nothing); older apps work as before, including their bug.
begin;
drop trigger if exists trg_quantity_wipe_guard on public.store_equipment;
drop function if exists public._quantity_wipe_guard();
drop function if exists public.admin_save_store(jsonb, boolean, jsonb);
drop function if exists public.save_store_quantities(jsonb);
commit;
