-- ═══════════════════════════════════════════════════════════════════
-- Migration 38 — equipment search across branches + complete, paginated unit history
--
--   search_equipment(p jsonb)  {store?, q?, type?, dept?, active?, limit?, offset?}
--       Finds units by branch code (exact, else code prefix, else part of the branch name), by name / label / number / serial /
--       unit id, by equipment type and department — any combination. Answers only units the caller may see
--       (the same predicate as the RLS policy on assets: can_access_asset_row). Paginated (≤ 100 a page).
--   asset_overview(p_asset)    header of one unit: unit, branch, technicians, figures, preventive-maintenance status,
--       how many records of each kind exist. No lists, so it stays fast for units with long histories.
--   asset_timeline(p jsonb)    {asset, kinds?, fault_status?, before_at?, before_id?, limit?}
--       Every record of one unit, newest first, keyset-paginated: faults (with every event / comment, the
--       assigned technician, who assigned it, who approved the close, repairs and photos, and whether it was a
--       repeat), maintenance not tied to a fault, weekly refrigeration audits (migration 15, the older table),
--       checklist audits (migration 24) and branch moves (migration 37).
--
-- Rules
--   • The history follows the unit's immutable id (assets.id) only; names / labels are never used to join, so two
--     "RE-3" in two branches never mix, and a unit moved between branches keeps all of its records.
--   • Access is checked in the database: the unit needs "equipment.history" (as asset_history does), and every
--     record is filtered with the predicate of its own table's RLS policy (faults: can_view_fault, checklist audits:
--     ca_read, photos: ap_read), so an admin DENY on faults / audits / photos still applies here.
--   • Read-only: nothing is inserted, updated or deleted; no existing function, policy or row is changed.
--     asset_history / asset_history_full stay as they are (the app falls back to them when this is not applied).
--   • Fire-safety issues (issues / issue_events) belong to a branch and an equipment *type*, not to a unit, so they
--     are deliberately not attached to any unit here (that would need matching by name).
-- Additive, idempotent. Rollback: supabase/ops/38_equipment_search_history_rollback.sql.
-- ═══════════════════════════════════════════════════════════════════

-- ── indexes for search and long histories ────────────────────────────
create index if not exists assets_type_number_idx      on public.assets(type_code, number);
create index if not exists assets_serial_lower_idx     on public.assets(lower(serial_no)) where serial_no is not null;
create index if not exists stores_code_lower_idx       on public.stores(lower(store_code));
create index if not exists asset_faults_asset_page_idx on public.asset_faults(asset_id, reported_at desc, id desc);
create index if not exists asset_maint_fault_idx       on public.asset_maintenance(fault_id) where fault_id is not null;
create index if not exists asset_maint_asset_page_idx  on public.asset_maintenance(asset_id, performed_at desc, id desc);
create index if not exists asset_audits_asset_page_idx on public.asset_audits(asset_id, performed_at desc, id desc);
create index if not exists checklist_audits_asset_sub_idx on public.checklist_audits(asset_id, submitted_at desc) where submitted_at is not null;

