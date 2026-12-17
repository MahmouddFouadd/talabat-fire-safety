-- ═══════════════════════════════════════════════════════════════════
-- Migration 34 — department behaviour comes from the departments table, not from code
--
-- Until now the database decided "refrigeration = weekly audit, AC = periodic maintenance, RF-/AC- fault codes,
-- zone technicians only for refrigeration/AC" with hard-coded names. Each department now carries its own settings
-- (Settings → Maintenance → Departments, admin only):
--   unit_check      how a unit counts as checked: weekly_audit | periodic | both | none
--   weekly_target   the department appears in the weekly follow-up (technicians' weekly target)
--   fault_prefix    fault code prefix (2–5 capital letters); empty = first 3 letters of the code
--   zone_techs      technicians are assigned to zones for this department
--   zone_tech_limit maximum technicians per zone (empty = no limit; refrigeration keeps the per-zone limit)
--   builtin_role    the existing built-in technician role of the department (fixed; not editable from the app)
--   notify_name_ar  the word used in fault notifications (empty = the department's Arabic name)
--
-- The built-in departments are seeded with exactly what the code did before, so nothing changes for anybody
-- until the admin changes a setting. The built-in role checks (_legacy_*) are untouched; departments without a
-- built-in role are worked through admin-defined roles and permissions (migration 33).
-- Additive: no row is deleted; existing rows keep their values; historical fault codes are not touched.
-- Safe to run again.
-- ═══════════════════════════════════════════════════════════════════

-- ── 1. department settings (added once, seeded once with the previous hard-coded behaviour) ─────────
do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'departments' and column_name = 'unit_check') then
    alter table public.departments
      add column unit_check text not null default 'periodic' check (unit_check in ('weekly_audit', 'periodic', 'both', 'none')),
      add column weekly_target boolean not null default false,
      add column fault_prefix text check (fault_prefix is null or fault_prefix ~ '^[A-Z]{2,5}$'),
      add column zone_techs boolean not null default false,
      add column zone_tech_limit int check (zone_tech_limit is null or zone_tech_limit between 1 and 50),
      add column builtin_role text check (builtin_role is null or builtin_role in ('refrigeration_tech', 'ac_tech')),
      add column notify_name_ar text check (notify_name_ar is null or length(trim(notify_name_ar)) between 1 and 30);
    perform set_config('app.dept_seed', 'on', true);
    update public.departments set unit_check = 'weekly_audit', weekly_target = true, fault_prefix = 'RF', zone_techs = true,
           builtin_role = 'refrigeration_tech', notify_name_ar = 'تبريد'
     where code = 'refrigeration';
    update public.departments set unit_check = 'periodic', weekly_target = true, fault_prefix = 'AC', zone_techs = true,
           builtin_role = 'ac_tech', notify_name_ar = 'تكييف'
     where code = 'ac';
    perform set_config('app.dept_seed', 'off', true);
  end if;
end $$;
create unique index if not exists departments_fault_prefix_key on public.departments(fault_prefix) where fault_prefix is not null;
create unique index if not exists departments_builtin_role_key on public.departments(builtin_role) where builtin_role is not null;

-- ── 2. zone technicians / weekly snapshots: any registered department instead of a fixed list ─────
-- (existing values are refrigeration / ac / fire, all built-in departments that cannot be deleted, so the
--  foreign keys validate against the current data)
alter table public.zone_technicians drop constraint if exists zone_technicians_discipline_check;
alter table public.weekly_snapshots drop constraint if exists weekly_snapshots_discipline_check;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'zone_technicians_discipline_fkey') then
    alter table public.zone_technicians add constraint zone_technicians_discipline_fkey foreign key (discipline) references public.departments(code) not valid;
    alter table public.zone_technicians validate constraint zone_technicians_discipline_fkey;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'weekly_snapshots_discipline_fkey') then
    alter table public.weekly_snapshots add constraint weekly_snapshots_discipline_fkey foreign key (discipline) references public.departments(code) not valid;
    alter table public.weekly_snapshots validate constraint weekly_snapshots_discipline_fkey;
  end if;
end $$;

-- ── 3. helpers (internal; not callable from the app) ────────────────
-- how a unit of this department counts as checked; unknown categories keep the old default (periodic)
create or replace function public._unit_check(p text) returns text language sql stable as $$
  select coalesce((select d.unit_check from public.departments d where d.code = p), 'periodic')
$$;
-- the built-in technician role of a department (null when it has none)
create or replace function public._builtin_role(p text) returns text language sql stable as $$
  select d.builtin_role from public.departments d where d.code = p
