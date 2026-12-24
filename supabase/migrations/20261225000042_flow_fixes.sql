-- ═══════════════════════════════════════════════════════════════════
-- Migration 42 — work-flow fixes. Each function below is its latest version with only the change named above it.
-- Additive: one nullable column, one check on new names, new functions and two triggers. The only rows changed are the two
-- app-name settings, and only while they still hold the old default. Safe to run again.
-- Rollback: supabase/ops/42_flow_fixes_rollback.sql
-- ═══════════════════════════════════════════════════════════════════

-- ── 1. dashboard: faults waiting for closing approval, and units whose plan is not approved, are counted ──
create or replace function public.maint_dashboard(p_zone uuid DEFAULT NULL::uuid, p_category text DEFAULT NULL::text)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = public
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
      'pending_close', (select count(*) from f where status = 'pending_close'),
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
                     'overdue', count(*) filter (where status = 'overdue'), 'no_plan', count(*) filter (where status = 'no_plan'),
                     'unapproved', count(*) filter (where status = 'unapproved')) c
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

-- ── 2. a branch with equipment records is refused with a clear reason, before anything is deleted ──
create or replace function public.admin_delete_store(p_code text, p_force boolean DEFAULT false)
 returns jsonb
 language plpgsql
 security definer
 set search_path = public
AS $function$
declare n_ins int; n_iss int;
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if exists (select 1 from public.assets where store_code = p_code) then raise exception 'HAS_ASSETS'; end if;
  -- units that were here and moved away leave their records with the branch
  if exists (select 1 from public.asset_faults where store_code = p_code) or exists (select 1 from public.asset_maintenance where store_code = p_code)
     or exists (select 1 from public.asset_audits where store_code = p_code) or exists (select 1 from public.checklist_audits where store_code = p_code) then
    raise exception 'HAS_HISTORY';
  end if;
  if to_regclass('public.asset_transfers') is not null then
    if exists (select 1 from public.asset_transfers where p_code in (from_store, to_store)) then raise exception 'HAS_HISTORY'; end if;
  end if;
  select count(*) into n_ins from public.inspections where store_code = p_code;
  select count(*) into n_iss from public.issues where store_code = p_code;
  if (n_ins > 0 or n_iss > 0) and not p_force then
    return jsonb_build_object('needs_force', true, 'inspections', n_ins, 'issues', n_iss);
  end if;
  delete from public.issues where store_code = p_code;
  delete from public.inspections where store_code = p_code;
  delete from public.stores where store_code = p_code;
  if not found then raise exception 'STORE_NOT_FOUND'; end if;
  return jsonb_build_object('deleted', true, 'inspections', n_ins, 'issues', n_iss);
end $function$;

-- ── 3. zone technicians: a deactivated person takes no place; coming back needs a free place ──
create or replace function public.zone_tech_guard()
 returns trigger
 language plpgsql
 security definer
 set search_path = public
AS $function$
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
    select count(*) into n from public.zone_technicians zt join public.staff s on s.id = zt.staff_id and s.active   -- a deactivated person takes no place
     where zt.zone_id = new.zone_id and zt.discipline = new.discipline and zt.staff_id <> new.staff_id;
    if n >= lim then raise exception 'ZONE_TECH_LIMIT'; end if;
  end if;
  new.assigned_by := coalesce(new.assigned_by, public.current_staff_id());
  return new;
end $function$;

create or replace function public.zone_limit_guard()
 returns trigger
 language plpgsql
 security definer
 set search_path = public
AS $function$
declare n int;
begin
  if new.max_refrigeration_techs is not null
     and new.max_refrigeration_techs is distinct from old.max_refrigeration_techs then
    perform pg_advisory_xact_lock(hashtextextended('zone-tech:' || new.id::text, 0));
    select count(*) into n from public.zone_technicians zt join public.staff s on s.id = zt.staff_id and s.active
     where zt.zone_id = new.id and zt.discipline = 'refrigeration';
    if n > new.max_refrigeration_techs then raise exception 'ZONE_LIMIT_BELOW_CURRENT'; end if;
  end if;
  return new;
end $function$;

create or replace function public._staff_back_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not (new.active and not old.active) then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('zone-tech:' || zone_id::text, 0)) from (select distinct zone_id from public.zone_technicians where staff_id = new.id order by 1) z;
  if exists (select 1 from public.zone_technicians zt join public.departments d on d.code = zt.discipline join public.zones z on z.id = zt.zone_id
              where zt.staff_id = new.id
                and (select count(*) from public.zone_technicians o join public.staff s on s.id = o.staff_id and s.active
                      where o.zone_id = zt.zone_id and o.discipline = zt.discipline and o.staff_id <> new.id)
                    >= case when zt.discipline = 'refrigeration' then coalesce(z.max_refrigeration_techs, d.zone_tech_limit) else d.zone_tech_limit end) then
    raise exception 'ZONE_TECH_LIMIT';
  end if;
  return new;
end $$;
revoke execute on function public._staff_back_guard() from public, anon, authenticated;
drop trigger if exists trg_staff_back_guard on public.staff;
create trigger trg_staff_back_guard before update of active on public.staff for each row execute function public._staff_back_guard();

-- the unit page names only the technicians who still work here
create or replace function public.asset_overview(p_asset uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = public
AS $function$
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
                      join public.staff sf on sf.id = zt.staff_id and sf.active where s.store_code = a.store_code),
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
end $function$;

-- ── 4. activating a person checks the mobile number again (two active people with one number could not sign in with it) ──
create or replace function public.staff_phone_guard()
 returns trigger
 language plpgsql
 set search_path = public
AS $function$
begin
  if new.phone is not null and length(public.normalize_phone(new.phone)) > 0
     and (tg_op = 'INSERT' or public.normalize_phone(new.phone) is distinct from public.normalize_phone(old.phone) or (new.active and not old.active))
     and exists (select 1 from public.staff s where s.id <> new.id and s.active and public.normalize_phone(s.phone) = public.normalize_phone(new.phone)) then
    raise exception 'PHONE_TAKEN';
  end if;
  return new;
end $function$;

drop trigger if exists trg_staff_phone on public.staff;
create trigger trg_staff_phone before insert or update of phone, active on public.staff for each row execute function public.staff_phone_guard();

-- ── 5. a fire issue goes to an admin or a fire technician; the list says who covers the branch ──
create or replace function public.update_issue(p_issue uuid, p_status issue_status, p_assigned uuid DEFAULT NULL::uuid, p_note text DEFAULT NULL::text)
 returns void
 language plpgsql
 security definer
 set search_path = public
