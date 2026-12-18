-- ═══════════════════════════════════════════════════════════════════
-- CHANGE SCRIPT — merge branch DS_CITYSTARS2 into DS72 ("City Stars 2 Rabwa Mall (DS72)")
-- Owner decision (17 Dec): both codes are the same physical branch; keep DS72 and its name.
-- NOT run yet. Run once, in the Supabase SQL editor, only after the owner's final approval and after
-- 29_merge_citystars2_preflight.sql was reviewed.
--
-- What it does — one statement (a single DO block), so it is all-or-nothing:
--   1. stops with an error, changing nothing, if anything looks unexpected:
--      a branch is missing, DS72 is inactive, the two are in different zones, a unit number exists at both,
--      or DS_CITYSTARS2 has fire-safety data (inspections, issues, quantities) that DS72 would collide with
--   2. moves the maintenance units and every maintenance record of DS_CITYSTARS2 to DS72:
--      assets, asset_faults, asset_maintenance, asset_audits, checklist_audits, notifications,
--      branch managers (staff.branch_code) and maintenance-manager store scopes
--   3. deactivates DS_CITYSTARS2 (kept, NOT deleted) with a note pointing to DS72
--   4. writes one audit_logs row 'store_merged' with the counts; every row change is also logged by the
--      existing audit triggers (old and new values)
-- Nothing is deleted. Unit ids do not change, so photos, history, faults and plans stay attached.
-- Running it a second time does nothing (it reports "already merged").
--
-- Undo (if ever needed): move the same unit ids back — before migration 37 with
--   update assets set store_code = 'DS_CITYSTARS2' where id in (<ids from the 'store_merged' audit row>);
-- after migration 37 with transfer_asset() per unit (a direct update is refused: TRANSFER_REQUIRED).
-- After migration 37 the merge also writes one asset_transfers row per unit (reason "Branch merge: …").
-- and reactivate DS_CITYSTARS2 — the audit row keeps the list of moved unit ids for exactly this.
-- ═══════════════════════════════════════════════════════════════════
do $merge$
declare
  v_src  constant text := 'DS_CITYSTARS2';
  v_dst  constant text := 'DS72';
  v_why  constant text := 'Same physical branch (City Stars 2 Rabwa Mall). Owner decision 17 Dec 2026: keep DS72.';
  s record; d record;
  v_ids uuid[]; n_assets int; n_faults int; n_maint int; n_audits int; n_checks int; n_notes int; n_staff int; n_scopes int;
begin
  select * into s from public.stores where store_code = v_src for update;
  select * into d from public.stores where store_code = v_dst for update;
  if s is null or d is null then raise exception 'MERGE_STOPPED: branch % or % not found', v_src, v_dst; end if;

  -- second run: nothing left to move
  if not s.active and not exists (select 1 from public.assets where store_code = v_src) then
    raise notice 'already merged: % is inactive and has no units — nothing changed', v_src;
    return;
  end if;

  if not d.active then raise exception 'MERGE_STOPPED: % is inactive — activate it first', v_dst; end if;
  if s.zone_id is distinct from d.zone_id then raise exception 'MERGE_STOPPED: % and % are in different zones', v_src, v_dst; end if;
  if exists (select 1 from public.assets a join public.assets b on b.store_code = v_dst and b.type_code = a.type_code and b.number = a.number
              where a.store_code = v_src) then
    raise exception 'MERGE_STOPPED: the same unit number exists at both branches — renumber first';
  end if;
  if exists (select 1 from public.inspections where store_code = v_src) or exists (select 1 from public.issues where store_code = v_src)
     or exists (select 1 from public.store_equipment where store_code = v_src and p6_qty + co2_qty + fs_qty + hc_total > 0)
     or exists (select 1 from public.store_items where store_code = v_src and qty > 0) then
    raise exception 'MERGE_STOPPED: % has fire-safety data — review it by hand before merging', v_src;
  end if;
  if exists (select 1 from public.manager_scopes a join public.manager_scopes b on b.staff_id = a.staff_id and b.kind = 'store' and b.value = v_dst
              where a.kind = 'store' and a.value = v_src) then
    raise exception 'MERGE_STOPPED: a maintenance manager has scope rows for both branches — fix the scope first';
  end if;

  select coalesce(array_agg(id order by type_code, number), '{}') into v_ids from public.assets where store_code = v_src;

  -- after migration 37 a unit changes branch only together with its move-log row (same transaction)
  if to_regclass('public.asset_transfers') is not null then
    insert into public.asset_transfers(asset_id, from_store, to_store, from_number, to_number, reason, moved_by)
    select id, v_src, v_dst, number, number, 'Branch merge: ' || v_why, public.current_staff_id() from public.assets where store_code = v_src;
  end if;
  update public.assets            set store_code = v_dst where store_code = v_src;  get diagnostics n_assets = row_count;
  update public.asset_faults      set store_code = v_dst where store_code = v_src;  get diagnostics n_faults = row_count;
  update public.asset_maintenance set store_code = v_dst where store_code = v_src;  get diagnostics n_maint  = row_count;
  update public.asset_audits      set store_code = v_dst where store_code = v_src;  get diagnostics n_audits = row_count;
  update public.checklist_audits  set store_code = v_dst where store_code = v_src;  get diagnostics n_checks = row_count;
  update public.notifications     set store_code = v_dst where store_code = v_src;  get diagnostics n_notes  = row_count;
  update public.staff             set branch_code = v_dst where branch_code = v_src; get diagnostics n_staff = row_count;
  update public.manager_scopes    set value = v_dst where kind = 'store' and value = v_src; get diagnostics n_scopes = row_count;

  update public.stores
     set active = false,
         notes  = left(coalesce(nullif(trim(notes), '') || ' | ', '') || 'Merged into ' || v_dst || ' on ' || to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD'), 500)
   where store_code = v_src;

  insert into public.audit_logs(actor_auth, actor_staff, action, entity, entity_id, detail)
  values (auth.uid(), public.current_staff_id(), 'store_merged', 'stores', v_src,
          jsonb_build_object('into', v_dst, 'reason', v_why, 'asset_ids', to_jsonb(v_ids),
                             'moved', jsonb_build_object('assets', n_assets, 'asset_faults', n_faults, 'asset_maintenance', n_maint,
                                                         'asset_audits', n_audits, 'checklist_audits', n_checks, 'notifications', n_notes,
                                                         'branch_managers', n_staff, 'manager_scopes', n_scopes)));

  raise notice 'merged % into %: % units, % faults, % repairs/services, % fridge audits, % checklist audits, % notifications, % branch managers, % scopes',
    v_src, v_dst, n_assets, n_faults, n_maint, n_audits, n_checks, n_notes, n_staff, n_scopes;
end
$merge$;

-- verification (read-only): DS72 should hold the units, DS_CITYSTARS2 should be inactive with none
select s.store_code, s.name, s.active,
       (select count(*) from public.assets a where a.store_code = s.store_code) as units,
       (select count(*) from public.assets a where a.store_code = s.store_code and a.active) as active_units,
       s.notes
  from public.stores s where s.store_code in ('DS_CITYSTARS2', 'DS72') order by 1;