$$;
-- was the unit checked in the week starting p_ws (Cairo time), optionally by one person
create or replace function public._checked_in_week(p_asset uuid, p_mode text, p_ws date, p_by uuid default null) returns boolean language sql stable as $$
  select (p_mode in ('periodic', 'both') and exists (
            select 1 from public.asset_maintenance m
             where m.asset_id = p_asset and m.kind = 'periodic' and (p_by is null or m.performed_by = p_by)
               and m.performed_at >= (p_ws::timestamp at time zone 'Africa/Cairo') and m.performed_at < ((p_ws + 7)::timestamp at time zone 'Africa/Cairo')))
      or (p_mode in ('weekly_audit', 'both') and exists (
            select 1 from public.asset_audits x where x.asset_id = p_asset and (p_by is null or x.performed_by = p_by) and x.week_start = p_ws))
$$;

-- fault code prefix and notification wording from the department (same results as before for the seeded values)
create or replace function public._fault_prefix(p text) returns text language sql stable security definer set search_path = public as $$
  select coalesce((select d.fault_prefix from public.departments d where d.code = p), upper(left(p, 3))) || '-'
$$;
create or replace function public._dept_name(p text) returns text language sql stable security definer set search_path = public as $$
  select coalesce((select coalesce(d.notify_name_ar, d.name_ar) from public.departments d where d.code = p), p)
$$;
-- inspection checklists: the admin, or the built-in technician of the department
create or replace function public._can_audit_category(p_role text, p_category text) returns boolean language sql stable security definer set search_path = public as $$
  select p_role = 'admin' or exists (select 1 from public.departments d where d.code = p_category and d.builtin_role = p_role)
$$;

-- ── 4. department guard: built-in role fixed, settings consistent with current assignments ─────────
create or replace function public._dept_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare flip boolean := coalesce(current_setting('app.dept_source_flip', true), '') = 'on';
        seed boolean := coalesce(current_setting('app.dept_seed', true), '') = 'on';
begin
  if tg_op = 'DELETE' then
    if old.builtin then raise exception 'DEPARTMENT_BUILTIN'; end if;
    if exists (select 1 from public.asset_types where department = old.code) then raise exception 'DEPARTMENT_IN_USE'; end if;
    if exists (select 1 from public.zone_technicians where discipline = old.code) then raise exception 'DEPARTMENT_IN_USE'; end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and flip and old.source = 'none' and new.source = 'assets' then new.updated_at := now(); return new; end if;
  if tg_op = 'UPDATE' and old.builtin and (new.code <> old.code or new.source <> old.source or not new.builtin) then raise exception 'DEPARTMENT_BUILTIN'; end if;
  if tg_op = 'INSERT' then new.builtin := false; new.source := 'none'; new.builtin_role := null; end if;
  if tg_op = 'UPDATE' and not old.builtin then new.source := old.source; new.builtin := false; end if;
  if tg_op = 'UPDATE' and not seed and new.builtin_role is distinct from old.builtin_role then raise exception 'DEPARTMENT_BUILTIN'; end if;
  if new.zone_techs and new.source <> 'assets' and not (tg_op = 'UPDATE' and old.zone_techs) then raise exception 'INVALID_SETTING: zone_techs'; end if;
  if tg_op = 'UPDATE' and old.zone_techs and not new.zone_techs and exists (select 1 from public.zone_technicians where discipline = old.code) then
    raise exception 'DEPARTMENT_IN_USE';
  end if;
  if new.zone_tech_limit is not null and (tg_op = 'INSERT' or new.zone_tech_limit is distinct from old.zone_tech_limit) then
    if exists (select 1 from public.zone_technicians zt join public.zones z on z.id = zt.zone_id
                where zt.discipline = new.code and not (new.code = 'refrigeration' and z.max_refrigeration_techs is not null)
                group by zt.zone_id having count(*) > new.zone_tech_limit) then
      raise exception 'ZONE_LIMIT_BELOW_CURRENT';
    end if;
  end if;
  if new.fault_prefix is not null and exists (select 1 from public.departments d where d.code <> new.code and d.fault_prefix = new.fault_prefix) then
    raise exception 'FAULT_PREFIX_TAKEN';
  end if;
  new.notify_name_ar := nullif(trim(coalesce(new.notify_name_ar, '')), '');
  new.updated_at := now();
  return new;
end $$;