AS $function$
declare i public.issues; me uuid := public.current_staff_id();
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  select * into i from public.issues where id = p_issue for update;
  if i.id is null then raise exception 'ISSUE_NOT_FOUND'; end if;
  if i.status in ('resolved','closed') and p_status not in ('closed','open') then raise exception 'INVALID_TRANSITION'; end if;
  if p_status = 'assigned' and p_assigned is null and i.assigned_to is null then raise exception 'ASSIGNEE_REQUIRED'; end if;
  -- the current assignee is sent back with every other change, so only a new one is checked
  if p_assigned is distinct from i.assigned_to and p_assigned is not null and not exists (
       select 1 from public.staff where id = p_assigned and active and role::text in ('admin', 'technician')) then raise exception 'ASSIGNEE_NOT_ELIGIBLE'; end if;
  if p_status in ('resolved','closed') and length(trim(coalesce(p_note, i.resolution_notes, ''))) = 0 then raise exception 'RESOLUTION_NOTES_REQUIRED'; end if;

  update public.issues set
    status = p_status,
    assigned_to = coalesce(p_assigned, assigned_to),
    resolved_at = case when p_status in ('resolved','closed') then coalesce(resolved_at, now()) when p_status = 'open' then null else resolved_at end,
    resolved_by = case when p_status in ('resolved','closed') then coalesce(resolved_by, me) when p_status = 'open' then null else resolved_by end,
    resolution_notes = case when p_status in ('resolved','closed') then coalesce(nullif(trim(p_note),''), resolution_notes) else resolution_notes end
  where id = p_issue;
  insert into public.issue_events(issue_id, from_status, to_status, note, actor_id) values (p_issue, i.status, p_status, nullif(trim(p_note),''), me);
end $function$;

create or replace function public.issue_assignees(p_issue uuid) returns table(staff_id uuid, full_name text, role text, covers boolean)
language plpgsql stable security definer set search_path = public as $$
declare i public.issues;
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  select * into i from public.issues where id = p_issue;
  if i.id is null then raise exception 'ISSUE_NOT_FOUND'; end if;
  return query
    select s.id, s.full_name, s.role::text,
           s.role::text = 'admin' or coalesce(s.id = st.assigned_tech_id, false) or exists (select 1 from public.fire_staff_zones fz where fz.staff_id = s.id and fz.zone_id = st.zone_id and fz.active)
      from public.staff s join public.stores st on st.store_code = i.store_code
     where s.active and s.role::text in ('admin', 'technician')
     order by 4 desc, 2;
end $$;
revoke execute on function public.issue_assignees(uuid) from public, anon;
grant execute on function public.issue_assignees(uuid) to authenticated;

-- ── 6. reopening a fault tells the people who can work on it; «reopen» does not need «update» ──
create or replace function public.update_fault(p_fault uuid, p_status text, p_note text DEFAULT NULL::text)
 returns void
 language plpgsql
 security definer
 set search_path = public
