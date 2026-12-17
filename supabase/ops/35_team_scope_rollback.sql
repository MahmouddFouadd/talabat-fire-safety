-- ROLLBACK of migration 35 (team scope) — run ONLY if the owner decides to go back to migration 34 behaviour.
-- Not a migration: run by hand in the SQL editor, after approval. Generated from the migration-34 definitions.
-- Restores the 5 scope / performance functions exactly as before and the previous scope kinds. Keeps every row:
-- teams, members and their history stay (unused). It stops (and changes nothing) while any role or user scope
-- still names a team — remove those scopes first (a team ALLOW left behind would otherwise stop narrowing).
-- Re-applying migration 35 afterwards is safe (it is idempotent).
begin;
do $$
begin
  if exists (select 1 from public.role_scopes where kind = 'team') or exists (select 1 from public.staff_scopes where kind = 'team') then
    raise exception 'ROLLBACK_BLOCKED: role or user scopes still name a team';
  end if;
end $$;
alter table public.role_scopes drop constraint if exists role_scopes_kind_check;
alter table public.role_scopes add constraint role_scopes_kind_check check (kind in ('dept', 'type', 'zone', 'store', 'asset', 'mode'));
alter table public.staff_scopes drop constraint if exists staff_scopes_kind_check;
alter table public.staff_scopes add constraint staff_scopes_kind_check check (kind in ('dept', 'type', 'zone', 'store', 'asset', 'mode'));
revoke execute on function public.save_team(jsonb), public.add_team_member(jsonb), public.remove_team_member(jsonb) from authenticated;