-- ── 5. zone technicians: the department must use zone technicians; the role must be its technician role ──
create or replace function public.zone_tech_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare r text; n int; lim int; d public.departments;
begin
  select role::text into r from public.staff where id = new.staff_id and active;
  if r is null then raise exception 'STAFF_NOT_FOUND'; end if;
  select * into d from public.departments where code = new.discipline;
  if d.code is null or not d.zone_techs then raise exception 'ZONE_TECHS_DISABLED'; end if;
  -- a department with a built-in technician role takes only that role (as before);
  -- a department without one takes staff whose access is set by the admin (role "custom")
  if (d.builtin_role is not null and r <> d.builtin_role) or (d.builtin_role is null and r <> 'custom') then
    raise exception 'ROLE_MISMATCH';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('zone-tech:' || new.zone_id::text, 0));
  lim := d.zone_tech_limit;
  if new.discipline = 'refrigeration' then
    select coalesce(max_refrigeration_techs, lim) into lim from public.zones where id = new.zone_id;
  end if;
  if lim is not null then
    select count(*) into n from public.zone_technicians
     where zone_id = new.zone_id and discipline = new.discipline and staff_id <> new.staff_id;
    if n >= lim then raise exception 'ZONE_TECH_LIMIT'; end if;
  end if;
  new.assigned_by := coalesce(new.assigned_by, public.current_staff_id());
  return new;
end $$;

-- maintenance-manager scope "technician": built-in technicians, or anyone assigned to a zone as a technician
create or replace function public._ms_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.staff where id = new.staff_id and role::text = 'maintenance_manager') then raise exception 'ROLE_MISMATCH'; end if;
  if new.kind = 'discipline' and not public._is_unit_dept(new.value) then raise exception 'INVALID_SETTING: discipline'; end if;
  if new.kind = 'zone' and new.value <> '*' and not exists (select 1 from public.zones where id::text = new.value) then raise exception 'INVALID_SETTING: zone'; end if;
  if new.kind = 'store' and not exists (select 1 from public.stores where store_code = new.value) then raise exception 'STORE_NOT_FOUND'; end if;
  if new.kind = 'tech' and not exists (select 1 from public.staff s where s.id::text = new.value
       and (s.role::text in (select d.builtin_role from public.departments d where d.builtin_role is not null)
            or exists (select 1 from public.zone_technicians zt where zt.staff_id = s.id))) then
    raise exception 'INVALID_SETTING: tech';
  end if;
  new.created_by := coalesce(new.created_by, public.current_staff_id());
  return new;
end $$;