AS $function$
declare me public.staff; f public.asset_faults; v_note text := nullif(trim(coalesce(p_note, '')), ''); recips uuid[]; st public.stores;
        v_policy text := public.setting('fault_close_policy') #>> '{}'; v_to text := p_status; v_solver uuid; v_reopen boolean := false; v_techs uuid[];
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null then raise exception 'NOT_AUTHORIZED'; end if;
  select * into f from public.asset_faults where id = p_fault for update;
  if f.id is null then raise exception 'FAULT_NOT_FOUND'; end if;
  -- «reopen» works on its own, for the faults it covers, without «update»
  if not public._can_work_fault(f) and not (f.status = 'resolved' and p_status = 'open' and public._gate(
       public.is_manager() and (public.setting('mm_can_reopen_faults') #>> '{}')::boolean and public._legacy_can_work_fault(f),
       'faults.reopen', f.store_code, null, f.type_code, f.asset_id, true, f.assigned_to, f.reported_by)) then raise exception 'NOT_AUTHORIZED'; end if;
  if v_note is not null and length(v_note) > 2000 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  if p_status is null or p_status = f.status then
    if v_note is null then raise exception 'NOTE_REQUIRED'; end if;
    insert into public.asset_fault_events(fault_id, kind, note, actor_id, actor_name, actor_role) values (f.id, 'note', v_note, me.id, me.full_name, me.role::text);
    return;
  end if;
  if p_status not in ('open', 'in_progress', 'resolved') then raise exception 'INVALID_TRANSITION'; end if;
  if f.status = 'resolved' then   -- reopen: admin, or a manager in scope when Settings allow it
    if p_status <> 'open' then raise exception 'INVALID_TRANSITION'; end if;
    if not public._gate(public.is_manager() and (public.setting('mm_can_reopen_faults') #>> '{}')::boolean, 'faults.reopen', f.store_code, null, f.type_code, f.asset_id) then raise exception 'INVALID_TRANSITION'; end if;
    if v_note is null then raise exception 'NOTE_REQUIRED'; end if;
    v_solver := f.resolved_by; v_reopen := true;
  end if;
  if f.status = 'pending_close' and p_status = 'resolved' then raise exception 'CLOSE_PENDING'; end if;   -- decided with review_fault_close
  if p_status = 'resolved' then
    if v_note is null then raise exception 'RESOLUTION_NOTES_REQUIRED'; end if;
    perform public._fault_close_check(f);
    if v_policy <> 'direct' then v_to := 'pending_close'; end if;   -- the technician asks; an approver decides
  end if;

  update public.asset_faults set status = v_to,
    resolved_at = case when v_to = 'resolved' then now() else null end,
    resolved_by = case when v_to = 'resolved' then me.id else null end,
    resolution_notes = case when v_to in ('resolved', 'pending_close') then v_note else resolution_notes end,
    close_requested_by = case when v_to = 'pending_close' then me.id else close_requested_by end,
    close_requested_at = case when v_to = 'pending_close' then now() else close_requested_at end,
    approved_by = case when v_to = 'open' then null else approved_by end,
    approver_name = case when v_to = 'open' then null else approver_name end,
    approved_at = case when v_to = 'open' then null else approved_at end
   where id = f.id returning * into f;
  insert into public.asset_fault_events(fault_id, kind, from_status, to_status, note, actor_id, actor_name, actor_role)
  values (f.id, 'status', case when p_status = f.status then null else (select e.to_status from public.asset_fault_events e where e.fault_id = f.id and e.kind in ('status', 'reported') order by e.id desc limit 1) end,
          v_to, v_note, me.id, me.full_name, me.role::text);

  select * into st from public.stores where store_code = f.store_code;
  if v_to = 'pending_close' then
    perform public._notify(public._close_approvers(f), 'fault_close_request', 'طلب إغلاق عطل — ' || f.asset_label || ' · ' || coalesce(st.name, f.store_code),
      concat_ws(E'\n', 'الكود: ' || f.fault_code, 'الفني: ' || me.full_name, 'اللي اتعمل: ' || v_note), f);
  else
    if v_reopen and not exists (select 1 from public.staff where id = f.assigned_to and active) then
      select array_agg(x) into v_techs from (
        select zt.staff_id x from public.zone_technicians zt join public.staff s on s.id = zt.staff_id and s.active
         where zt.zone_id = st.zone_id and zt.discipline = public.fault_category(f.asset_id)
        union select h from public._perm_holders('faults.receive', f.store_code, public.fault_category(f.asset_id), f.type_code, f.asset_id) h) q;
    end if;
    select array_agg(distinct x) into recips from (select f.reported_by x union select f.assigned_to where f.assigned_to is not null and f.assigned_to <> me.id
                                                      union select id from public.staff where role = 'admin' and active
                                                      -- reopened: also whoever solved it, and when nobody is assigned the people who hear of a new fault
                                                      union select s.id from public.staff s where s.id = v_solver and s.active and s.id <> me.id
                                                      union select r from unnest(v_techs) r) q;
    perform public._notify(recips, 'fault_status', 'تحديث عطل ' || f.asset_label || ' — ' || coalesce(st.name, f.store_code),
      concat_ws(E'\n', 'الحالة: ' || case v_to when 'open' then 'مفتوح' when 'in_progress' then 'جاري الإصلاح' else 'اتحل' end,
                'بواسطة: ' || me.full_name, v_note), f);
  end if;
end $function$;

-- ── 7. recording a repair starts an open fault by itself, without «update» ──
create or replace function public._repair_starts_fault(f public.asset_faults, me public.staff) returns void
language plpgsql security definer set search_path = public as $$
declare recips uuid[]; st public.stores;
begin
  update public.asset_faults set status = 'in_progress' where id = f.id and status = 'open' returning * into f;
  if f.id is null then return; end if;
  insert into public.asset_fault_events(fault_id, kind, from_status, to_status, actor_id, actor_name, actor_role)
  values (f.id, 'status', 'open', 'in_progress', me.id, me.full_name, me.role::text);
  select * into st from public.stores where store_code = f.store_code;
  select array_agg(distinct x) into recips from (select f.reported_by x union select f.assigned_to union select id from public.staff where role = 'admin' and active) q;
  perform public._notify(recips, 'fault_status', 'تحديث عطل ' || f.asset_label || ' — ' || coalesce(st.name, f.store_code),
    concat_ws(E'\n', 'الحالة: جاري الإصلاح', 'بواسطة: ' || me.full_name), f);
end $$;
revoke execute on function public._repair_starts_fault(public.asset_faults, public.staff) from public, anon, authenticated;

create or replace function public.add_repair(p jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path = public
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
  if f.id is not null and f.status = 'open' then perform public._repair_starts_fault(f, me); end if;
  return jsonb_build_object('id', m.id, 'replayed', false);
end $function$;

-- ── 8. technicians' performance counts faults that were really closed ──
create or replace function public.tech_performance(p_from date, p_to date, p_category text DEFAULT NULL::text)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = public
AS $function$
declare t0 timestamptz; t1 timestamptz; w_last date; w_first date; res jsonb;
begin
  -- admins: everyone; maintenance managers: only technicians and work inside their own scope
  if not public._gate(public.is_manager(), 'reports.performance') then raise exception 'NOT_AUTHORIZED'; end if;
  if p_category is not null and not exists (select 1 from public.departments where code = p_category and source = 'assets') then raise exception 'INVALID_CATEGORY'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'INVALID_RANGE'; end if;
  t0 := (p_from::timestamp at time zone 'Africa/Cairo'); t1 := ((p_to + 1)::timestamp at time zone 'Africa/Cairo');
  w_last := public.week_start_of(p_to); w_first := w_last - 49;

  with techs as (
    -- built-in technicians: the department of their role; technicians on admin-defined roles: each department they are a zone technician of
    select s.id, s.full_name, s.active, s.role::text as role, d.code as cat
      from public.staff s join public.departments d on d.builtin_role = s.role::text
     where (public.is_admin() or s.id in (select t.staff_id from public.my_team() t))
       and (p_category is null or d.code = p_category)
    union
    select s.id, s.full_name, s.active, s.role::text, zt.discipline
      from public.staff s join public.zone_technicians zt on zt.staff_id = s.id
     where s.role::text = 'custom'
       and (public.is_admin() or s.id in (select t.staff_id from public.my_team() t))
       and (p_category is null or zt.discipline = p_category)),
  fc as (select f.id, f.reported_at, f.status, f.zone_id, a.category as cat, f.resolved_by, f.resolved_at,
                 case when f.approved_at is not null then f.close_requested_at end as asked_at from public.asset_faults f join public.assets a on a.id = f.asset_id
          where public.is_admin() or public.can_access_assets(f.store_code, a.category)),
  ev as (select e.fault_id, e.kind, e.to_status, e.actor_id, e.at, fc.reported_at from public.asset_fault_events e join fc on fc.id = e.fault_id),
  -- faults really closed in the period, under whoever solved them — the same list as "Faults → resolved by": a closing
  -- request that is waiting or was returned does not count. The time taken ends when the technician asked to close
  res_ev as (
    select resolved_by as actor_id, id as fault_id, coalesce(asked_at, resolved_at) as at, reported_at from fc
     where status = 'resolved' and resolved_at >= t0 and resolved_at < t1),
  svc as (
    select x.performed_by as staff_id, x.performed_at as at, a.category as cat from public.asset_audits x join public.assets a on a.id = x.asset_id
     where public.is_admin() or public.can_access_assets(x.store_code, a.category)
    union all
    select performed_by, performed_at, a.category from public.asset_maintenance m join public.assets a on a.id = m.asset_id
     where m.kind = 'periodic' and (public.is_admin() or public.can_access_assets(m.store_code, a.category))),
  zones_of as (
    select zt.staff_id, zt.discipline, array_agg(z.code order by z.sort, z.code) as codes, array_agg(z.id) as ids
      from public.zone_technicians zt join public.zones z on z.id = zt.zone_id
     where public.is_admin() or exists (select 1 from public.stores st where st.zone_id = zt.zone_id and public.can_access_assets(st.store_code, zt.discipline))
     group by zt.staff_id, zt.discipline),
  rows as (
    select t.id, t.full_name, t.active, t.role, t.cat,
           coalesce(zo.codes, '{}') as zones,
           (select count(*) from res_ev r where r.actor_id = t.id) as resolved,
           (select round(avg(extract(epoch from r.at - r.reported_at) / 3600)::numeric, 1) from res_ev r where r.actor_id = t.id) as avg_hours,
           (select count(distinct fault_id) from ev where actor_id = t.id and kind = 'status' and to_status = 'in_progress' and at >= t0 and at < t1) as started,
           (select count(*) from ev where actor_id = t.id and kind = 'note' and at >= t0 and at < t1) as notes,
           (select count(*) from public.asset_maintenance m join public.assets a on a.id = m.asset_id where m.performed_by = t.id and m.kind = 'corrective' and m.performed_at >= t0 and m.performed_at < t1
              and (public.is_admin() or public.can_access_assets(m.store_code, a.category))) as repairs,
           (select count(*) from svc where svc.staff_id = t.id and svc.cat = t.cat and svc.at >= t0 and svc.at < t1) as service,
           (select count(*) from fc where fc.status <> 'resolved' and fc.cat = t.cat and fc.zone_id = any(coalesce(zo.ids, '{}'))) as open_now,
           (select floor(extract(epoch from now() - min(fc.reported_at)) / 86400)::int from fc
             where fc.status <> 'resolved' and fc.cat = t.cat and fc.zone_id = any(coalesce(zo.ids, '{}'))) as oldest_open_days,
           (select jsonb_agg(jsonb_build_object('week_start', w.ws,
                     'resolved', (select count(*) from fc where fc.resolved_by = t.id and fc.status = 'resolved'
                                    and fc.resolved_at >= (w.ws::timestamp at time zone 'Africa/Cairo') and fc.resolved_at < ((w.ws + 7)::timestamp at time zone 'Africa/Cairo')),
                     'service', (select count(*) from svc where svc.staff_id = t.id and svc.cat = t.cat
                                    and svc.at >= (w.ws::timestamp at time zone 'Africa/Cairo') and svc.at < ((w.ws + 7)::timestamp at time zone 'Africa/Cairo')))
                   order by w.ws)
              from (select g::date as ws from generate_series(w_first, w_last, interval '7 days') g) w) as weeks
      from techs t left join zones_of zo on zo.staff_id = t.id and zo.discipline = t.cat)
  select jsonb_build_object('from', p_from, 'to', p_to, 'category', p_category,
    'techs', coalesce(jsonb_agg(jsonb_build_object(
        'staff_id', r.id, 'name', r.full_name, 'active', r.active, 'discipline', r.cat, 'zones', to_jsonb(r.zones),
        'resolved', r.resolved, 'avg_hours', r.avg_hours, 'started', r.started, 'notes', r.notes, 'repairs', r.repairs,
        'service', r.service, 'open_now', r.open_now, 'oldest_open_days', r.oldest_open_days, 'weeks', r.weeks)
      order by r.cat, r.resolved desc, r.full_name), '[]'))
    into res
    from rows r
   where r.active or r.resolved + r.started + r.notes + r.repairs + r.service > 0;
  return res;
end $function$;

-- ── 9. a returned audit sent again keeps its result «fault» and drops the old review note ──
create or replace function public.save_checklist_audit(p jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path = public
AS $function$
declare
  me public.staff; a public.assets; st public.stores; z public.zones; tpl public.audit_templates; r public.checklist_audits; f public.asset_faults;
  v_client uuid; v_id uuid; v_submit boolean := coalesce((p->>'submit')::boolean, false); v_fault boolean := coalesce((p->>'create_fault')::boolean, false);
  v_items jsonb; v_answers jsonb := '[]'; it jsonb; ans jsonb; v_val text; v_num numeric; v_fail boolean; n_fail int := 0; v_photos jsonb; n_ph int;
  v_from text; v_review boolean; v_mode text; v_maxph int := (public.setting('audit_max_photos') #>> '{}')::int; v_notes text := nullif(trim(coalesce(p->>'notes', '')), '');
  v_desc text; failed text[] := '{}'; recips uuid[]; v_rel uuid; ph text; v_slot text;
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or not public._gate(me.role::text in ('admin', 'refrigeration_tech', 'ac_tech'), 'audits.perform') then raise exception 'NOT_AUTHORIZED'; end if;
  begin v_client := (p->>'client_id')::uuid; exception when others then raise exception 'CLIENT_ID_REQUIRED'; end;
  if v_client is null then raise exception 'CLIENT_ID_REQUIRED'; end if;
  begin v_id := nullif(p->>'id', '')::uuid; exception when others then raise exception 'AUDIT_NOT_FOUND'; end;
  if length(coalesce(v_notes, '')) > 2000 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  perform pg_advisory_xact_lock(hashtextextended('checklist-client:' || coalesce(v_id::text, v_client::text), 0));

  if v_id is not null then select * into r from public.checklist_audits where id = v_id for update;
  else select * into r from public.checklist_audits where client_id = v_client for update; end if;
  if v_id is not null and r.id is null then raise exception 'AUDIT_NOT_FOUND'; end if;

  if r.id is not null then
    if r.performed_by is distinct from me.id then raise exception 'NOT_AUTHORIZED'; end if;
    if r.status not in ('draft', 'returned') then
      -- the same submission sent twice (double tap, retry after a lost answer) is not an error
      if v_submit and r.client_id = v_client then
        return jsonb_build_object('id', r.id, 'code', r.audit_code, 'status', r.status, 'result', r.result, 'fault_id', r.fault_id, 'replayed', true);
      end if;
      raise exception 'AUDIT_LOCKED';
    end if;
    select * into a from public.assets where id = r.asset_id;
    v_items := r.items;
  else
    if not v_submit and not (public.setting('audit_allow_drafts') #>> '{}')::boolean then raise exception 'DRAFTS_DISABLED'; end if;
    begin select * into a from public.assets where id = (p->>'asset_id')::uuid; exception when others then raise exception 'ASSET_NOT_FOUND'; end;
    if a.id is null or not a.active then raise exception 'ASSET_NOT_FOUND'; end if;
    begin select * into tpl from public.audit_templates where id = (p->>'template_id')::uuid; exception when others then raise exception 'TEMPLATE_NOT_FOUND'; end;
    if tpl.id is null or not tpl.active then raise exception 'TEMPLATE_NOT_FOUND'; end if;
    if (tpl.discipline is not null and tpl.discipline <> a.category) or (tpl.type_codes is not null and not a.type_code = any(tpl.type_codes)) then
      raise exception 'TEMPLATE_NOT_APPLICABLE';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'label_ar', i.label_ar, 'label_en', i.label_en, 'answer', i.answer, 'choices', to_jsonb(i.choices),
             'unit', i.unit, 'min', i.min_value, 'max', i.max_value, 'required', i.required, 'photo', i.photo, 'note_on_fail', i.note_on_fail) order by i.sort, i.id), '[]')
      into v_items from public.audit_template_items i where i.template_id = tpl.id;
    if jsonb_array_length(v_items) = 0 then raise exception 'TEMPLATE_ITEMS_REQUIRED'; end if;
    begin v_rel := nullif(p->>'related_fault_id', '')::uuid; exception when others then raise exception 'FAULT_NOT_FOUND'; end;
    if v_rel is not null and not exists (select 1 from public.asset_faults where id = v_rel and asset_id = a.id) then raise exception 'FAULT_NOT_FOUND'; end if;
  end if;
  -- the unit must be in the caller's scope now (a moved unit / changed zone ends the right to edit)
  if not public._gate(public._can_audit_category(me.role::text, a.category) and public._legacy_can_access_assets(a.store_code, a.category), 'audits.perform', a.store_code, a.category, a.type_code, a.id) then raise exception 'NOT_AUTHORIZED'; end if;
  select * into st from public.stores where store_code = a.store_code;
  if st.store_code is null or not st.active then raise exception 'STORE_NOT_FOUND'; end if;
  if v_id is null and r.id is null and not a.active then raise exception 'ASSET_NOT_FOUND'; end if;

  -- answers: only items of the audit's own snapshot; validated in full on submit
  for it in select * from jsonb_array_elements(v_items) loop
    select x into ans from jsonb_array_elements(coalesce(p->'answers', '[]')) x where x->>'item_id' = it->>'id' limit 1;
    v_val := nullif(trim(coalesce(ans->>'value', '')), '');
    v_photos := case when jsonb_typeof(ans->'photos') = 'array' then ans->'photos' else '[]'::jsonb end;
    n_ph := jsonb_array_length(v_photos);
    if n_ph > v_maxph then raise exception 'TOO_MANY_PHOTOS'; end if;
    if length(coalesce(ans->>'note', '')) > 1000 or length(coalesce(v_val, '')) > 1000 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
    v_fail := false; v_num := null;
    if v_val is not null then
      case it->>'answer'
        when 'pass_fail' then
          if v_val not in ('pass', 'fail', 'na') then raise exception 'INVALID_ANSWER'; end if;
          v_fail := v_val = 'fail';
        when 'number' then
          begin v_num := v_val::numeric; exception when others then raise exception 'INVALID_NUMBER'; end;
          -- a reading outside the item's limits counts as a failed item
          v_fail := (it->>'min' is not null and v_num < (it->>'min')::numeric) or (it->>'max' is not null and v_num > (it->>'max')::numeric);
        when 'choice' then
          if not (it->'choices') ? v_val then raise exception 'INVALID_ANSWER'; end if;
        else null;
      end case;
    end if;
    if v_submit then
      if (it->>'required')::boolean and v_val is null then raise exception 'ANSWER_REQUIRED: %', it->>'label_ar'; end if;
      if v_fail and (it->>'note_on_fail')::boolean and length(trim(coalesce(ans->>'note', ''))) = 0 then raise exception 'FAIL_NOTE_REQUIRED: %', it->>'label_ar'; end if;
      if (it->>'photo' = 'required' or (it->>'photo' = 'on_fail' and v_fail)) and n_ph = 0 then raise exception 'ITEM_PHOTO_REQUIRED: %', it->>'label_ar'; end if;
    end if;
    if it->>'photo' = 'none' and n_ph > 0 then raise exception 'TOO_MANY_PHOTOS'; end if;
    if v_fail then n_fail := n_fail + 1; failed := failed || (it->>'label_ar'); end if;
    v_answers := v_answers || jsonb_build_object('item_id', it->>'id', 'value', v_val, 'num', v_num, 'fail', v_fail,
                                                 'note', nullif(trim(coalesce(ans->>'note', '')), ''), 'photos', v_photos);
  end loop;
  if v_fault and not v_submit then raise exception 'INVALID_TRANSITION'; end if;
  if v_fault and n_fail = 0 then raise exception 'NO_FAILED_ITEMS'; end if;

  if r.id is null then
    insert into public.checklist_audits(client_id, audit_code, template_id, template_name_ar, template_name_en, items, asset_id, store_code, zone_id, asset_label,
                                        category, type_code, kind, related_fault_id, answers, notes, performed_by, performer_name)
    values (v_client, 'AU-' || to_char(public.cairo_today(), 'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 5)),
            tpl.id, tpl.name_ar, tpl.name_en, v_items, a.id, a.store_code, st.zone_id, a.label, a.category, a.type_code,
            case when v_rel is not null then 'fault_linked' when tpl.kind = 'scheduled' then 'scheduled' else 'spot' end, v_rel,
            v_answers, v_notes, me.id, me.full_name)
    returning * into r;
    perform public._audit_event(r, 'created', null, null, me);
    v_from := 'draft';
  else
    v_from := r.status;
    update public.checklist_audits set answers = v_answers, notes = v_notes, updated_at = now() where id = r.id returning * into r;
    if not v_submit then perform public._audit_event(r, 'saved', v_from, null, me); end if;
  end if;

  -- link the item photos to the audit (each file belongs to one record only)
  for ans in select * from jsonb_array_elements(v_answers) loop
    v_slot := 'q' || replace(ans->>'item_id', '-', '');
    for ph in select jsonb_array_elements_text(ans->'photos') loop
      if exists (select 1 from public.asset_photos x where x.path = ph) then
        if not exists (select 1 from public.asset_photos x where x.path = ph and x.record_kind = 'checklist' and x.record_id = r.id) then raise exception 'INVALID_PHOTO'; end if;
      else
        perform public._attach_photos(jsonb_build_array(ph), a, 'checklist', r.id, v_slot, me.id);
      end if;
    end loop;
  end loop;

  if v_submit then
    v_mode := public.setting('audit_review_mode') #>> '{}';
    v_review := case v_mode when 'always' then true when 'never' then false
                else coalesce((select requires_review from public.audit_templates where id = r.template_id), true) end;
    update public.checklist_audits set status = case when v_review then 'submitted' else 'closed' end,
           result = case when n_fail = 0 then 'ok' when v_fault or r.fault_id is not null then 'fault' else 'remarks' end,   -- sent again: its fault report still stands
           submitted_at = now(), reviewed_by = null, reviewer_name = null, reviewed_at = null, review_note = null   -- the return reason stays in the audit's history
     where id = r.id returning * into r;
    perform public._audit_event(r, case when v_review then 'submitted' else 'closed' end, v_from, null, me);

    if v_fault then
      v_desc := coalesce(nullif(trim(coalesce(p->>'fault_description', '')), ''),
                         'من الفحص ' || r.audit_code || ': ' || array_to_string(failed, '، '));
      if length(v_desc) > 2000 then v_desc := left(v_desc, 2000); end if;
      select * into z from public.zones where id = st.zone_id;
      insert into public.asset_faults(fault_code, client_id, asset_id, store_code, zone_id, asset_label, type_code, description, reported_by, reporter_name, source_audit_id)
      values (public._fault_prefix(a.category) || to_char(public.cairo_today(), 'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 5)),
              gen_random_uuid(), a.id, a.store_code, st.zone_id, a.label, a.type_code, v_desc, me.id, me.full_name, r.id)
      returning * into f;
      insert into public.asset_fault_events(fault_id, kind, to_status, note, actor_id, actor_name, actor_role)
      values (f.id, 'reported', 'open', v_desc, me.id, me.full_name, me.role::text);
      update public.checklist_audits set fault_id = f.id where id = r.id returning * into r;
      perform public._audit_event(r, 'fault_opened', r.status, f.fault_code, me);
      -- the zone's technicians of the section, the branch's managers, every admin
      select array_agg(distinct x) into recips from (
        select zt.staff_id x from public.zone_technicians zt join public.staff s on s.id = zt.staff_id and s.active
         where zt.zone_id = st.zone_id and zt.discipline = a.category
        union select id from public.staff where role::text = 'branch_manager' and active and branch_code = a.store_code
        union select id from public.staff where role = 'admin' and active
        union select h from public._perm_holders('faults.receive', a.store_code, a.category, a.type_code, a.id) h) q;
      perform public._notify(recips, 'fault_new', 'عطل ' || public._dept_name(a.category) || ' من فحص — ' || st.name || ' · ' || a.label,
        concat_ws(E'\n', 'الفرع: ' || st.name || ' (' || st.store_code || ')', 'الزون: ' || coalesce(z.code, '—'), 'المعدة: ' || a.label,
                  'المشكلة: ' || v_desc, 'الفحص: ' || r.audit_code, 'الفني: ' || me.full_name,
                  'الوقت: ' || to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI')), f);
    end if;

    if v_review then
      select array_agg(id) into recips from public.staff where role = 'admin' and active;
      perform public._notify_audit(recips, 'audit_review', 'فحص محتاج مراجعة — ' || st.name || ' · ' || a.label,
        concat_ws(E'\n', 'الفحص: ' || r.audit_code || ' (' || r.template_name_ar || ')', 'الفرع: ' || st.name || ' (' || st.store_code || ')',
                  'المعدة: ' || a.label, 'النتيجة: ' || case r.result when 'ok' then 'سليم' when 'remarks' then 'بها ملاحظات' else 'بها عطل' end,
                  'الفني: ' || me.full_name), r);
    end if;
  end if;
  return jsonb_build_object('id', r.id, 'code', r.audit_code, 'status', r.status, 'result', r.result, 'fault_id', r.fault_id,
                            'fault_code', f.fault_code, 'replayed', false);
end $function$;

-- ── 10. the largest unit number of a type cannot go below a registered unit ──
create or replace function public._atype_guard()
 returns trigger
 language plpgsql
 security definer
 set search_path = public
AS $function$
declare src text; p public.asset_types; depth int := 0; cur text;
begin
  if tg_op = 'DELETE' then
    if old.builtin then raise exception 'TYPE_BUILTIN'; end if;
    if exists (select 1 from public.asset_types where parent_code = old.code) then raise exception 'TYPE_HAS_CHILDREN'; end if;
    if exists (select 1 from public.assets where type_code = old.code) or exists (select 1 from public.maintenance_plans where type_code = old.code)
       or exists (select 1 from public.asset_faults where type_code = old.code) then raise exception 'TYPE_IN_USE'; end if;
    return old;
  end if;
  if tg_op = 'INSERT' then new.builtin := false; end if;
  if tg_op = 'UPDATE' then
    if new.code <> old.code then raise exception 'TYPE_CODE_FIXED'; end if;
    if old.builtin and (new.department <> old.department or new.kind <> old.kind or not new.builtin) then raise exception 'TYPE_BUILTIN'; end if;
    if new.department <> old.department and exists (select 1 from public.assets where type_code = old.code) then raise exception 'TYPE_IN_USE'; end if;
    if new.kind <> old.kind and (exists (select 1 from public.assets where type_code = old.code) or exists (select 1 from public.asset_types where parent_code = old.code))
      then raise exception 'TYPE_IN_USE'; end if;
    if new.max_number < old.max_number and exists (select 1 from public.assets where type_code = old.code and number > new.max_number) then
      raise exception 'TYPE_MAX_BELOW_UNITS';
    end if;
    if not old.builtin then new.builtin := false; end if;
  end if;
  select source into src from public.departments where code = new.department;
  if src is null then raise exception 'DEPARTMENT_NOT_FOUND'; end if;
  if src = 'fire' then raise exception 'DEPARTMENT_NOT_FOR_UNITS'; end if;   -- fire safety keeps its own module
  -- the parent is a category of the same department, and the tree has no loop
  if new.parent_code is not null then
    select * into p from public.asset_types where code = new.parent_code;
    if p.code is null or p.kind <> 'group' or p.department <> new.department then raise exception 'INVALID_PARENT'; end if;
    cur := new.parent_code;
    while cur is not null loop
      if cur = new.code then raise exception 'INVALID_PARENT'; end if;
      depth := depth + 1; if depth > 8 then raise exception 'INVALID_PARENT'; end if;
      select parent_code into cur from public.asset_types where code = cur;
    end loop;
  end if;
  if src = 'none' and new.kind = 'type' then
    perform set_config('app.dept_source_flip', 'on', true);
    update public.departments set source = 'assets' where code = new.department;
    perform set_config('app.dept_source_flip', 'off', true);
  end if;
  new.updated_at := now();
  return new;
end $function$;

-- ── 11. a fire equipment type always has both names ──
-- an empty name saved by an earlier app takes the other name, or the code: a restored backup must pass the same check
update public.equipment_types set name_ar = coalesce(nullif(trim(name_ar), ''), nullif(trim(name_en), ''), code),
       name_en = coalesce(nullif(trim(name_en), ''), nullif(trim(name_ar), ''), code)
 where coalesce(trim(name_ar), '') = '' or coalesce(trim(name_en), '') = '';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'equipment_types_names_check' and conrelid = 'public.equipment_types'::regclass) then
    alter table public.equipment_types add constraint equipment_types_names_check check (length(trim(name_ar)) > 0 and length(trim(name_en)) > 0) not valid;
  end if;
end $$;

-- ── 12. an interval changed twice before the service: each unit stays in the cycle it is really in ──
alter table public.maintenance_plans add column if not exists interval_history jsonb;
comment on column public.maintenance_plans.interval_history is 'Earlier intervals that units may still be in ("from the next cycle"), oldest first: [{v, u, until}]. Null or empty: only prev_interval_* counts.';

create or replace function public._plan_history(p public.maintenance_plans) returns jsonb
language sql immutable set search_path = public as $$
  select coalesce(nullif(p.interval_history, '[]'::jsonb), case when p.prev_interval_value is not null and p.changed_at is not null
    then jsonb_build_array(jsonb_build_object('v', p.prev_interval_value, 'u', p.prev_interval_unit, 'until', p.changed_at)) else '[]'::jsonb end)
$$;
revoke execute on function public._plan_history(public.maintenance_plans) from public, anon, authenticated;

create or replace function public._plan_stamp()
 returns trigger
 language plpgsql
 security definer
 set search_path = public
AS $function$
begin
  if tg_op = 'UPDATE' and new.interval_days is distinct from old.interval_days and new.interval_value is not distinct from old.interval_value then
    new.interval_value := new.interval_days; new.interval_unit := 'day';           -- an old screen wrote days only
  end if;
  new.interval_value := coalesce(new.interval_value, new.interval_days);
  new.interval_days := public._interval_days(new.interval_value, new.interval_unit);
  if tg_op = 'UPDATE' and (new.interval_value, new.interval_unit) is distinct from (old.interval_value, old.interval_unit) then
    new.prev_interval_value := old.interval_value; new.prev_interval_unit := old.interval_unit; new.changed_at := now();
    -- "from the next cycle": every interval a unit may still be in, oldest first, each with the moment it stopped being the plan's
    new.interval_history := coalesce(old.interval_history, case when old.change_effect = 'next_cycle' then public._plan_history(old) end, '[]'::jsonb)
      || jsonb_build_object('v', old.interval_value, 'u', old.interval_unit, 'until', new.changed_at);
    -- a new interval needs a new approval, unless this same save approves it (save_maintenance_plan sets approved_at)
    if new.approved_at is not distinct from old.approved_at then new.approved := false; end if;
  end if;
  if tg_op = 'UPDATE' and new.change_effect = 'immediate' then new.interval_history := '[]'::jsonb; end if;   -- every unit is in the new interval now
  if new.approved and (tg_op = 'INSERT' or not old.approved or new.approved_at is distinct from old.approved_at) then
    new.approved_by := public.current_staff_id(); new.approved_at := coalesce(new.approved_at, now());
  end if;
  if not new.approved then new.approved_by := null; new.approved_at := null; end if;
  if new.due_basis = 'schedule' and new.anchor_date is null then new.anchor_date := public.cairo_today(); end if;
  new.updated_by := public.current_staff_id(); new.updated_at := now();
  return new;
end $function$;

create or replace function public.maintenance_due(p_category text DEFAULT NULL::text)
 returns TABLE(asset_id uuid, store_code text, store_name text, zone_id uuid, category text, type_code text, label text, last_service timestamp with time zone, interval_days integer, due_date date, days_overdue integer, status text, interval_value integer, interval_unit text, plan_source text, due_basis text)
 language sql
 stable security definer
 set search_path = public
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
           public._plan_history(mp) as history,
           coalesce(o.interval_value, mp.interval_value) iv, coalesce(o.interval_unit, mp.interval_unit) iu
      from public.assets a join public.stores s on s.store_code = a.store_code and s.active
      left join public.maintenance_plans mp on mp.type_code = a.type_code and mp.active
      left join public.asset_plan_overrides o on o.asset_id = a.id and o.active
     where a.active and (p_category is null or a.category = p_category) and public._unit_check(a.category) <> 'none'
       and public._gate(public._legacy_can_access_assets(a.store_code, a.category), 'maintenance.view', a.store_code, a.category, a.type_code, a.id)),
  e as (   -- interval in force: "from the next cycle" keeps the one the plan had at the unit's last service, until the next service
    select u.*, coalesce(h.v, iv) ev, coalesce(h.n, iu) eu,
           (last_service at time zone 'Africa/Cairo')::date last_day
      from u left join lateral (
        select (x->>'v')::int v, x->>'u' n from jsonb_array_elements(u.history) with ordinality j(x, o)
         where not u.has_override and u.change_effect = 'next_cycle' and (u.last_service is null or u.last_service < (x->>'until')::timestamptz)
         order by o limit 1) h on true),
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

-- ── 13. the plans screen for someone who is not an admin: the types in their scope, and the change history of one of them ──
create or replace function public.my_plan_types() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(code order by code), '{}') from public.asset_types where kind = 'type' and public.has_perm('maintenance.plans', null, null, code)
$$;
create or replace function public.maintenance_plan_history(p_type text) returns table(id bigint, at timestamptz, action text, actor_name text, detail jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm('maintenance.plans', null, null, p_type) then raise exception 'NOT_AUTHORIZED'; end if;
  return query select l.id, l.at, l.action, (select s.full_name from public.staff s where s.id = l.actor_staff), l.detail - 'updated_by' - 'approved_by' - 'interval_history'
    from public.audit_logs l where l.entity = 'maintenance_plans' and l.entity_id = p_type order by l.at desc, l.id desc limit 30;
end $$;
revoke execute on function public.my_plan_types(), public.maintenance_plan_history(text) from public, anon;
grant execute on function public.my_plan_types(), public.maintenance_plan_history(text) to authenticated;

-- ── 14. one meaning of «done» for fire technicians, and a quantity of 0 is «not there», not «healthy» ──
create or replace function public.dashboard_summary(p_zone uuid DEFAULT NULL::uuid)
 returns jsonb
 language plpgsql
 stable
 set search_path = public
AS $function$
declare res jsonb; wk date := public.week_start_of(public.cairo_today());
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  with st as (select * from public.v_store_status where active and (p_zone is null or zone_id = p_zone)),
  iss as (select i.* from public.issues i join public.stores s using (store_code) where s.active and (p_zone is null or s.zone_id = p_zone))
  select jsonb_build_object(
    'week_start', wk,
    'week_end', wk + 6,
    'today', public.cairo_today(),
    'stores', (select count(*) from st),
    'by_status', (select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) n from st group by status) x),
    'no_base', (select count(*) from st where not has_base),
    'flagged', (select count(*) from st where flagged),
    'open_issues', (select count(*) from iss where status not in ('resolved','closed')),
    'issues_by_priority', (select coalesce(jsonb_object_agg(priority, n), '{}') from (select priority, count(*) n from iss where status not in ('resolved','closed') group by priority) x),
    'issues_by_equipment', (select coalesce(jsonb_object_agg(equipment, n), '{}') from (select equipment, count(*) n from iss where status not in ('resolved','closed') group by equipment) x),
    'issues_by_status', (select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) n from iss group by status) x),
    'zones', (select coalesce(jsonb_agg(z order by z->>'sort', z->>'code'), '[]') from (
        select jsonb_build_object('id', zn.id, 'code', zn.code, 'name_ar', zn.name_ar, 'name_en', zn.name_en, 'sort', lpad(zn.sort::text,4,'0'),
          'stores', count(st.store_code), 'done', count(st.store_code) filter (where st.status in ('ok','issues')),
          'overdue', count(st.store_code) filter (where st.status in ('overdue','never'))) z
        from public.zones zn left join st on st.zone_id = zn.id where zn.active and (p_zone is null or zn.id = p_zone) group by zn.id) q),
    'techs', (select coalesce(jsonb_agg(t order by t->>'name'), '[]') from (
        select jsonb_build_object('id', sf.id, 'name', sf.full_name, 'stores', count(st.store_code),
          'done', count(st.store_code) filter (where st.status in ('ok','issues')),
          'overdue', count(st.store_code) filter (where st.status in ('overdue','never'))) t
        from public.staff sf join st on st.assigned_tech_id = sf.id
             -- the branches covered through the zone too, when Settings say so (the same people as _fire_store_techs)
             or (public.setting('tech_store_scope') #>> '{}' = 'zone' and sf.active and sf.role::text = 'technician'
                 and exists (select 1 from public.fire_staff_zones fz where fz.staff_id = sf.id and fz.zone_id = st.zone_id and fz.active)) group by sf.id) q),
    'trend', (select coalesce(jsonb_agg(jsonb_build_object('week_start', w, 'inspections', coalesce(n,0), 'with_issues', coalesce(b,0)) order by w), '[]') from (
        select gs::date w, x.n, x.b from generate_series(wk - 77, wk, interval '7 day') gs
        left join (select public.week_start_of(i.inspection_date) ws, count(*) n, count(*) filter (where i.overall_status='warn') b
                   from public.inspections i join public.stores s using (store_code)
                   where p_zone is null or s.zone_id = p_zone group by 1) x on x.ws = gs::date) q)
  ) into res;
  return res;
end $function$;

create or replace function public._week_rows(p_week date)
 returns TABLE(staff_id uuid, staff_name text, discipline text, done integer, by_me integer, total integer, zones text[])
 language sql
 stable security definer
 set search_path = public
AS $function$
  with w as (select p_week ws, p_week + 6 we,
                    (p_week::timestamp at time zone 'Africa/Cairo') t0, ((p_week + 7)::timestamp at time zone 'Africa/Cairo') t1),
  covers as materialized (select st.store_code, unnest(public._fire_store_techs(st.store_code)) as tech from public.stores st where st.active),
  -- fire safety: the stores the technician covers (assigned, or the whole zone when Settings say so); done = inspected by anyone,
  -- by_me = by the technician — the same meaning as the units below and as the dashboard's "by technician"
  fire as (select c.tech, count(*) as total,
                  count(*) filter (where exists (select 1 from public.inspections i, w where i.store_code = c.store_code and i.inspection_date between w.ws and w.we)) as done,
                  count(*) filter (where exists (select 1 from public.inspections i, w where i.store_code = c.store_code and i.tech_id = c.tech
                                                    and i.inspection_date between w.ws and w.we)) as by_me
             from covers c group by c.tech)
  select s.id, s.full_name, 'fire', coalesce(f.done, 0)::int, coalesce(f.by_me, 0)::int, coalesce(f.total, 0)::int,
         coalesce((select array_agg(z.code) from public.zones z where z.id = s.zone_id), '{}')
    from public.staff s left join fire f on f.tech = s.id where s.active and s.role::text = 'technician'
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

  -- issues: same rules as the pilot, generated server-side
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
    insert into public.issues(issue_code, inspection_id, store_code, equipment, description, priority, created_by)
    values (r.inspection_code || '-' || lpad(seq::text, 2, '0'), r.id, r.store_code, it->>'eq', it->>'txt',
            (it->>'prio')::public.issue_priority, me.id);
    v_issues := v_issues || jsonb_build_object('equipment', it->>'eq', 'priority', it->>'prio');
  end loop;

  for it in select x from jsonb_array_elements(v_items) x where x->>'status' = 'issue' loop
    seq := seq + 1;
    insert into public.issues(issue_code, inspection_id, store_code, equipment, description, priority, created_by)
    values (r.inspection_code || '-' || lpad(seq::text, 2, '0'), r.id, r.store_code, it->>'code',
            case when it->>'kind' = 'count'
                 then concat_ws(' · ', nullif((it->>'dmg')::int, 0) || ' تالفة', nullif((it->>'miss')::int, 0) || ' مفقودة', 'من إجمالي ' || (it->>'qty'), it->>'rmk')
                 else concat_ws(' · ', 'يوجد مشكلة', it->>'rmk') end,
            case when it->>'kind' = 'count' and (it->>'miss')::int > 0 and it->>'prio' in ('medium','low') then 'high' else it->>'prio' end::public.issue_priority, me.id);
    v_issues := v_issues || jsonb_build_object('equipment', it->>'code', 'priority', it->>'prio');
  end loop;

  return jsonb_build_object('id', r.id, 'code', r.inspection_code, 'overall', r.overall_status, 'issues', v_issues, 'replayed', false);
end $function$;

-- ── 15. who changed the quantities of a branch ──
create or replace function public._quantity_editor() returns trigger
language plpgsql security definer set search_path = public as $$
begin new.updated_by := public.current_staff_id(); return new; end $$;
revoke execute on function public._quantity_editor() from public, anon, authenticated;
drop trigger if exists trg_quantity_editor on public.store_equipment;
create trigger trg_quantity_editor before insert or update on public.store_equipment for each row execute function public._quantity_editor();

-- ── 16. unit history says which repair photos were taken before the repair («photos» still holds all of them for older apps) ──
create or replace function public.asset_timeline(p jsonb)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = public
AS $function$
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
                                                               where ph.record_kind = 'maintenance' and ph.record_id = m.id) else '[]'::jsonb end,
                           'before', case when v_photos then (select coalesce(jsonb_agg(ph.path order by ph.created_at), '[]') from public.asset_photos ph
                                                               where ph.record_kind = 'maintenance' and ph.record_id = m.id and ph.slot = 'before') else '[]'::jsonb end)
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
                                                 where ph.record_kind = 'maintenance' and ph.record_id = m.id) else '[]'::jsonb end,
             'before', case when v_photos then (select coalesce(jsonb_agg(ph.path order by ph.created_at), '[]') from public.asset_photos ph
                                                 where ph.record_kind = 'maintenance' and ph.record_id = m.id and ph.slot = 'before') else '[]'::jsonb end)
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
end $function$;

-- ── 17. one name for the app: the sign-in screen's default is the name the app and the phone show. A name the admin chose is kept ──
-- only the two names inside setting_defaults() change, whatever else its current version holds

do $$ begin
  execute replace(replace(pg_get_functiondef('public.setting_defaults()'::regprocedure), '''إدارة الصيانة والسلامة''', '''منصة إدارة المرافق والصيانة'''), '''Maintenance & Safety''', '''Talabat Mart Facilities''');
end $$;
update public.app_settings set value = '"منصة إدارة المرافق والصيانة"'::jsonb where key = 'app_name_ar' and value = '"إدارة الصيانة والسلامة"'::jsonb;
update public.app_settings set value = '"Talabat Mart Facilities"'::jsonb where key = 'app_name_en' and value = '"Maintenance & Safety"'::jsonb;
