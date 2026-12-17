-- ═══════════════════════════════════════════════════════════════════
-- Migration 28 — technician performance for maintenance managers, limited to their scope
-- Owner decision (17 Dec): a maintenance manager may see the performance report, but only for the technicians
-- and the operational areas inside their own permissions. Enforced here, in the database:
--   • technicians listed: admin → all; manager → only my_team() (technicians with a zone in the manager's scope)
--   • every figure (resolved, started, notes, repairs, service, open now, zones, weeks) counts only faults,
--     repairs, audits and maintenance on units the manager may access (can_access_assets — deny rows win)
--   • everyone else: NOT_AUTHORIZED (unchanged)
-- Also adds a fourth scope kind, 'tech' (specific technicians), next to section / zone / branch:
--   • no 'tech' allow rows → the team is every technician working inside the manager's areas (as before)
--   • any 'tech' allow rows → the team is only those technicians (still only inside the manager's areas)
--   • a 'tech' deny row removes that technician from the team; deny always wins
--   The team limits who appears in the performance report; which units, faults and audits a manager may see
--   is still decided by section / zone / branch (can_access_assets).
-- Changes: one check constraint widened (no existing row affected), three functions replaced. No data row is
-- changed. Safe to run again.
-- ═══════════════════════════════════════════════════════════════════
-- ── scope kind 'tech' ────────────────────────────────────────────────
alter table public.manager_scopes drop constraint if exists manager_scopes_kind_check;
alter table public.manager_scopes add constraint manager_scopes_kind_check check (kind in ('discipline', 'zone', 'store', 'tech'));

create or replace function public._ms_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.staff where id = new.staff_id and role::text = 'maintenance_manager') then raise exception 'ROLE_MISMATCH'; end if;
  if new.kind = 'discipline' and new.value not in ('refrigeration', 'ac') then raise exception 'INVALID_SETTING: discipline'; end if;
  if new.kind = 'zone' and new.value <> '*' and not exists (select 1 from public.zones where id::text = new.value) then raise exception 'INVALID_SETTING: zone'; end if;
  if new.kind = 'store' and not exists (select 1 from public.stores where store_code = new.value) then raise exception 'STORE_NOT_FOUND'; end if;
  if new.kind = 'tech' and not exists (select 1 from public.staff where id::text = new.value and role::text in ('refrigeration_tech', 'ac_tech')) then
    raise exception 'INVALID_SETTING: tech';
  end if;
  new.created_by := coalesce(new.created_by, public.current_staff_id());
  return new;
end $$;

-- is this technician in this manager's team list? (areas are checked separately) — deny wins
create or replace function public._mm_tech_ok(p_mgr uuid, p_tech uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.manager_scopes where staff_id = p_mgr and kind = 'tech' and effect = 'deny' and value = p_tech::text)
     and (not exists (select 1 from public.manager_scopes where staff_id = p_mgr and kind = 'tech' and effect = 'allow')
          or exists (select 1 from public.manager_scopes where staff_id = p_mgr and kind = 'tech' and effect = 'allow' and value = p_tech::text))
$$;

-- the technicians a manager follows: refrigeration / AC technicians with a zone in the manager's scope and section,
-- narrowed by 'tech' rows
create or replace function public.my_team() returns table (staff_id uuid, full_name text, role text, active boolean, zones text[])
language sql stable security definer set search_path = public as $$
  select s.id, s.full_name, s.role::text, s.active, array_agg(distinct z.code order by z.code)
    from public.staff s join public.zone_technicians zt on zt.staff_id = s.id join public.zones z on z.id = zt.zone_id
   where s.role::text in ('refrigeration_tech', 'ac_tech')
     and (public.is_admin() or (public.is_manager() and public._mm_tech_ok(public.current_staff_id(), s.id) and exists (
          select 1 from public.stores st where st.zone_id = zt.zone_id and public.can_access_assets(st.store_code, zt.discipline))))
   group by s.id, s.full_name, s.role, s.active
$$;

create or replace function public.tech_performance(p_from date, p_to date, p_category text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t0 timestamptz; t1 timestamptz; w_last date; w_first date; res jsonb;
begin
  -- admins: everyone; maintenance managers: only technicians and work inside their own scope
  if not (public.is_admin() or public.is_manager()) then raise exception 'NOT_AUTHORIZED'; end if;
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
end $$;

revoke execute on function public.tech_performance(date, date, text) from public, anon;
grant execute on function public.tech_performance(date, date, text) to authenticated;
grant execute on function public.my_team() to authenticated;
revoke execute on function public._mm_tech_ok(uuid, uuid), public._ms_guard() from public, anon, authenticated;