-- ── 6. existing functions: the department settings replace the hard-coded names ──
CREATE OR REPLACE FUNCTION public.maintenance_due(p_category text DEFAULT NULL::text)
 RETURNS TABLE(asset_id uuid, store_code text, store_name text, zone_id uuid, category text, type_code text, label text, last_service timestamp with time zone, interval_days integer, due_date date, days_overdue integer, status text, interval_value integer, interval_unit text, plan_source text, due_basis text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with u as (
    select a.id, a.store_code, a.category, a.type_code, a.label, s.name sname, s.zone_id szone,
           greatest(
             case public._unit_check(a.category) when 'weekly_audit' then (select max(x.performed_at) from public.asset_audits x where x.asset_id = a.id)
                  when 'both' then greatest((select max(m.performed_at) from public.asset_maintenance m where m.asset_id = a.id and m.kind = 'periodic'), (select max(x.performed_at) from public.asset_audits x where x.asset_id = a.id))
                  else (select max(m.performed_at) from public.asset_maintenance m where m.asset_id = a.id and m.kind = 'periodic') end,
             (select max(coalesce(c.reviewed_at, c.submitted_at)) from public.checklist_audits c where c.asset_id = a.id and c.pm_counted)) last_service,
           o.asset_id is not null as has_override,
           mp.type_code is not null as has_plan, coalesce(mp.approved, false) as approved,
           coalesce(mp.due_basis, 'last_service') basis, mp.anchor_date, mp.change_effect, mp.changed_at,
           mp.prev_interval_value, mp.prev_interval_unit,
           coalesce(o.interval_value, mp.interval_value) iv, coalesce(o.interval_unit, mp.interval_unit) iu
      from public.assets a join public.stores s on s.store_code = a.store_code and s.active
      left join public.maintenance_plans mp on mp.type_code = a.type_code and mp.active
      left join public.asset_plan_overrides o on o.asset_id = a.id and o.active
     where a.active and (p_category is null or a.category = p_category) and public._unit_check(a.category) <> 'none'
       and public._gate(public._legacy_can_access_assets(a.store_code, a.category), 'maintenance.view', a.store_code, a.category, a.type_code, a.id)),
  e as (   -- interval in force: "from the next cycle" keeps the previous one until the unit is serviced after the change
    select u.*,
           case when not has_override and change_effect = 'next_cycle' and prev_interval_value is not null and changed_at is not null
                     and (last_service is null or last_service < changed_at) then prev_interval_value else iv end ev,
           case when not has_override and change_effect = 'next_cycle' and prev_interval_value is not null and changed_at is not null
                     and (last_service is null or last_service < changed_at) then prev_interval_unit else iu end eu,
           (last_service at time zone 'Africa/Cairo')::date last_day
      from u),
  d as (
    select e.*, (has_override or (has_plan and approved)) usable,
           case when not (has_override or (has_plan and approved)) then null
                when basis = 'schedule' and not has_override then public._next_slot(coalesce(anchor_date, public.cairo_today()), ev, eu, last_day)
                when last_day is null then public.cairo_today()
                else public._add_interval(last_day, ev, eu) end due
      from e)
  select id, store_code, sname, szone, category, type_code, label, last_service,
         case when usable then public._interval_days(ev, eu) end,
         due,
         case when due is null then null else greatest(0, public.cairo_today() - due) end,
         case when not has_plan and not has_override then 'no_plan'
              when not usable then 'unapproved'
              when due < public.cairo_today() then 'overdue'
              when last_day is null and basis <> 'schedule' then 'due'
              when due <= public.cairo_today() + 3 then 'due'
              else 'ok' end,
         case when usable then ev end, case when usable then eu end,
         case when has_override then 'asset' when has_plan then 'type' end, basis
    from d
$function$;
CREATE OR REPLACE FUNCTION public._week_rows(p_week date)
 RETURNS TABLE(staff_id uuid, staff_name text, discipline text, done integer, by_me integer, total integer, zones text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with w as (select p_week ws, p_week + 6 we,
                    (p_week::timestamp at time zone 'Africa/Cairo') t0, ((p_week + 7)::timestamp at time zone 'Africa/Cairo') t1)
  -- fire safety: stores assigned to the technician
  select s.id, s.full_name, 'fire',
         (select count(distinct i.store_code) from public.inspections i, w
           where i.tech_id = s.id and i.inspection_date between w.ws and w.we)::int,
         (select count(distinct i.store_code) from public.inspections i, w
           where i.tech_id = s.id and i.inspection_date between w.ws and w.we)::int,
         (select count(*) from public.stores st where st.assigned_tech_id = s.id and st.active)::int,
         coalesce((select array_agg(z.code) from public.zones z where z.id = s.zone_id), '{}')
    from public.staff s where s.active and s.role::text = 'technician'
  union all
  -- equipment departments in the weekly follow-up: units in the zones the technician is assigned to
  select s.id, s.full_name, zt.discipline,
         (select count(distinct a.id) from public.assets a join public.stores st on st.store_code = a.store_code and st.active, w
           where st.zone_id = any(array_agg(zt.zone_id)) and a.active and a.category = zt.discipline
             and public._checked_in_week(a.id, dm.unit_check, w.ws))::int,
         (select count(distinct a.id) from public.assets a join public.stores st on st.store_code = a.store_code and st.active, w
           where st.zone_id = any(array_agg(zt.zone_id)) and a.active and a.category = zt.discipline
             and public._checked_in_week(a.id, dm.unit_check, w.ws, s.id))::int,
         (select count(*) from public.assets a join public.stores st on st.store_code = a.store_code and st.active
           where st.zone_id = any(array_agg(zt.zone_id)) and a.active and a.category = zt.discipline)::int,
         array_agg(distinct z.code order by z.code)
    from public.zone_technicians zt join public.staff s on s.id = zt.staff_id and s.active join public.zones z on z.id = zt.zone_id
    join public.departments dm on dm.code = zt.discipline and dm.weekly_target
   group by s.id, s.full_name, zt.discipline, dm.unit_check
$function$;
CREATE OR REPLACE FUNCTION public.maint_dashboard(p_zone uuid DEFAULT NULL::uuid, p_category text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare res jsonb; v_ws date := public.week_start_of(public.cairo_today());
        t0 timestamptz := (v_ws::timestamp at time zone 'Africa/Cairo'); t1 timestamptz := ((v_ws + 7)::timestamp at time zone 'Africa/Cairo');
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_category is not null and not exists (select 1 from public.departments where code = p_category and source = 'assets') then raise exception 'INVALID_CATEGORY'; end if;
  with f as (select x.* from public.asset_faults x join public.assets a on a.id = x.asset_id
              where (p_zone is null or x.zone_id = p_zone) and (p_category is null or a.category = p_category)),
  prev as (select x.*, lag(x.reported_at) over (partition by x.asset_id order by x.reported_at) prev_at
             from public.asset_faults x join public.assets a on a.id = x.asset_id where p_category is null or a.category = p_category),
  d as (select * from public.maintenance_due(null) where (p_zone is null or zone_id = p_zone) and (p_category is null or category = p_category)),
  u as (select a.id, a.category from public.assets a join public.stores st on st.store_code = a.store_code and st.active
         where a.active and a.category in (select code from public.departments where weekly_target) and (p_zone is null or st.zone_id = p_zone) and (p_category is null or a.category = p_category))
  select jsonb_build_object(
    'category', p_category,
    'faults', jsonb_build_object(
      'open', (select count(*) from f where status = 'open'),
      'in_progress', (select count(*) from f where status = 'in_progress'),
      'resolved_30d', (select count(*) from f where status = 'resolved' and resolved_at >= now() - interval '30 days'),
      'reported_30d', (select count(*) from f where reported_at >= now() - interval '30 days'),
      'repeat_30d', (select count(*) from prev where prev_at is not null and reported_at - prev_at <= interval '30 days'
                       and reported_at >= now() - interval '30 days' and (p_zone is null or zone_id = p_zone)),
      'avg_resolution_hours', (select round(avg(extract(epoch from resolved_at - reported_at) / 3600)::numeric, 1)
                                 from f where status = 'resolved' and resolved_at >= now() - interval '90 days'),
      'resolved_90d', (select count(*) from f where status = 'resolved' and resolved_at >= now() - interval '90 days')),
    'by_zone', (select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'code', z.code, 'name_ar', z.name_ar, 'name_en', z.name_en, 'active', x.n) order by x.n desc, z.sort), '[]')
                  from (select zone_id, count(*) n from f where status <> 'resolved' and zone_id is not null group by zone_id) x join public.zones z on z.id = x.zone_id),
    'by_type', (select coalesce(jsonb_agg(jsonb_build_object('type_code', type_code, 'active', a, 'last_90d', n) order by a desc, n desc, type_code), '[]')
                  from (select type_code, count(*) filter (where status <> 'resolved') a, count(*) filter (where reported_at >= now() - interval '90 days') n
                          from f group by type_code) x where a > 0 or n > 0),
    'due', (select coalesce(jsonb_object_agg(category, c), '{}') from (
              select category, jsonb_build_object('units', count(*), 'ok', count(*) filter (where status = 'ok'), 'due', count(*) filter (where status = 'due'),
                     'overdue', count(*) filter (where status = 'overdue'), 'no_plan', count(*) filter (where status = 'no_plan')) c
                from d group by category) x),
    'overdue_units', (select coalesce(jsonb_agg(jsonb_build_object('asset_id', asset_id, 'label', label, 'store_code', store_code, 'store_name', store_name,
                        'category', category, 'days_overdue', days_overdue, 'status', status) order by status desc, days_overdue desc nulls last), '[]')
                       from (select * from d where status in ('overdue', 'due') order by status desc, days_overdue desc nulls last limit 8) x),
    'recent', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'fault_code', fault_code, 'asset_label', asset_label, 'store_code', store_code,
                 'status', status, 'reported_at', reported_at, 'description', description) order by reported_at desc), '[]')
                 from (select * from f where status <> 'resolved' order by reported_at desc limit 6) x),
    'week', jsonb_build_object('week_start', v_ws, 'week_end', v_ws + 6, 'by_category', (
      select coalesce(jsonb_object_agg(category, jsonb_build_object('units', units, 'done', done)), '{}') from (
        select u.category, count(*) units,
               count(*) filter (where public._checked_in_week(u.id, public._unit_check(u.category), v_ws)) done
          from u group by u.category) w)),
    'notifications', jsonb_build_object(
      'unread_24h', (select count(*) from public.notifications where read_at is null and created_at < now() - interval '24 hours'),
      'recipients_24h', (select count(distinct recipient_id) from public.notifications where read_at is null and created_at < now() - interval '24 hours'),
      'sent_7d', (select count(*) from public.notifications where created_at >= now() - interval '7 days'))
  ) into res;
  return res;
