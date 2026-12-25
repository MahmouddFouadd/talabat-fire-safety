-- Fire safety between inspections, and one issue for one defect.
--   • report_fire_issue: the manager of a branch, the technician who covers it and the admin report a fire problem at any time, with photos.
--     The same defect again is added to its open issue.
--   • an inspection that finds a defect which already has an open issue writes on that issue (history, number of times seen) instead of
--     opening another one each week. The technician can say it is a different defect (new_issues). App versions that do not ask link it.
--     Issues that are already repeated stay as they are.
--   • photos of fire issues: of the report and of the repair, in the private bucket under <branch>/fire/.
-- Adds one table and columns; no row is changed or removed. Rollback: supabase/ops/44_fire_reports_rollback.sql
begin;

alter table public.issues add column if not exists seen_count int not null default 1;
alter table public.issues add column if not exists last_seen_at timestamptz;
alter table public.issue_events add column if not exists inspection_id uuid references public.inspections(id) on delete set null;
create index if not exists issue_events_issue_idx on public.issue_events(issue_id);
create index if not exists issue_events_inspection_idx on public.issue_events(inspection_id) where inspection_id is not null;
create index if not exists issues_open_idx on public.issues(store_code, equipment) where status not in ('resolved', 'closed');

create table if not exists public.issue_photos (
  id          uuid primary key default gen_random_uuid(),
  path        text not null unique,
  issue_id    uuid not null references public.issues(id) on delete cascade,
  slot        text not null check (slot in ('report', 'repair')),
  uploaded_by uuid references public.staff(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists issue_photos_issue_idx on public.issue_photos(issue_id);

-- ── who ──
-- the manager of the branch, the technicians who cover it, the admin; a denied "report faults" closes it, a given one opens it
create or replace function public.can_report_fire(p_store text) returns boolean
language sql stable security definer set search_path = public as $$
  select public._gate(public.can_access_store(p_store)
                      or exists (select 1 from public.staff s where s.auth_user_id = auth.uid() and s.active and s.role::text = 'branch_manager' and s.branch_code = p_store),
                      'faults.report', p_store, 'fire')
$$;
create or replace function public.can_see_issue(p_issue uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.issues i where i.id = p_issue and public.current_staff_id() is not null
     and (public.can_access_store(i.store_code) or public.current_staff_id() in (i.assigned_to, i.created_by) or public.can_report_fire(i.store_code)))
$$;

alter table public.issue_photos enable row level security;
drop policy if exists issue_photos_read on public.issue_photos;
create policy issue_photos_read on public.issue_photos for select to authenticated using (public.can_see_issue(issue_id));
revoke all on public.issue_photos from anon, authenticated;
grant select on public.issue_photos to authenticated;
grant all on public.issue_photos to service_role;

-- ── photos ──
create or replace function public.can_upload_fire_photo(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select p_name ~ '^[A-Za-z0-9_-]{1,30}/fire/[A-Za-z0-9_.-]{1,80}$'
     and exists (select 1 from public.stores where store_code = split_part(p_name, '/', 1))
     and (public.can_report_fire(split_part(p_name, '/', 1))
          or exists (select 1 from public.issues i where i.store_code = split_part(p_name, '/', 1) and i.assigned_to = public.current_staff_id() and i.status not in ('resolved', 'closed')))
$$;
create or replace function public.can_view_fire_photo(p_name text, p_owner text) returns boolean
language sql stable security definer set search_path = public as $$
  select split_part(p_name, '/', 2) = 'fire' and case when exists (select 1 from public.issue_photos where path = p_name)
    then exists (select 1 from public.issue_photos p where p.path = p_name and public.can_see_issue(p.issue_id))
    else p_owner = auth.uid()::text end
$$;
create or replace function public.photo_in_use(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.asset_photos where path = p_name) or exists (select 1 from public.issue_photos where path = p_name)
$$;
do $$
begin
  if to_regclass('storage.objects') is null then return; end if;
  execute 'drop policy if exists fire_photo_insert on storage.objects';
  execute $p$create policy fire_photo_insert on storage.objects for insert to authenticated
           with check (bucket_id = 'maintenance' and public.can_upload_fire_photo(name))$p$;
  execute 'drop policy if exists fire_photo_select on storage.objects';
  execute $p$create policy fire_photo_select on storage.objects for select to authenticated
           using (bucket_id = 'maintenance' and public.can_view_fire_photo(name, coalesce(owner_id, owner::text)))$p$;
  -- as before (the uploader may remove a file no record has), now also for photos of fire issues
  execute 'drop policy if exists maint_photo_delete on storage.objects';
  execute $p$create policy maint_photo_delete on storage.objects for delete to authenticated
           using (bucket_id = 'maintenance' and coalesce(owner_id, owner::text) = auth.uid()::text and not public.photo_in_use(name))$p$;
end $$;

create or replace function public._attach_issue_photos(p_paths jsonb, p_issue uuid, p_slot text, p_by uuid) returns int
language plpgsql security definer set search_path = public as $$
declare v text; n int := 0; v_store text;
begin
  if p_paths is null or jsonb_typeof(p_paths) <> 'array' then return 0; end if;
  if jsonb_array_length(p_paths) > 4 then raise exception 'TOO_MANY_PHOTOS'; end if;
  select store_code into v_store from public.issues where id = p_issue;
  for v in select jsonb_array_elements_text(p_paths) loop
    if split_part(v, '/', 1) <> v_store or v !~ '^[A-Za-z0-9_-]{1,30}/fire/[A-Za-z0-9_.-]{1,80}$' or public.photo_in_use(v) then raise exception 'INVALID_PHOTO'; end if;
    if to_regclass('storage.objects') is not null then
      if not exists (select 1 from storage.objects o where o.bucket_id = 'maintenance' and o.name = v) then raise exception 'PHOTO_NOT_UPLOADED'; end if;
    end if;
    insert into public.issue_photos(path, issue_id, slot, uploaded_by) values (v, p_issue, p_slot, p_by);
    n := n + 1;
  end loop;
  return n;
end $$;

-- ── the same defect again: one line in the history of its issue. A worse one raises the priority, never lowers it ──
create or replace function public._issue_seen_again(i public.issues, p_note text, p_prio public.issue_priority, p_by uuid, p_inspection uuid default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.issues set seen_count = seen_count + 1, last_seen_at = now(), priority = least(priority, p_prio) where id = i.id;   -- critical is the smallest
  insert into public.issue_events(issue_id, from_status, to_status, note, actor_id, inspection_id) values (i.id, i.status, i.status, left(p_note, 2000), p_by, p_inspection);
end $$;

-- One defect found by an inspection. The newest open issue of the same equipment in this branch is taken to be the same defect.
create or replace function public._inspection_issue(r public.inspections, p_seq int, p_eq text, p_txt text, p_prio public.issue_priority, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i public.issues; v_code text;
begin
  if not (coalesce(p->'new_issues', '[]'::jsonb) ? p_eq) then
    select * into i from public.issues where store_code = r.store_code and equipment = p_eq and status not in ('resolved', 'closed')
     order by created_at desc, id limit 1 for update;
    if i.id is not null then
      perform public._issue_seen_again(i, 'لسه موجودة في الفحص ' || r.inspection_code || ': ' || p_txt, p_prio, r.tech_id, r.id);
      return jsonb_build_object('equipment', p_eq, 'priority', least(i.priority, p_prio), 'code', i.issue_code, 'same', true);
    end if;
  end if;
  v_code := r.inspection_code || '-' || lpad(p_seq::text, 2, '0');
  insert into public.issues(issue_code, inspection_id, store_code, equipment, description, priority, created_by)
  values (v_code, r.id, r.store_code, p_eq, p_txt, p_prio, r.tech_id);
  return jsonb_build_object('equipment', p_eq, 'priority', p_prio, 'code', v_code, 'same', false);
end $$;

-- ── a problem reported between inspections ──
-- p: {store_code, equipment, description, photos, urgent, issue_id}. issue_id = "the same problem as this open issue"
create or replace function public.report_fire_issue(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.current_staff_id(); st public.stores; et public.equipment_types; i public.issues; v_txt text := nullif(trim(p->>'description'), '');
        v_same uuid; v_prio public.issue_priority; n int := case when jsonb_typeof(p->'photos') = 'array' then jsonb_array_length(p->'photos') else 0 end;
begin
  if me is null then raise exception 'NOT_AUTHORIZED'; end if;
  select * into st from public.stores where store_code = p->>'store_code';
  if st.store_code is null or not st.active then raise exception 'STORE_NOT_FOUND'; end if;
  if not public.can_report_fire(st.store_code) then raise exception 'NOT_AUTHORIZED'; end if;
  select * into et from public.equipment_types where code = p->>'equipment' and active;
  if et.code is null then raise exception 'INVALID_EQUIPMENT'; end if;
  if v_txt is null then raise exception 'DESCRIPTION_REQUIRED'; end if;
  if length(v_txt) > 2000 then raise exception 'TEXT_TOO_LONG'; end if;
  if n = 0 then raise exception 'PHOTO_REQUIRED'; end if;
  v_prio := case when p->>'urgent' = 'true' then least(et.issue_priority, 'high'::public.issue_priority) else et.issue_priority end;

  begin v_same := nullif(p->>'issue_id', '')::uuid; exception when others then raise exception 'ISSUE_NOT_FOUND'; end;
  if v_same is not null then
    select * into i from public.issues where id = v_same and store_code = st.store_code and equipment = et.code for update;
    if i.id is null then raise exception 'ISSUE_NOT_FOUND'; end if;
  end if;
  -- finished while the report was on its way: the problem is there again, so it is a new issue
  if i.id is not null and i.status not in ('resolved', 'closed') then
    perform public._issue_seen_again(i, v_txt, case when p->>'urgent' = 'true' then v_prio else i.priority end, me);
  else
    insert into public.issues(issue_code, store_code, equipment, description, priority, created_by, last_seen_at)
    values ('FIR-' || to_char(public.cairo_today(), 'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6)), st.store_code, et.code, v_txt, v_prio, me, now())
    returning * into i;
    v_same := null;
  end if;
  perform public._attach_issue_photos(p->'photos', i.id, 'report', me);
  return jsonb_build_object('id', i.id, 'code', i.issue_code, 'same', v_same is not null);
end $$;

-- ── reading ──
create or replace function public._fire_issue_json(i public.issues) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', i.id, 'issue_code', i.issue_code, 'store_code', i.store_code, 'store_name', coalesce((select name from public.stores where store_code = i.store_code), i.store_code),
           'equipment', i.equipment, 'description', i.description, 'priority', i.priority, 'status', i.status, 'created_at', i.created_at,
           'resolved_at', i.resolved_at, 'resolution_notes', i.resolution_notes, 'seen_count', i.seen_count, 'last_seen_at', i.last_seen_at,
           'reporter', (select full_name from public.staff where id = i.created_by), 'assignee', (select full_name from public.staff where id = i.assigned_to),
           'photos', (select coalesce(jsonb_agg(jsonb_build_object('path', f.path, 'slot', f.slot) order by f.created_at, f.id), '[]') from public.issue_photos f where f.issue_id = i.id),
           'events', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'from_status', e.from_status, 'to_status', e.to_status, 'note', e.note, 'at', e.at,
                               'by', (select full_name from public.staff where id = e.actor_id)) order by e.at, e.id), '[]')
                        from public.issue_events e where e.issue_id = i.id))
$$;
create or replace function public.my_fire_issues() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(public._fire_issue_json(i) order by (i.status in ('resolved', 'closed')), i.priority, i.created_at desc), '[]')
    from public.issues i
   where i.assigned_to = public.current_staff_id()
     and (i.status not in ('resolved', 'closed') or i.resolved_at > now() - interval '30 days')
$$;
-- one branch for the report screen: what is installed there, and its open issues and those finished in the last 30 days
create or replace function public.fire_branch(p_store text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_report_fire(p_store) then raise exception 'NOT_AUTHORIZED'; end if;
  return jsonb_build_object(
    'equipment', (select coalesce(jsonb_agg(x.code order by x.sort, x.code), '[]') from public.equipment_types x
       left join public.store_equipment b on b.store_code = p_store
      where x.active and case x.code when 'p6' then b.p6_qty > 0 when 'co2' then b.co2_qty > 0 when 'fs' then b.fs_qty > 0 when 'hc' then b.hc_total > 0
              when 'al' then true when 'fp' then true else exists (select 1 from public.store_items s where s.store_code = p_store and s.type_code = x.code and s.qty > 0) end),
    'issues', (select coalesce(jsonb_agg(public._fire_issue_json(i) order by (i.status in ('resolved', 'closed')), i.priority, i.created_at desc), '[]') from public.issues i
      where i.store_code = p_store and (i.status not in ('resolved', 'closed') or i.resolved_at > now() - interval '30 days')));
end $$;

-- ── a deleted inspection takes only what it alone found ──
create or replace function public.admin_delete_inspection(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  -- a defect it found first and a later inspection found again, or somebody reported again, stays
  update public.issues i set inspection_id = (select e.inspection_id from public.issue_events e where e.issue_id = i.id and e.inspection_id is not null and e.inspection_id <> p_id order by e.at, e.id limit 1),
         seen_count = greatest(1, i.seen_count - 1)
   where i.inspection_id = p_id and i.seen_count > 1;
  update public.issues i set seen_count = greatest(1, i.seen_count - x.n) from (select issue_id, count(*)::int n from public.issue_events where inspection_id = p_id group by 1) x where x.issue_id = i.id;
  delete from public.issue_events where inspection_id = p_id;
  delete from public.issues where inspection_id = p_id;
  delete from public.inspections where id = p_id;
end $$;

-- ── inspections (as in migration 42, except how issues are written) ──
create or replace function public._submit_inspection_impl(p jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path = public
AS $function$
declare
  me public.staff; st public.stores; base public.store_equipment; z public.zones;
  v_client uuid := (p->>'client_id')::uuid;
  v_today date := public.cairo_today();
  v_week  date := public.week_start_of(public.cairo_today());
  v_wait  numeric;                                  -- seconds the inspection waited on the device (null = sent directly)
  v_done_at timestamptz;                            -- when it was really done (null = sent directly)
  v_existing public.inspections;
  v_override boolean := coalesce((p->>'override')::boolean, false);
  act jsonb; r public.inspections; v_issues jsonb := '[]'::jsonb;
  req_rmk boolean := coalesce((public.setting('require_remarks_on_issue','false'::jsonb))::text::boolean, false);
  seq int := 0; it jsonb; eqc text; g int; d int; m int; q int;
  ct record; v_items jsonb := '[]'::jsonb;
  v_al_sys_in text; v_al_bad boolean; v_missing_cmt text;
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null then raise exception 'NOT_AUTHORIZED'; end if;
  if v_client is null then raise exception 'CLIENT_ID_REQUIRED'; end if;

  -- idempotent retry (offline sync)
  select * into v_existing from public.inspections where client_id = v_client;
  if v_existing.id is not null then
    if v_existing.tech_id <> me.id and not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
    return jsonb_build_object('id', v_existing.id, 'code', v_existing.inspection_code, 'replayed', true, 'overall', v_existing.overall_status);
  end if;

  -- done without internet and sent later: the day and the week are those of the work, not of the sending.
  -- the device sends how long it waited (not a date), so a clock that is wrong all along does not matter. A clock
  -- changed in between does shift it: both times stay on the inspection and a past week is written to the audit log. Anything that is not a
  -- wait of 0 to 7 days keeps today's date, as before; the reported time is still stored in performed_at.
  if jsonb_typeof(p->'offline_seconds') = 'number' then
    v_wait := (p->>'offline_seconds')::numeric;
    if v_wait >= 0 and v_wait <= 366 * 86400 then
      v_done_at := now() - make_interval(secs => v_wait::double precision);
      if v_wait <= 7 * 86400 then
        v_today := (v_done_at at time zone 'Africa/Cairo')::date;
        v_week  := public.week_start_of(v_today);
      end if;
    end if;
  end if;

  select * into st from public.stores where store_code = p->>'store_code';
  if st.store_code is null or not st.active then raise exception 'STORE_NOT_FOUND'; end if;
  if not public.can_access_store(st.store_code) then raise exception 'STORE_NOT_ASSIGNED'; end if;

  select * into base from public.store_equipment where store_code = st.store_code;
  if base.store_code is null then raise exception 'NO_BASE_QUANTITIES'; end if;
  select * into z from public.zones where id = st.zone_id;

  -- by date, so rows saved under the old Sunday week still count for the week they fall in
  if exists (select 1 from public.inspections where store_code = st.store_code and inspection_date between v_week and v_week + 6) then
    if not v_override then raise exception 'DUPLICATE_WEEK'; end if;
    if me.role <> 'admin' then raise exception 'OVERRIDE_ADMIN_ONLY'; end if;
    if length(trim(coalesce(p->>'override_reason',''))) = 0 then raise exception 'OVERRIDE_REASON_REQUIRED'; end if;
  else
    v_override := false;
  end if;

  select coalesce(jsonb_object_agg(code, active), '{}'::jsonb) into act from public.equipment_types;

  -- quantity checks for counted equipment
  foreach eqc in array array['p6','co2','fs'] loop
    q := case eqc when 'p6' then base.p6_qty when 'co2' then base.co2_qty else base.fs_qty end;
    if coalesce((act->>eqc)::boolean, true) then
      g := coalesce((p->eqc->>'good')::int, -1); d := coalesce((p->eqc->>'dmg')::int, -1); m := coalesce((p->eqc->>'miss')::int, -1);
      if least(g,d,m) < 0 then raise exception 'INVALID_COUNT:%', eqc; end if;
      if g + d + m <> q then raise exception 'COUNT_MISMATCH:%:%', eqc, q; end if;
    end if;
  end loop;

  r.p6_qty:=0; r.p6_good:=0; r.p6_dmg:=0; r.p6_miss:=0; r.co2_qty:=0; r.co2_good:=0; r.co2_dmg:=0; r.co2_miss:=0;
  r.fs_qty:=0; r.fs_good:=0; r.fs_dmg:=0; r.fs_miss:=0; r.hc_total:=0; r.hc_ok:=0;
  r.p6_status:='na'; r.co2_status:='na'; r.fs_status:='na'; r.hc_status:='na'; r.al_status:='na'; r.fp_status:='na';
  r.id := gen_random_uuid(); r.client_id := v_client; r.store_code := st.store_code; r.tech_id := me.id;
  r.week_start := v_week; r.inspection_date := v_today; r.submitted_at := now(); r.performed_at := v_done_at;
  r.store_name_snapshot := st.name; r.zone_snapshot := coalesce(z.code,''); r.tech_name_snapshot := me.full_name;
  r.inspection_code := 'INS-' || to_char(v_today,'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,6));

  if coalesce((act->>'p6')::boolean,true) then
    r.p6_qty := base.p6_qty; r.p6_good := (p->'p6'->>'good')::int; r.p6_dmg := (p->'p6'->>'dmg')::int; r.p6_miss := (p->'p6'->>'miss')::int;
    r.p6_status := case when r.p6_qty = 0 then 'na' when r.p6_dmg + r.p6_miss > 0 then 'issue' else 'ok' end; r.p6_rmk := nullif(trim(p->'p6'->>'rmk'),'');
  end if;
  if coalesce((act->>'co2')::boolean,true) then
    r.co2_qty := base.co2_qty; r.co2_good := (p->'co2'->>'good')::int; r.co2_dmg := (p->'co2'->>'dmg')::int; r.co2_miss := (p->'co2'->>'miss')::int;
    r.co2_status := case when r.co2_qty = 0 then 'na' when r.co2_dmg + r.co2_miss > 0 then 'issue' else 'ok' end; r.co2_rmk := nullif(trim(p->'co2'->>'rmk'),'');
  end if;
  if coalesce((act->>'fs')::boolean,true) then
    r.fs_qty := base.fs_qty; r.fs_good := (p->'fs'->>'good')::int; r.fs_dmg := (p->'fs'->>'dmg')::int; r.fs_miss := (p->'fs'->>'miss')::int;
    r.fs_status := case when r.fs_qty = 0 then 'na' when r.fs_dmg + r.fs_miss > 0 then 'issue' else 'ok' end; r.fs_rmk := nullif(trim(p->'fs'->>'rmk'),'');
  end if;
  if coalesce((act->>'hc')::boolean,true) then
    r.hc_total := base.hc_total; r.hc_ok := coalesce((p->'hc'->>'ok')::int, -1);
    if r.hc_ok < 0 or r.hc_ok > r.hc_total then raise exception 'INVALID_COUNT:hc'; end if;
    r.hc_hose := p->'hc'->>'hose'; r.hc_valve := p->'hc'->>'valve'; r.hc_glass := p->'hc'->>'glass';
    if r.hc_total > 0 and (r.hc_hose is null or r.hc_valve is null or r.hc_glass is null) then raise exception 'MISSING_FIELD:hc'; end if;
    r.hc_status := case when r.hc_total = 0 then 'na'
                        when r.hc_ok < r.hc_total or r.hc_hose <> 'good' or r.hc_valve <> 'good' or r.hc_glass <> 'good' then 'issue' else 'ok' end;
    r.hc_rmk := nullif(trim(p->'hc'->>'rmk'),'');
  end if;
  if coalesce((act->>'al')::boolean,true) then
    r.al_battery := p->'al'->>'battery'; r.al_detectors := p->'al'->>'detectors';
    r.al_mcp := p->'al'->>'mcp'; r.al_sounders := p->'al'->>'sounders';
    if r.al_battery is null or r.al_detectors is null or r.al_mcp is null or r.al_sounders is null then raise exception 'MISSING_FIELD:al'; end if;
    -- the overall alarm status is never chosen by hand: it follows from the items
    v_al_bad := r.al_battery <> 'good' or r.al_detectors <> 'good' or r.al_mcp <> 'good' or r.al_sounders <> 'working';
    r.al_system := case when v_al_bad then 'fault' else 'ok' end;
    v_al_sys_in := nullif(p->'al'->>'system', '');
    if v_al_sys_in is not null and v_al_sys_in <> r.al_system then raise exception 'AL_STATUS_MISMATCH'; end if;
    r.al_battery_rmk   := nullif(trim(p->'al'->>'battery_rmk'), '');
    r.al_detectors_rmk := nullif(trim(p->'al'->>'detectors_rmk'), '');
    r.al_mcp_rmk       := nullif(trim(p->'al'->>'mcp_rmk'), '');
    r.al_sounders_rmk  := nullif(trim(p->'al'->>'sounders_rmk'), '');
    -- every item that is not healthy needs its own comment
    v_missing_cmt := case when r.al_battery <> 'good' and r.al_battery_rmk is null then 'battery'
                          when r.al_detectors <> 'good' and r.al_detectors_rmk is null then 'detectors'
                          when r.al_mcp <> 'good' and r.al_mcp_rmk is null then 'mcp'
                          when r.al_sounders <> 'working' and r.al_sounders_rmk is null then 'sounders' end;
    if v_missing_cmt is not null then raise exception 'ITEM_COMMENT_REQUIRED:%', v_missing_cmt; end if;
    -- a comment is kept only for an item that has a fault
    if r.al_battery = 'good' then r.al_battery_rmk := null; end if;
    if r.al_detectors = 'good' then r.al_detectors_rmk := null; end if;
    if r.al_mcp = 'good' then r.al_mcp_rmk := null; end if;
    if r.al_sounders = 'working' then r.al_sounders_rmk := null; end if;
    r.al_status := case when v_al_bad then 'issue' else 'ok' end;
    r.al_rmk := nullif(trim(p->'al'->>'rmk'),'');
  end if;
  if coalesce((act->>'fp')::boolean,true) then
    r.fp_available := coalesce((p->'fp'->>'available')::boolean, false);
    if r.fp_available then
      r.fp_running := p->'fp'->>'running'; r.fp_tested := p->'fp'->>'tested';
      if r.fp_running not in ('running','not_running') or r.fp_tested not in ('tested','not_tested') then raise exception 'MISSING_FIELD:fp'; end if;
      r.fp_status := case when r.fp_running = 'not_running' or r.fp_tested = 'not_tested' then 'issue' else 'ok' end;
    else
      r.fp_running := 'na'; r.fp_tested := 'na'; r.fp_status := 'na';
    end if;
    r.fp_rmk := nullif(trim(p->'fp'->>'rmk'),'');
  end if;

  -- custom equipment types assigned to this store (added by admins from the UI)
  for ct in
    select et.code, et.kind, et.name_ar, et.issue_priority, si.qty
      from public.equipment_types et
      join public.store_items si on si.type_code = et.code and si.store_code = st.store_code
     where et.active and et.kind in ('count','check') and si.qty > 0
     order by et.sort, et.code
  loop
    it := p->'items'->ct.code;
    if it is null then raise exception 'MISSING_FIELD:%', ct.code; end if;
    if ct.kind = 'count' then
      g := coalesce((it->>'good')::int, -1); d := coalesce((it->>'dmg')::int, -1); m := coalesce((it->>'miss')::int, -1);
      if least(g, d, m) < 0 then raise exception 'INVALID_COUNT:%', ct.code; end if;
      if g + d + m <> ct.qty then raise exception 'COUNT_MISMATCH:%:%', ct.code, ct.qty; end if;
      v_items := v_items || jsonb_build_object('code', ct.code, 'kind', 'count', 'qty', ct.qty, 'good', g, 'dmg', d, 'miss', m,
        'status', case when d + m > 0 then 'issue' else 'ok' end, 'rmk', nullif(trim(it->>'rmk'), ''), 'prio', ct.issue_priority::text, 'name', ct.name_ar);
    else
      if (it->>'ok') is null then raise exception 'MISSING_FIELD:%', ct.code; end if;
      v_items := v_items || jsonb_build_object('code', ct.code, 'kind', 'check', 'qty', ct.qty, 'ok', (it->>'ok')::boolean,
        'status', case when (it->>'ok')::boolean then 'ok' else 'issue' end, 'rmk', nullif(trim(it->>'rmk'), ''), 'prio', ct.issue_priority::text, 'name', ct.name_ar);
    end if;
  end loop;

  r.general_remarks := nullif(trim(p->>'general_remarks'),'');
  r.overall_status := case when 'issue' in (r.p6_status, r.co2_status, r.fs_status, r.hc_status, r.al_status, r.fp_status)
                           or exists (select 1 from jsonb_array_elements(v_items) x where x->>'status' = 'issue') then 'warn' else 'ok' end;
  r.duplicate_override := v_override; r.override_reason := case when v_override then trim(p->>'override_reason') end;
  r.created_by := auth.uid();

  if req_rmk then
    if (r.p6_status='issue' and r.p6_rmk is null) or (r.co2_status='issue' and r.co2_rmk is null) or (r.fs_status='issue' and r.fs_rmk is null)
       or (r.hc_status='issue' and r.hc_rmk is null) or (r.fp_status='issue' and r.fp_rmk is null)
       or exists (select 1 from jsonb_array_elements(v_items) x where x->>'status' = 'issue' and x->>'rmk' is null) then
      raise exception 'REMARKS_REQUIRED';
    end if;
  end if;

  insert into public.inspections select r.*;
  -- a finished week that is already archived: this branch now counts for everyone who covers it
  if v_week < public.week_start_of(public.cairo_today()) then
    if not v_override then   -- a repeated inspection: the branch is counted already
      update public.weekly_snapshots w set done = greatest(w.done, least(w.total, w.done + 1)),
             by_me = case when w.staff_id = me.id then greatest(w.by_me, least(w.total, w.by_me + 1)) else w.by_me end
       where w.week_start = v_week and w.discipline = 'fire' and w.staff_id = any(public._fire_store_techs(r.store_code));
    end if;
    insert into public.audit_logs(actor_auth, actor_staff, action, entity, entity_id, detail)
    values (auth.uid(), me.id, 'late_inspection', 'inspections', r.id::text,
            jsonb_build_object('store_code', r.store_code, 'week_start', v_week, 'performed_at', v_done_at, 'offline_seconds', v_wait));
  end if;
  insert into public.inspection_items(inspection_id, type_code, kind, qty, good, dmg, miss, ok, status, rmk)
  select r.id, x->>'code', x->>'kind', (x->>'qty')::int, (x->>'good')::int, (x->>'dmg')::int, (x->>'miss')::int, (x->>'ok')::boolean, x->>'status', x->>'rmk'
    from jsonb_array_elements(v_items) x;

  -- issues: same rules as the pilot, generated server-side. A defect that already has an open issue is written on that issue
  -- (_inspection_issue), unless the technician said it is another one: p.new_issues = [equipment codes]
  for it in
    select x from jsonb_array_elements(jsonb_build_array(
      case when r.p6_status='issue' then jsonb_build_object('eq','p6','prio', case when r.p6_miss>0 then 'high' else 'medium' end,
        'txt', concat_ws(' · ', nullif(r.p6_dmg,0)||' تالفة', nullif(r.p6_miss,0)||' مفقودة', 'من إجمالي '||r.p6_qty, r.p6_rmk)) end,
      case when r.co2_status='issue' then jsonb_build_object('eq','co2','prio','medium',
        'txt', concat_ws(' · ', nullif(r.co2_dmg,0)||' تالفة', nullif(r.co2_miss,0)||' مفقودة', 'من إجمالي '||r.co2_qty, r.co2_rmk)) end,
      case when r.fs_status='issue' then jsonb_build_object('eq','fs','prio','medium',
        'txt', concat_ws(' · ', nullif(r.fs_dmg,0)||' تالفة', nullif(r.fs_miss,0)||' مفقودة', 'من إجمالي '||r.fs_qty, r.fs_rmk)) end,
      case when r.hc_status='issue' then jsonb_build_object('eq','hc','prio','medium',
        'txt', concat_ws(' · ', 'سليمة تماماً '||r.hc_ok||' من '||r.hc_total, 'الخرطوم: '||public.ar_value(r.hc_hose), 'الصمام: '||public.ar_value(r.hc_valve), 'الزجاج: '||public.ar_value(r.hc_glass), r.hc_rmk)) end,
      case when r.al_status='issue' then jsonb_build_object('eq','al',
        'prio', case when r.al_battery = 'failed' or 'missing' in (r.al_detectors, r.al_mcp, r.al_sounders) then 'critical' else 'high' end,
        'txt', concat_ws(' · ',
          case when r.al_battery <> 'good' then 'البطارية: '||public.ar_value(r.al_battery)||coalesce(' ('||r.al_battery_rmk||')','') end,
          case when r.al_detectors <> 'good' then 'الكواشف: '||public.ar_value(r.al_detectors)||coalesce(' ('||r.al_detectors_rmk||')','') end,
          case when r.al_mcp <> 'good' then 'MCP: '||public.ar_value(r.al_mcp)||coalesce(' ('||r.al_mcp_rmk||')','') end,
          case when r.al_sounders <> 'working' then 'الإنذار الصوتي: '||public.ar_value(r.al_sounders)||coalesce(' ('||r.al_sounders_rmk||')','') end,
          r.al_rmk)) end,
      case when r.fp_status='issue' then jsonb_build_object('eq','fp','prio','high',
        'txt', concat_ws(' · ', 'التشغيل: '||public.ar_value(r.fp_running), 'التجربة: '||public.ar_value(r.fp_tested), r.fp_rmk)) end
    )) x where x <> 'null'::jsonb
  loop
    seq := seq + 1;
    v_issues := v_issues || public._inspection_issue(r, seq, it->>'eq', it->>'txt', (it->>'prio')::public.issue_priority, p);
  end loop;

  for it in select x from jsonb_array_elements(v_items) x where x->>'status' = 'issue' loop
    seq := seq + 1;
    v_issues := v_issues || public._inspection_issue(r, seq, it->>'code',
            case when it->>'kind' = 'count'
                 then concat_ws(' · ', nullif((it->>'dmg')::int, 0) || ' تالفة', nullif((it->>'miss')::int, 0) || ' مفقودة', 'من إجمالي ' || (it->>'qty'), it->>'rmk')
                 else concat_ws(' · ', 'يوجد مشكلة', it->>'rmk') end,
            case when it->>'kind' = 'count' and (it->>'miss')::int > 0 and it->>'prio' in ('medium','low') then 'high' else it->>'prio' end::public.issue_priority, p);
  end loop;

  return jsonb_build_object('id', r.id, 'code', r.inspection_code, 'overall', r.overall_status, 'issues', v_issues, 'replayed', false);
end $function$;

-- ── work done without internet (migration 43): the fire report is one more kind, and work on an issue may bring photos ──
alter table public.work_receipts drop constraint if exists work_receipts_kind_check;
alter table public.work_receipts add constraint work_receipts_kind_check check (kind in ('fault', 'repair', 'audit', 'periodic', 'checklist', 'faultnote', 'issue', 'fire'));

-- Moves what this transaction just saved to the time the work was done.
create or replace function public._work_done_at(p_kind text, p_record uuid, p_done timestamptz) returns void
language plpgsql security definer set search_path = public as $$
declare v_at timestamptz := p_done; v_fault uuid; v_asset uuid; v_week date; v_late text; v_cur date := public.week_start_of(public.cairo_today());
begin
  if p_kind = 'fault' then
    v_fault := p_record;
    update public.asset_faults set reported_at = v_at where id = p_record;
    update public.asset_fault_events set at = v_at where fault_id = p_record and at = now();
    v_late := 'وقت البلاغ الفعلي: ';
  elsif p_kind in ('repair', 'faultnote') then
    v_fault := case when p_kind = 'faultnote' then p_record else (select fault_id from public.asset_maintenance where id = p_record) end;
    -- never before something already written in the fault's log: the log is read in this order
    select greatest(v_at, coalesce(max(e.at) + interval '1 millisecond', v_at)) into v_at from public.asset_fault_events e where e.fault_id = v_fault and e.at < now();
    v_at := least(v_at, now());
    update public.asset_fault_events set at = v_at where fault_id = v_fault and at = now();
    if p_kind = 'repair' then update public.asset_maintenance set performed_at = v_at where id = p_record;
    else
      update public.asset_faults set resolved_at = case when resolved_at = now() then v_at else resolved_at end,
             close_requested_at = case when close_requested_at = now() then v_at else close_requested_at end
       where id = v_fault and (resolved_at = now() or close_requested_at = now());
    end if;
  elsif p_kind = 'fire' and exists (select 1 from public.issues where id = p_record and created_at = now()) then
    update public.issues set created_at = v_at, last_seen_at = v_at where id = p_record;
    update public.notifications set body = body || E'\n' || 'وقت البلاغ الفعلي: ' || to_char(v_at at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI') where issue_id = p_record and created_at = now();
  elsif p_kind in ('issue', 'fire') then
    select greatest(v_at, coalesce(max(e.at) + interval '1 millisecond', v_at)) into v_at from public.issue_events e where e.issue_id = p_record and e.at < now();
    select greatest(v_at, i.created_at) into v_at from public.issues i where i.id = p_record;
    v_at := least(v_at, now());
    update public.issue_events set at = v_at where issue_id = p_record and at = now();
    update public.issues set resolved_at = v_at where id = p_record and resolved_at = now();
    update public.issues set last_seen_at = v_at where id = p_record and last_seen_at = now();
  elsif p_kind = 'checklist' then
    update public.checklist_audits set submitted_at = v_at, started_at = least(started_at, v_at) where id = p_record and submitted_at = now() returning fault_id into v_fault;
    -- a fault opened by this very submission (the audit's own log keeps the time of arrival: it cannot be changed)
    if v_fault is not null then
      update public.asset_faults set reported_at = v_at where id = v_fault and reported_at = now();
      update public.asset_fault_events set at = v_at where fault_id = v_fault and at = now();
    end if;
  elsif p_kind in ('audit', 'periodic') then
    v_week := public.week_start_of((v_at at time zone 'Africa/Cairo')::date);
    if p_kind = 'audit' then update public.asset_audits set performed_at = v_at, week_start = v_week where id = p_record returning asset_id into v_asset;
    else update public.asset_maintenance set performed_at = v_at where id = p_record returning asset_id into v_asset; end if;
    -- a finished week that is already archived: the unit now counts there
    if v_week < v_cur then
      update public.weekly_snapshots w set done = greatest(w.done, least(w.total, r.done)), by_me = greatest(w.by_me, least(w.total, r.by_me))
        from public._week_rows(v_week) r
       where w.week_start = v_week and w.staff_id = r.staff_id and w.discipline = r.discipline
         and w.discipline = (select category from public.assets where id = v_asset);
    end if;
  end if;
  if v_late is not null then
    update public.notifications set body = body || E'\n' || v_late || to_char(v_at at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI') where fault_id = v_fault and created_at = now();
  end if;
end $$;

-- p: {client_id, staff_id, kind, offline_seconds, body}. body is what the existing function of that kind takes.
-- staff_id: whose work it is; somebody else signing in while it is being sent must never save it under their name.
create or replace function public.submit_work(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.current_staff_id(); v_client uuid; v_kind text := p->>'kind'; b jsonb := coalesce(p->'body', '{}'); w public.work_receipts;
        r jsonb := '{}'; v_record uuid; v_wait numeric; v_done timestamptz := now();
begin
  if me is null then raise exception 'NOT_AUTHORIZED'; end if;
  if coalesce(p->>'staff_id', me::text) <> me::text then raise exception 'NOT_AUTHENTICATED'; end if;
  begin v_client := (p->>'client_id')::uuid; exception when others then raise exception 'CLIENT_ID_REQUIRED'; end;
  if v_client is null then raise exception 'CLIENT_ID_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('work-client:' || v_client::text, 0));
  select * into w from public.work_receipts where client_id = v_client;
  if w.client_id is not null then
    if w.staff_id <> me then raise exception 'NOT_AUTHORIZED'; end if;
    return w.result || jsonb_build_object('replayed', true);
  end if;

  b := b || jsonb_build_object('client_id', coalesce(b->>'client_id', v_client::text));
  case v_kind
    when 'fault'     then r := public.report_fault(b);
    when 'repair'    then r := public.add_repair(b);
    when 'audit'     then r := public.submit_asset_audit(b);
    when 'periodic'  then r := public.add_periodic_maintenance(b);
    when 'checklist' then r := public.save_checklist_audit(b || jsonb_build_object('submit', true));
    when 'fire'      then r := public.report_fire_issue(b);
    when 'faultnote' then
      begin v_record := (b->>'fault_id')::uuid; exception when others then raise exception 'FAULT_NOT_FOUND'; end;
      -- «start work» pressed without internet after a repair, which starts the fault by itself: it is as asked already
      begin perform public.update_fault(v_record, nullif(b->>'status', ''), b->>'note');
      exception when raise_exception then
        if sqlerrm <> 'NOTE_REQUIRED' or not exists (select 1 from public.asset_faults f where f.id = v_record and f.status = b->>'status') then raise; end if;
      end;
    when 'issue' then
      begin v_record := (b->>'issue_id')::uuid; exception when others then raise exception 'ISSUE_NOT_FOUND'; end;
      if coalesce(b->>'status', '') not in ('in_progress', 'resolved') then raise exception 'INVALID_TRANSITION'; end if;
      begin perform public.work_on_issue(v_record, (b->>'status')::public.issue_status, b->>'note');
      exception when raise_exception then
        if sqlerrm <> 'INVALID_TRANSITION' or b->>'status' <> 'in_progress' or nullif(trim(b->>'note'), '') is not null
           or not exists (select 1 from public.issues i where i.id = v_record and i.status = 'in_progress') then raise; end if;
      end;
      perform public._attach_issue_photos(b->'photos', v_record, 'repair', me);
    else raise exception 'INVALID_WORK_KIND';
  end case;
  v_record := coalesce(v_record, (r->>'id')::uuid);

  if jsonb_typeof(p->'offline_seconds') = 'number' then
    v_wait := (p->>'offline_seconds')::numeric;
    if v_wait > 120 and v_wait <= 366 * 86400 then
      v_done := now() - make_interval(secs => v_wait::double precision);
      -- saved before under the same id by an older way of sending: its time stands
      if v_wait <= 7 * 86400 and not coalesce((r->>'replayed')::boolean, false) then perform public._work_done_at(v_kind, v_record, v_done); end if;
    end if;
  end if;
  insert into public.work_receipts(client_id, staff_id, kind, record_id, result, done_at) values (v_client, me, v_kind, v_record, r, v_done);
  return r || jsonb_build_object('id', v_record, 'replayed', coalesce((r->>'replayed')::boolean, false));
end $$;

revoke execute on function public._work_done_at(text, uuid, timestamptz), public._attach_issue_photos(jsonb, uuid, text, uuid), public._issue_seen_again(public.issues, text, public.issue_priority, uuid, uuid),
  public._inspection_issue(public.inspections, int, text, text, public.issue_priority, jsonb), public._fire_issue_json(public.issues), public._submit_inspection_impl(jsonb) from public, anon, authenticated;
revoke execute on function public.submit_work(jsonb), public.report_fire_issue(jsonb), public.fire_branch(text), public.my_fire_issues(), public.can_report_fire(text), public.can_see_issue(uuid),
  public.can_upload_fire_photo(text), public.can_view_fire_photo(text, text), public.photo_in_use(text) from public, anon;
grant execute on function public.submit_work(jsonb), public.report_fire_issue(jsonb), public.fire_branch(text), public.my_fire_issues(), public.can_report_fire(text), public.can_see_issue(uuid),
  public.can_upload_fire_photo(text), public.can_view_fire_photo(text, text), public.photo_in_use(text) to authenticated;

commit;