-- ── search ───────────────────────────────────────────────────────────
create or replace function public.search_equipment(p jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_store  text := nullif(trim(coalesce(p->>'store', '')), '');
  v_q      text := nullif(trim(coalesce(p->>'q', '')), '');
  v_type   text := nullif(trim(coalesce(p->>'type', '')), '');
  v_dept   text := nullif(trim(coalesce(p->>'dept', '')), '');
  v_active text := coalesce(nullif(p->>'active', ''), 'all');
  v_limit  int;
  v_offset int;
  v_exact  boolean := false;
  v_prefix boolean := false;
  v_sp text; v_qp text; v_qn text; v_num int; v_id uuid;
  res jsonb;
begin
  if public.current_staff_id() is null then raise exception 'NOT_AUTHORIZED'; end if;
  begin
    v_limit  := least(greatest(coalesce((p->>'limit')::int, 25), 1), 100);
    v_offset := least(greatest(coalesce((p->>'offset')::int, 0), 0), 100000);
  exception when others then raise exception 'INVALID_INPUT';
  end;
  if length(coalesce(v_store, '')) > 60 or length(coalesce(v_q, '')) > 80 or length(coalesce(v_type, '')) > 20
     or length(coalesce(v_dept, '')) > 40 or v_active not in ('all', 'active', 'inactive') then
    raise exception 'INVALID_INPUT';
  end if;

  -- LIKE patterns with the wildcards of the user's text escaped
  if v_store is not null then
    v_exact := exists (select 1 from public.stores where lower(store_code) = lower(v_store));
    v_sp := replace(replace(replace(v_store, '\', '\\'), '%', '\%'), '_', '\_');
    v_prefix := not v_exact and exists (select 1 from public.stores where store_code ilike v_sp || '%' escape '\');
  end if;
  if v_q is not null then
    v_qp := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    v_qn := regexp_replace(lower(v_q), '[^a-z0-9]', '', 'g');          -- "re 3", "RE-3", "re3" → "re3"
    if v_q ~ '^[0-9]{1,6}$' then v_num := v_q::int; end if;
    if v_q ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then v_id := v_q::uuid; end if;
  end if;

  with m as (
    select a.id, a.store_code, a.category, a.type_code, a.number, a.label, a.name, a.serial_no, a.brand, a.model, a.active,
           s.name as store_name, s.active as store_active, z.code as zone_code, z.name_ar as zone_ar, z.name_en as zone_en,
           t.name_ar as type_ar, t.name_en as type_en, coalesce(t.sort, 1000) as type_sort,
           d.name_ar as dept_ar, d.name_en as dept_en
      from public.assets a
      join public.stores s on s.store_code = a.store_code
      left join public.zones z on z.id = s.zone_id
      left join public.asset_types t on t.code = a.type_code
      left join public.departments d on d.code = a.category
     where (v_store is null
            or (v_exact and lower(a.store_code) = lower(v_store))
            or (v_prefix and a.store_code ilike v_sp || '%' escape '\')
            or (not v_exact and not v_prefix and s.name ilike '%' || v_sp || '%' escape '\'))
       and (v_type is null or a.type_code = v_type)
       and (v_dept is null or a.category = v_dept)
       and (v_active = 'all' or (v_active = 'active') = a.active)
       and (v_q is null
            or a.id = v_id
            or a.number = v_num
            or a.label ilike v_qp escape '\'
            or (v_qn <> '' and regexp_replace(lower(a.label), '[^a-z0-9]', '', 'g') like '%' || v_qn || '%')
            or a.name ilike v_qp escape '\'
            or a.serial_no ilike v_qp escape '\'
            or a.brand ilike v_qp escape '\'
            or a.model ilike v_qp escape '\'
            or t.name_ar ilike v_qp escape '\'
            or t.name_en ilike v_qp escape '\')
       -- the same rule as the RLS policy on assets: nothing outside the caller's branches / zones / departments / types
       and public.can_access_asset_row(a.store_code, a.category, a.type_code, a.id)
  ), page as (
    select m.*, count(*) over () as total from m
     order by m.store_code, m.type_sort, m.type_code, m.number, m.id
     limit v_limit offset v_offset
  )
  select jsonb_build_object(
    'total', coalesce(max(total), 0),
    'limit', v_limit, 'offset', v_offset,
    'rows', coalesce(jsonb_agg(jsonb_build_object(
       'id', pg.id, 'store_code', pg.store_code, 'store_name', pg.store_name, 'store_active', pg.store_active,
       'zone_code', pg.zone_code, 'zone_ar', pg.zone_ar, 'zone_en', pg.zone_en,
       'category', pg.category, 'dept_ar', pg.dept_ar, 'dept_en', pg.dept_en,
       'type_code', pg.type_code, 'type_ar', pg.type_ar, 'type_en', pg.type_en,
       'number', pg.number, 'label', pg.label, 'name', pg.name, 'serial_no', pg.serial_no, 'brand', pg.brand, 'model', pg.model,
       'active', pg.active,
       'open_faults', (select count(*) from public.asset_faults f where f.asset_id = pg.id and f.status <> 'resolved'
                         and public.can_view_fault(f.store_code, f.asset_id, f.type_code, f.assigned_to, f.reported_by)),
       'last_fault_at', (select max(f.reported_at) from public.asset_faults f where f.asset_id = pg.id
                         and public.can_view_fault(f.store_code, f.asset_id, f.type_code, f.assigned_to, f.reported_by)),
       'can_history', public._asset_gate(pg.id, 'equipment.history')
     ) order by pg.store_code, pg.type_sort, pg.type_code, pg.number, pg.id), '[]'::jsonb))
    into res from page pg;
  return res;
end $$;

-- ── one unit: header and figures (no lists) ──────────────────────────
create or replace function public.asset_overview(p_asset uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.assets; gaps numeric; rep int; res jsonb; v_me uuid := public.current_staff_id();
begin
  if v_me is null then raise exception 'NOT_AUTHORIZED'; end if;
  select * into a from public.assets where id = p_asset;
  if a.id is null then raise exception 'ASSET_NOT_FOUND'; end if;
  if not public._asset_gate(a.id, 'equipment.history') then raise exception 'NOT_AUTHORIZED'; end if;

  with f as (select * from public.asset_faults x where x.asset_id = a.id
               and public.can_view_fault(x.store_code, x.asset_id, x.type_code, x.assigned_to, x.reported_by)),
       g as (select extract(epoch from reported_at - lag(reported_at) over (order by reported_at, id)) / 86400 d from f)
  select avg(d), count(*) filter (where d <= 30) into gaps, rep from g where d is not null;

  with f as (select * from public.asset_faults x where x.asset_id = a.id
               and public.can_view_fault(x.store_code, x.asset_id, x.type_code, x.assigned_to, x.reported_by))
  select jsonb_build_object(
    'asset', to_jsonb(a),
    'type', (select jsonb_build_object('name_ar', t.name_ar, 'name_en', t.name_en) from public.asset_types t where t.code = a.type_code),
    'store', (select jsonb_build_object('store_code', s.store_code, 'name', s.name, 'zone_code', z.code, 'zone_ar', z.name_ar, 'zone_en', z.name_en)
                from public.stores s left join public.zones z on z.id = s.zone_id where s.store_code = a.store_code),
    'technicians', (select coalesce(jsonb_agg(sf.full_name order by sf.full_name), '[]') from public.stores s
                      join public.zone_technicians zt on zt.zone_id = s.zone_id and zt.discipline = a.category
                      join public.staff sf on sf.id = zt.staff_id where s.store_code = a.store_code),
    'stats', jsonb_build_object(
       'faults', (select count(*) from f),
       'open', (select count(*) from f where status <> 'resolved'),
       'resolved', (select count(*) from f where status = 'resolved'),
       'repeats_30d', coalesce(rep, 0),
       'avg_days_between', round(gaps, 1),
       'avg_resolution_hours', (select round(avg(extract(epoch from resolved_at - reported_at) / 3600)::numeric, 1) from f where status = 'resolved'),
       'last_fault_at', (select max(reported_at) from f),
       'repairs', (select count(*) from public.asset_maintenance where asset_id = a.id and kind = 'corrective'),
       'periodic', (select count(*) from public.asset_maintenance where asset_id = a.id and kind = 'periodic')),
    'counts', jsonb_build_object(
       'fault', (select count(*) from f),
       'maintenance', (select count(*) from public.asset_maintenance where asset_id = a.id and fault_id is null),
       'audit', (select count(*) from public.asset_audits where asset_id = a.id),
       'checklist', (select count(*) from public.checklist_audits c where c.asset_id = a.id and c.status <> 'draft'
                       and (c.performed_by = v_me or public._audit_visible(c.store_code, c.category, c.type_code, c.asset_id))),
       'transfer', (select count(*) from public.asset_transfers where asset_id = a.id)),
    'due', (select to_jsonb(d) from public.maintenance_due(null) d where d.asset_id = a.id)
  ) into res;
  return res;
end $$;

-- ── one unit: every record, newest first, a page at a time ───────────
create or replace function public.asset_timeline(p jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_me     uuid := public.current_staff_id();
  v_asset  uuid;
  v_kinds  text[];
  v_fstat  text := coalesce(nullif(p->>'fault_status', ''), 'all');
  v_bat    timestamptz;
  v_bid    text := nullif(p->>'before_id', '');
  v_limit  int;
  v_photos boolean;
  a public.assets; res jsonb; n int;
begin
  if v_me is null then raise exception 'NOT_AUTHORIZED'; end if;
  begin
    v_asset := (p->>'asset')::uuid;
    v_bat   := nullif(p->>'before_at', '')::timestamptz;
    v_limit := least(greatest(coalesce((p->>'limit')::int, 20), 1), 50);
    v_kinds := coalesce((select array_agg(x) from jsonb_array_elements_text(p->'kinds') x), array['fault', 'maintenance', 'audit', 'checklist', 'transfer']);
  exception when others then raise exception 'INVALID_INPUT';
  end;
  if v_asset is null or v_fstat not in ('all', 'open', 'resolved', 'recurring') or (v_bat is null) <> (v_bid is null)
     or length(coalesce(v_bid, '')) > 60 or not (v_kinds <@ array['fault', 'maintenance', 'audit', 'checklist', 'transfer']) then
    raise exception 'INVALID_INPUT';
  end if;
  select * into a from public.assets where id = v_asset;
  if a.id is null then raise exception 'ASSET_NOT_FOUND'; end if;
  if not public._asset_gate(a.id, 'equipment.history') then raise exception 'NOT_AUTHORIZED'; end if;
  v_photos := public._asset_gate(a.id, 'photos.view');

  with fl as (   -- every visible fault of the unit, with the gap to the previous one (a repeat: ≤ 30 days)
    select f.*, extract(epoch from f.reported_at - lag(f.reported_at) over (order by f.reported_at, f.id)) / 86400 as gap_days
      from public.asset_faults f
     where f.asset_id = a.id and public.can_view_fault(f.store_code, f.asset_id, f.type_code, f.assigned_to, f.reported_by)
  ), e as (
    select 'fault'::text as kind, f.reported_at as at, f.id::text as rid,
           jsonb_build_object(
             'id', f.id, 'code', f.fault_code, 'description', f.description, 'status', f.status, 'store_code', f.store_code,
             'asset_label', f.asset_label, 'reporter', f.reporter_name, 'reported_at', f.reported_at,
             'assigned_to', (select full_name from public.staff where id = f.assigned_to), 'assigned_at', f.assigned_at,
             'assigned_by', (select full_name from public.staff where id = f.assigned_by),
             'close_requested_at', f.close_requested_at, 'approver', f.approver_name, 'approved_at', f.approved_at,
             'resolved_at', f.resolved_at, 'resolved_by', (select full_name from public.staff where id = f.resolved_by),
             'resolution_notes', f.resolution_notes, 'source_audit_id', f.source_audit_id,
             'recurring', coalesce(f.gap_days <= 30, false), 'gap_days', round(f.gap_days::numeric, 1),
             'events', (select coalesce(jsonb_agg(jsonb_build_object('kind', ev.kind, 'from', ev.from_status, 'to', ev.to_status, 'note', ev.note,
                          'actor', ev.actor_name, 'role', ev.actor_role, 'at', ev.at) order by ev.at, ev.id), '[]')
                          from public.asset_fault_events ev where ev.fault_id = f.id),
             'repairs', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'notes', m.notes, 'by', m.performer_name, 'at', m.performed_at,
                           'photos', case when v_photos then (select coalesce(jsonb_agg(ph.path order by ph.created_at), '[]') from public.asset_photos ph
                                                               where ph.record_kind = 'maintenance' and ph.record_id = m.id) else '[]'::jsonb end)
                           order by m.performed_at), '[]') from public.asset_maintenance m where m.fault_id = f.id),
             'photos', case when v_photos then (select coalesce(jsonb_agg(ph.path order by ph.created_at), '[]') from public.asset_photos ph
                                                 where ph.record_kind = 'fault' and ph.record_id = f.id) else '[]'::jsonb end) as data
      from fl f
     where 'fault' = any(v_kinds)
       and (v_fstat = 'all' or (v_fstat = 'open' and f.status <> 'resolved') or (v_fstat = 'resolved' and f.status = 'resolved')
            or (v_fstat = 'recurring' and f.gap_days <= 30))
    union all
    select 'maintenance', m.performed_at, m.id::text,
           jsonb_build_object('id', m.id, 'kind', m.kind, 'notes', m.notes, 'by', m.performer_name, 'at', m.performed_at, 'store_code', m.store_code,
             'photos', case when v_photos then (select coalesce(jsonb_agg(ph.path order by ph.created_at), '[]') from public.asset_photos ph
                                                 where ph.record_kind = 'maintenance' and ph.record_id = m.id) else '[]'::jsonb end)
      from public.asset_maintenance m
     where 'maintenance' = any(v_kinds) and v_fstat = 'all' and m.asset_id = a.id and m.fault_id is null
    union all
    select 'audit', x.performed_at, x.id::text,
           jsonb_build_object('id', x.id, 'condition', x.condition, 'temp', x.temp_reading, 'digital', x.digital_reading, 'cleaning', x.cleaning_notes,
             'notes', x.notes, 'by', x.performer_name, 'at', x.performed_at, 'week_start', x.week_start, 'store_code', x.store_code,
             'photos', case when v_photos then (select coalesce(jsonb_object_agg(sl, ps), '{}') from (
                         select ph.slot sl, jsonb_agg(ph.path order by ph.created_at) ps from public.asset_photos ph
                          where ph.record_kind = 'audit' and ph.record_id = x.id group by ph.slot) q) else '{}'::jsonb end)
      from public.asset_audits x
     where 'audit' = any(v_kinds) and v_fstat = 'all' and x.asset_id = a.id
    union all
    select 'checklist', coalesce(c.submitted_at, c.started_at), c.id::text,
           jsonb_build_object('id', c.id, 'code', c.audit_code, 'template_ar', c.template_name_ar, 'template_en', c.template_name_en,
             'status', c.status, 'result', c.result, 'by', c.performer_name, 'at', coalesce(c.submitted_at, c.started_at),
             'reviewer', c.reviewer_name, 'reviewed_at', c.reviewed_at, 'fault_id', c.fault_id, 'store_code', c.store_code)
      from public.checklist_audits c
     where 'checklist' = any(v_kinds) and v_fstat = 'all' and c.asset_id = a.id and c.status <> 'draft'
       and (c.performed_by = v_me or public._audit_visible(c.store_code, c.category, c.type_code, c.asset_id))
    union all
    select 'transfer', t.moved_at, 't' || t.id::text,
           jsonb_build_object('id', t.id, 'from_store', t.from_store, 'to_store', t.to_store, 'from_number', t.from_number,
             'to_number', t.to_number, 'reason', t.reason, 'at', t.moved_at, 'by', (select full_name from public.staff where id = t.moved_by))
      from public.asset_transfers t
     where 'transfer' = any(v_kinds) and v_fstat = 'all' and t.asset_id = a.id
  ), pg as (
    select * from e
     where v_bat is null or (e.at, e.rid) < (v_bat, v_bid)
     order by e.at desc, e.rid desc
     limit v_limit + 1
  )
  select count(*), coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'at', at, 'rid', rid, 'data', data) order by at desc, rid desc), '[]')
    into n, res from pg;

  if n > v_limit then
    res := (select jsonb_agg(x order by o) from jsonb_array_elements(res) with ordinality j(x, o) where o <= v_limit);
  end if;
  return jsonb_build_object(
    'entries', res,
    'has_more', n > v_limit,
    'next', case when n > v_limit then jsonb_build_object('before_at', res->(v_limit - 1)->'at', 'before_id', res->(v_limit - 1)->'rid') end);
end $$;

revoke execute on function public.search_equipment(jsonb), public.asset_overview(uuid), public.asset_timeline(jsonb) from public, anon;
grant execute on function public.search_equipment(jsonb), public.asset_overview(uuid), public.asset_timeline(jsonb) to authenticated;