end $function$;
CREATE OR REPLACE FUNCTION public.submit_asset_audit(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me public.staff; a public.assets; st public.stores; r public.asset_audits; v_client uuid;
  v_cond text := p->>'condition';
  v_temp text := trim(coalesce(p->>'temp_reading', '')); v_dig text := trim(coalesce(p->>'digital_reading', ''));
  v_clean text := trim(coalesce(p->>'cleaning_notes', '')); v_notes text := nullif(trim(coalesce(p->>'notes', '')), '');
  ph_temp jsonb; ph_dig jsonb; ph_clean jsonb;
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or not public._gate(me.role::text = 'admin' or exists (select 1 from public.departments d where d.builtin_role = me.role::text and d.unit_check in ('weekly_audit', 'both')), 'audits.perform') then raise exception 'NOT_AUTHORIZED'; end if;
  begin v_client := (p->>'client_id')::uuid; exception when others then raise exception 'CLIENT_ID_REQUIRED'; end;
  if v_client is null then raise exception 'CLIENT_ID_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('audit-client:' || v_client::text, 0));
  select * into r from public.asset_audits where client_id = v_client;
  if r.id is not null then
    if r.performed_by is distinct from me.id then raise exception 'NOT_AUTHORIZED'; end if;
    return jsonb_build_object('id', r.id, 'replayed', true);
  end if;

  begin select * into a from public.assets where id = (p->>'asset_id')::uuid; exception when others then raise exception 'ASSET_NOT_FOUND'; end;
  if a.id is null or not a.active or public._unit_check(a.category) not in ('weekly_audit', 'both') then raise exception 'ASSET_NOT_FOUND'; end if;
  if not public._gate((me.role::text = 'admin' or me.role::text = public._builtin_role(a.category)) and public._legacy_can_access_assets(a.store_code, a.category), 'audits.perform', a.store_code, a.category, a.type_code, a.id) then raise exception 'NOT_AUTHORIZED'; end if;
  if v_cond is null or v_cond not in ('ok', 'problem') then raise exception 'CONDITION_REQUIRED'; end if;
  if v_temp = '' then raise exception 'TEMP_REQUIRED'; end if;
  if v_dig = '' then raise exception 'DIGITAL_REQUIRED'; end if;
  if v_clean = '' then raise exception 'CLEANING_REQUIRED'; end if;
  if length(v_temp) > 60 or length(v_dig) > 60 or length(v_clean) > 2000 or length(coalesce(v_notes, '')) > 2000 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  if v_cond = 'problem' and v_notes is null then raise exception 'PROBLEM_NOTES_REQUIRED'; end if;
  ph_temp  := public._photo_count(p->'temp_photos', 1, 1, 'TEMP_PHOTO_REQUIRED');
  ph_dig   := public._photo_count(p->'digital_photos', 1, 1, 'DIGITAL_PHOTO_REQUIRED');
  ph_clean := public._photo_count(p->'cleaning_photos', 2, 2, 'CLEANING_PHOTOS_REQUIRED');

  select * into st from public.stores where store_code = a.store_code;
  insert into public.asset_audits(client_id, asset_id, store_code, zone_id, asset_label, week_start, condition, temp_reading, digital_reading,
                                  cleaning_notes, notes, performed_by, performer_name)
  values (v_client, a.id, a.store_code, st.zone_id, a.label, public.week_start_of(public.cairo_today()), v_cond, v_temp, v_dig,
          v_clean, v_notes, me.id, me.full_name)
  returning * into r;
  perform public._attach_photos(ph_temp, a, 'audit', r.id, 'temp', me.id);
  perform public._attach_photos(ph_dig, a, 'audit', r.id, 'digital', me.id);
  perform public._attach_photos(ph_clean, a, 'audit', r.id, 'cleaning', me.id);
  return jsonb_build_object('id', r.id, 'replayed', false, 'week_start', r.week_start);
end $function$;
CREATE OR REPLACE FUNCTION public.add_periodic_maintenance(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.staff; a public.assets; m public.asset_maintenance; v_client uuid; v_notes text := nullif(trim(coalesce(p->>'notes', '')), ''); ph jsonb;
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or not public._gate(me.role::text = 'admin' or exists (select 1 from public.departments d where d.builtin_role = me.role::text and d.unit_check in ('periodic', 'both')), 'maintenance.perform') then raise exception 'NOT_AUTHORIZED'; end if;
  begin v_client := (p->>'client_id')::uuid; exception when others then raise exception 'CLIENT_ID_REQUIRED'; end;
  if v_client is null then raise exception 'CLIENT_ID_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('maint-client:' || v_client::text, 0));
  select * into m from public.asset_maintenance where client_id = v_client;
  if m.id is not null then
    if m.performed_by is distinct from me.id then raise exception 'NOT_AUTHORIZED'; end if;
    return jsonb_build_object('id', m.id, 'replayed', true);
  end if;
  begin select * into a from public.assets where id = (p->>'asset_id')::uuid; exception when others then raise exception 'ASSET_NOT_FOUND'; end;
  if a.id is null or not a.active or public._unit_check(a.category) not in ('periodic', 'both') or not public._is_unit_dept(a.category) or (me.role::text in (select d.builtin_role from public.departments d where d.builtin_role is not null and d.unit_check in ('periodic', 'both')) and me.role::text is distinct from public._builtin_role(a.category) and not public.has_perm('maintenance.perform', a.store_code, a.category, a.type_code, a.id)) then raise exception 'ASSET_NOT_FOUND'; end if;
  if not public._gate((me.role::text = 'admin' or me.role::text = public._builtin_role(a.category)) and public._legacy_can_access_assets(a.store_code, a.category), 'maintenance.perform', a.store_code, a.category, a.type_code, a.id) then raise exception 'NOT_AUTHORIZED'; end if;
  if length(coalesce(v_notes, '')) > 2000 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  ph := public._photo_count(p->'photos', 1, 4, 'PHOTO_REQUIRED');
  insert into public.asset_maintenance(client_id, asset_id, store_code, kind, notes, performed_by, performer_name)
  values (v_client, a.id, a.store_code, 'periodic', v_notes, me.id, me.full_name) returning * into m;
  perform public._attach_photos(ph, a, 'maintenance', m.id, 'main', me.id);
  return jsonb_build_object('id', m.id, 'replayed', false);
end $function$;
CREATE OR REPLACE FUNCTION public.add_repair(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.staff; a public.assets; f public.asset_faults; m public.asset_maintenance; v_client uuid; v_notes text := trim(coalesce(p->>'notes', ''));
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or not public._gate(me.role::text in ('refrigeration_tech', 'ac_tech', 'admin'), 'faults.repair') then raise exception 'NOT_AUTHORIZED'; end if;
  begin v_client := (p->>'client_id')::uuid; exception when others then raise exception 'CLIENT_ID_REQUIRED'; end;
  if v_client is null then raise exception 'CLIENT_ID_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('maint-client:' || v_client::text, 0));
  select * into m from public.asset_maintenance where client_id = v_client;
  if m.id is not null then return jsonb_build_object('id', m.id, 'replayed', true); end if;

  begin select * into f from public.asset_faults where id = nullif(p->>'fault_id', '')::uuid; exception when others then raise exception 'FAULT_NOT_FOUND'; end;
  begin select * into a from public.assets where id = coalesce(f.asset_id, (p->>'asset_id')::uuid); exception when others then raise exception 'ASSET_NOT_FOUND'; end;
  if a.id is null or not public._is_unit_dept(a.category) then raise exception 'ASSET_NOT_FOUND'; end if;
  if not public._gate(me.role::text in ('refrigeration_tech', 'ac_tech', 'admin')
                       and not (me.role::text in (select d.builtin_role from public.departments d where d.builtin_role is not null) and me.role::text is distinct from public._builtin_role(a.category))
                       and public._legacy_can_access_assets(a.store_code, a.category),
                     'faults.repair', a.store_code, a.category, a.type_code, a.id, f.id is not null, f.assigned_to, f.reported_by) then raise exception 'NOT_AUTHORIZED'; end if;
  if f.id is not null and f.status in ('resolved', 'pending_close') then raise exception 'INVALID_TRANSITION'; end if;
  if length(v_notes) = 0 then raise exception 'NOTE_REQUIRED'; end if;
  if length(v_notes) > 2000 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  if jsonb_array_length(coalesce(p->'photos', '[]'::jsonb)) > 4 or jsonb_array_length(coalesce(p->'before_photos', '[]'::jsonb)) > 4 then raise exception 'TOO_MANY_PHOTOS'; end if;

  insert into public.asset_maintenance(client_id, asset_id, store_code, kind, fault_id, notes, performed_by, performer_name)
  values (v_client, a.id, a.store_code, 'corrective', f.id, v_notes, me.id, me.full_name) returning * into m;
  perform public._attach_photos(p->'before_photos', a, 'maintenance', m.id, 'before', me.id);
  perform public._attach_photos(p->'photos', a, 'maintenance', m.id, 'main', me.id);
  if f.id is not null and f.status = 'open' then perform public.update_fault(f.id, 'in_progress', null); end if;
  return jsonb_build_object('id', m.id, 'replayed', false);
end $function$;
CREATE OR REPLACE FUNCTION public.save_audit_template(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare tpl public.audit_templates; v_id uuid; it jsonb; i int := 0; keep uuid[] := '{}'; v_item uuid; v_types text[]; v_choices text[];
begin
  if not public.has_perm('audits.templates') then raise exception 'NOT_AUTHORIZED'; end if;
  if jsonb_typeof(p->'items') <> 'array' or jsonb_array_length(p->'items') = 0 then raise exception 'TEMPLATE_ITEMS_REQUIRED'; end if;
  if jsonb_array_length(p->'items') > 60 then raise exception 'TOO_MANY_ITEMS'; end if;
  if length(trim(coalesce(p->>'name_ar', ''))) = 0 or length(trim(coalesce(p->>'name_en', ''))) = 0 then raise exception 'NAME_REQUIRED'; end if;
  if jsonb_typeof(p->'type_codes') = 'array' and jsonb_array_length(p->'type_codes') > 0 then
    select array_agg(x) into v_types from jsonb_array_elements_text(p->'type_codes') x;
  end if;
  begin v_id := nullif(p->>'id', '')::uuid; exception when others then raise exception 'TEMPLATE_NOT_FOUND'; end;
  if v_id is not null then
    update public.audit_templates set name_ar = trim(p->>'name_ar'), name_en = trim(p->>'name_en'), description = nullif(trim(coalesce(p->>'description', '')), ''),
           kind = coalesce(p->>'kind', kind), discipline = nullif(p->>'discipline', ''), type_codes = v_types,
           requires_review = coalesce((p->>'requires_review')::boolean, requires_review), active = coalesce((p->>'active')::boolean, active),
           sort = coalesce((p->>'sort')::int, sort), updated_by = public.current_staff_id(), updated_at = now()
     where id = v_id returning * into tpl;
    if tpl.id is null then raise exception 'TEMPLATE_NOT_FOUND'; end if;
  else
    insert into public.audit_templates(name_ar, name_en, description, kind, discipline, type_codes, requires_review, active, sort, updated_by)
    values (trim(p->>'name_ar'), trim(p->>'name_en'), nullif(trim(coalesce(p->>'description', '')), ''), coalesce(p->>'kind', 'checklist'),
            nullif(p->>'discipline', ''), v_types, coalesce((p->>'requires_review')::boolean, true), coalesce((p->>'active')::boolean, true),
            coalesce((p->>'sort')::int, 0), public.current_staff_id())
    returning * into tpl;
  end if;
  -- a type restriction must fit the section

  for it in select * from jsonb_array_elements(p->'items') loop
    i := i + 1;
    if length(trim(coalesce(it->>'label_ar', ''))) = 0 or length(trim(coalesce(it->>'label_en', ''))) = 0 then raise exception 'ITEM_LABEL_REQUIRED'; end if;
    v_choices := null;
    if jsonb_typeof(it->'choices') = 'array' and jsonb_array_length(it->'choices') > 0 then
      select array_agg(trim(x)) into v_choices from jsonb_array_elements_text(it->'choices') x where trim(x) <> '';
    end if;
    begin v_item := nullif(it->>'id', '')::uuid; exception when others then v_item := null; end;
    if v_item is not null and exists (select 1 from public.audit_template_items where id = v_item and template_id = tpl.id) then
      update public.audit_template_items set sort = i, label_ar = trim(it->>'label_ar'), label_en = trim(it->>'label_en'), answer = it->>'answer',
             choices = v_choices, unit = nullif(trim(coalesce(it->>'unit', '')), ''), min_value = nullif(it->>'min_value', '')::numeric,
             max_value = nullif(it->>'max_value', '')::numeric, required = coalesce((it->>'required')::boolean, true),
             photo = coalesce(it->>'photo', 'optional'), note_on_fail = coalesce((it->>'note_on_fail')::boolean, true)
       where id = v_item;
    else
      insert into public.audit_template_items(template_id, sort, label_ar, label_en, answer, choices, unit, min_value, max_value, required, photo, note_on_fail)
      values (tpl.id, i, trim(it->>'label_ar'), trim(it->>'label_en'), it->>'answer', v_choices, nullif(trim(coalesce(it->>'unit', '')), ''),
              nullif(it->>'min_value', '')::numeric, nullif(it->>'max_value', '')::numeric, coalesce((it->>'required')::boolean, true),
              coalesce(it->>'photo', 'optional'), coalesce((it->>'note_on_fail')::boolean, true))
      returning id into v_item;
    end if;
    keep := keep || v_item;
  end loop;
  -- items left out are removed from the template (past audits keep their own copy)
  delete from public.audit_template_items where template_id = tpl.id and id <> all(keep);
  return tpl.id;
end $function$;
CREATE OR REPLACE FUNCTION public._can_receive_fault(p_staff uuid, f asset_faults, p_cat text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from public.staff s where s.id = p_staff and s.active)
     and ( exists (select 1 from public.staff s join public.stores st on st.store_code = f.store_code
                     join public.zone_technicians zt on zt.zone_id = st.zone_id and zt.staff_id = s.id and zt.discipline = p_cat
                    where s.id = p_staff and (s.role::text = public._builtin_role(p_cat) or (public._builtin_role(p_cat) is null and s.role::text = 'custom')))
        or public._dyn_allowed(p_staff, 'faults.receive', f.store_code, p_cat, f.type_code, f.asset_id, true, p_staff, f.reported_by))
     and not public._denied(p_staff, 'faults.receive', f.store_code, p_cat, f.type_code, f.asset_id, true, p_staff, f.reported_by)
$function$;

-- ── 7. grants ────────────────────────────────────────────────────────
revoke execute on function public._unit_check(text), public._builtin_role(text), public._checked_in_week(uuid, text, date, uuid),
  public._fault_prefix(text), public._dept_name(text), public._can_audit_category(text, text)
  from public, anon, authenticated;