CREATE OR REPLACE FUNCTION public._scope_value_ok(p_kind text, p_value text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case p_kind
    when 'dept' then p_value = '*' or exists (select 1 from public.departments where code = p_value)
    when 'type' then exists (select 1 from public.asset_types where code = p_value)
    when 'zone' then p_value = '*' or exists (select 1 from public.zones where id::text = p_value)
    when 'store' then exists (select 1 from public.stores where store_code = p_value)
    when 'asset' then p_value ~ '^[0-9a-f-]{36}$' and exists (select 1 from public.assets where id::text = p_value)
    when 'mode' then p_value in ('assigned_only', 'own_only')
    else false end
$function$;

CREATE OR REPLACE FUNCTION public._scope_ok(p_src text, p_owner uuid, p_perm text, p_strict boolean, p_store text, p_dept text, p_type text, p_asset uuid, p_task boolean, p_assignee uuid, p_rec_owner uuid, p_me uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with s as (
    select kind, value, effect from public.role_scopes where p_src = 'role' and role_id = p_owner
    union all
    select kind, value, effect from public.staff_scopes
     where p_src in ('grant', 'limit') and staff_id = p_owner and permission is not distinct from (case when p_src = 'grant' then p_perm end)),
  a as (select kind, value from s where effect = 'allow'),
  z as (select (select zone_id::text from public.stores where store_code = p_store) as zone)
  select not exists (select 1 from s where s.effect = 'deny' and public._scope_deny_hit(s.kind, s.value, p_store, p_dept, p_type, p_asset))
     and (p_dept is null or case when exists (select 1 from a where kind = 'dept')
            then exists (select 1 from a where kind = 'dept' and value in ('*', p_dept)) else not p_strict end)
     and (p_store is null or case when exists (select 1 from a where kind in ('zone', 'store'))
            then exists (select 1 from a, z where (a.kind = 'zone' and a.value in ('*', z.zone)) or (a.kind = 'store' and a.value = p_store))
            else not p_strict end)
     and (p_type is null or not exists (select 1 from a where kind = 'type')
          or exists (select 1 from a where kind = 'type' and public._type_under(p_type, value)))
     and (p_asset is null or not exists (select 1 from a where kind = 'asset') or exists (select 1 from a where kind = 'asset' and value = p_asset::text))
     and (not coalesce(p_task, false) or not exists (select 1 from a where kind = 'mode')
          or (p_assignee = p_me and exists (select 1 from a where kind = 'mode' and value = 'assigned_only'))
          or (p_rec_owner = p_me and exists (select 1 from a where kind = 'mode' and value = 'own_only')))
$function$;

CREATE OR REPLACE FUNCTION public._denied(p_staff uuid, p_perm text, p_store text, p_dept text, p_type text, p_asset uuid, p_task boolean, p_assignee uuid, p_rec_owner uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from public.staff_permissions where staff_id = p_staff and permission = p_perm and effect = 'deny')
      or exists (select 1 from public.staff_roles sr join public.access_roles r on r.id = sr.role_id and r.active and r.system_role is null
                   join public.role_permissions rp on rp.role_id = r.id and rp.permission = p_perm and rp.effect = 'deny'
                  where sr.staff_id = p_staff)
      -- a scope DENY in any active role of the user: evaluated on its own, so it also restricts built-in access and
      -- ALLOWs from other roles / the user (DENY wins on every path)
      or (coalesce((select scoped from public.permissions where code = p_perm), true)
          and exists (select 1 from public.staff_roles sr join public.access_roles r on r.id = sr.role_id and r.active and r.system_role is null
                        join public.role_scopes rs on rs.role_id = r.id and rs.effect = 'deny'
                       where sr.staff_id = p_staff and public._scope_deny_hit(rs.kind, rs.value, p_store, p_dept, p_type, p_asset)))
      or (coalesce((select scoped from public.permissions where code = p_perm), true)
          and exists (select 1 from public.staff_scopes where staff_id = p_staff and permission is null)
          and not public._scope_ok('limit', p_staff, null, false, p_store, p_dept, p_type, p_asset, p_task, p_assignee, p_rec_owner, p_staff))
$function$;

CREATE OR REPLACE FUNCTION public.my_team()
 RETURNS TABLE(staff_id uuid, full_name text, role text, active boolean, zones text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select s.id, s.full_name, s.role::text, s.active, array_agg(distinct z.code order by z.code)
    from public.staff s join public.zone_technicians zt on zt.staff_id = s.id join public.zones z on z.id = zt.zone_id
   where s.role::text in ('refrigeration_tech', 'ac_tech')
     and (public.is_admin() or (public.is_manager() and public._mm_tech_ok(public.current_staff_id(), s.id) and exists (
          select 1 from public.stores st where st.zone_id = zt.zone_id and public.can_access_assets(st.store_code, zt.discipline)))
       or (not public.is_admin() and exists (select 1 from public.stores st where st.zone_id = zt.zone_id and public.has_perm('team.view', st.store_code, zt.discipline))))
   group by s.id, s.full_name, s.role, s.active
$function$;

CREATE OR REPLACE FUNCTION public.tech_performance(p_from date, p_to date, p_category text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t0 timestamptz; t1 timestamptz; w_last date; w_first date; res jsonb;
begin
  -- admins: everyone; maintenance managers: only technicians and work inside their own scope
  if not public._gate(public.is_manager(), 'reports.performance') then raise exception 'NOT_AUTHORIZED'; end if;
  if p_category is not null and p_category not in ('refrigeration', 'ac') then raise exception 'INVALID_CATEGORY'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'INVALID_RANGE'; end if;
  t0 := (p_from::timestamp at time zone 'Africa/Cairo'); t1 := ((p_to + 1)::timestamp at time zone 'Africa/Cairo');
  w_last := public.week_start_of(p_to); w_first := w_last - 49;

  with techs as (
    select s.id, s.full_name, s.active, s.role::text as role, case when s.role::text = 'ac_tech' then 'ac' else 'refrigeration' end as cat
      from public.staff s
     where s.role::text in ('refrigeration_tech', 'ac_tech')
       and (public.is_admin() or s.id in (select t.staff_id from public.my_team() t))
       and (p_category is null or (case when s.role::text = 'ac_tech' then 'ac' else 'refrigeration' end) = p_category)),
  fc as (select f.id, f.reported_at, f.status, f.zone_id, a.category as cat from public.asset_faults f join public.assets a on a.id = f.asset_id
          where public.is_admin() or public.can_access_assets(f.store_code, a.category)),
  ev as (select e.fault_id, e.kind, e.to_status, e.actor_id, e.at, fc.reported_at from public.asset_fault_events e join fc on fc.id = e.fault_id),
  -- first resolution of each fault per technician in the period: the technician asked to close (approval flow)
  -- or closed it directly
  res_ev as (
    select actor_id, fault_id, min(at) as at, min(reported_at) as reported_at from ev
     where kind = 'status' and to_status in ('resolved', 'pending_close') and at >= t0 and at < t1 group by actor_id, fault_id),
  svc as (
    select performed_by as staff_id, performed_at as at, 'refrigeration' as cat from public.asset_audits x
     where public.is_admin() or public.can_access_assets(x.store_code, 'refrigeration')
    union all
    select performed_by, performed_at, 'ac' from public.asset_maintenance m join public.assets a on a.id = m.asset_id
     where m.kind = 'periodic' and (public.is_admin() or public.can_access_assets(m.store_code, 'ac'))),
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
                     'resolved', (select count(distinct e.fault_id) from ev e where e.actor_id = t.id and e.kind = 'status' and e.to_status in ('resolved', 'pending_close')
                                    and e.at >= (w.ws::timestamp at time zone 'Africa/Cairo') and e.at < ((w.ws + 7)::timestamp at time zone 'Africa/Cairo')),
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

commit;
