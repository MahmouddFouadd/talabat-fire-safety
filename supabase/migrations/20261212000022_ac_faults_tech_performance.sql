-- ═══════════════════════════════════════════════════════════════════
-- 1) AC faults: a branch manager reports a fault on an AC unit exactly like a refrigeration unit.
--    • fault code: RF-YYMMDD-XXXXX for refrigeration (unchanged), AC-YYMMDD-XXXXX for AC
--    • notified: the zone's technicians of the unit's discipline (+ admins)
--    • worked on (status, notes, repairs): technicians of the unit's discipline in the zone, admins
--    • read access follows the unit's discipline: a refrigeration technician no longer sees an AC
--      fault of the same branch and vice versa
-- 2) tech_performance(p_from, p_to, p_category): admin report per refrigeration / AC technician,
--    counted from the permanent records (fault events, repairs, audits, periodic maintenance).
-- Additive: existing faults, events and records are not changed. Safe to run more than once.
-- Rollback: re-run migration 14's report_fault / _can_work_fault / add_repair and its af_read / afe_read
-- policies, and drop function public.tech_performance(date, date, text).
-- ═══════════════════════════════════════════════════════════════════

-- the discipline of a fault = the category of its unit (units never change category)
create or replace function public.fault_category(p_asset uuid) returns text
language sql stable security definer set search_path = public as $$
  select category from public.assets where id = p_asset
$$;

drop policy if exists af_read on public.asset_faults;
create policy af_read on public.asset_faults for select to authenticated
  using (public.can_access_assets(store_code, public.fault_category(asset_id)) or public.can_access_asset_id(asset_id));
drop policy if exists afe_read on public.asset_fault_events;
create policy afe_read on public.asset_fault_events for select to authenticated
  using (exists (select 1 from public.asset_faults f where f.id = fault_id
                  and (public.can_access_assets(f.store_code, public.fault_category(f.asset_id)) or public.can_access_asset_id(f.asset_id))));

-- ── report a fault (branch manager; admin may too): refrigeration or AC unit ──
create or replace function public.report_fault(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me public.staff; a public.assets; st public.stores; z public.zones; f public.asset_faults;
  v_client uuid; v_desc text := trim(coalesce(p->>'description', '')); n int; recips uuid[];
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or me.role::text not in ('branch_manager', 'admin') then raise exception 'NOT_AUTHORIZED'; end if;
  begin v_client := (p->>'client_id')::uuid; exception when others then raise exception 'CLIENT_ID_REQUIRED'; end;
  if v_client is null then raise exception 'CLIENT_ID_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fault-client:' || v_client::text, 0));
  select * into f from public.asset_faults where client_id = v_client;
  if f.id is not null then
    if f.reported_by is distinct from me.id then raise exception 'NOT_AUTHORIZED'; end if;
    return jsonb_build_object('id', f.id, 'code', f.fault_code, 'replayed', true);
  end if;

  begin select * into a from public.assets where id = (p->>'asset_id')::uuid; exception when others then raise exception 'ASSET_NOT_FOUND'; end;
  if a.id is null or not a.active or a.category not in ('refrigeration', 'ac') then raise exception 'ASSET_NOT_FOUND'; end if;
  if not public.can_access_assets(a.store_code, a.category) then raise exception 'NOT_AUTHORIZED'; end if;
  if length(v_desc) = 0 then raise exception 'DESCRIPTION_REQUIRED'; end if;
  if length(v_desc) > 2000 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  n := jsonb_array_length(coalesce(p->'photos', '[]'::jsonb));
  if n < 1 then raise exception 'PHOTO_REQUIRED'; end if;
  if n > 4 then raise exception 'TOO_MANY_PHOTOS'; end if;

  select * into st from public.stores where store_code = a.store_code;
  select * into z from public.zones where id = st.zone_id;
  insert into public.asset_faults(fault_code, client_id, asset_id, store_code, zone_id, asset_label, type_code, description, reported_by, reporter_name)
  values ((case when a.category = 'ac' then 'AC-' else 'RF-' end) || to_char(public.cairo_today(), 'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 5)),
          v_client, a.id, a.store_code, st.zone_id, a.label, a.type_code, v_desc, me.id, me.full_name)
  returning * into f;
  perform public._attach_photos(p->'photos', a, 'fault', f.id, 'main', me.id);
  insert into public.asset_fault_events(fault_id, kind, to_status, note, actor_id, actor_name, actor_role)
  values (f.id, 'reported', 'open', v_desc, me.id, me.full_name, me.role::text);

  -- the zone's technicians of this discipline + every active admin
  select array_agg(distinct x) into recips from (
    select zt.staff_id x from public.zone_technicians zt join public.staff s on s.id = zt.staff_id and s.active
     where zt.zone_id = st.zone_id and zt.discipline = a.category
    union select id from public.staff where role = 'admin' and active) q;
  perform public._notify(recips, 'fault_new', (case when a.category = 'ac' then 'عطل تكييف جديد — ' else 'عطل تبريد جديد — ' end) || st.name || ' · ' || a.label,
    concat_ws(E'\n', 'الفرع: ' || st.name || ' (' || st.store_code || ')', 'الزون: ' || coalesce(z.code, '—'), 'المعدة: ' || a.label,
              'المشكلة: ' || v_desc, 'المُبلّغ: ' || me.full_name, 'الوقت: ' || to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI')), f);
  return jsonb_build_object('id', f.id, 'code', f.fault_code, 'replayed', false, 'notified', coalesce(array_length(recips, 1), 0));
end $$;

-- ── who may work on a fault: technicians of its discipline in the zone, admins ──
create or replace function public._can_work_fault(f public.asset_faults) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.assets a
     where a.id = f.asset_id
       and ((a.category = 'refrigeration' and public.my_role() = 'refrigeration_tech')
         or (a.category = 'ac' and public.my_role() = 'ac_tech'))
       and (public.can_access_assets(f.store_code, a.category) or public.can_access_asset_id(f.asset_id)))
$$;

-- ── record a repair (corrective maintenance) with photos: refrigeration or AC ──
create or replace function public.add_repair(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.staff; a public.assets; f public.asset_faults; m public.asset_maintenance; v_client uuid; v_notes text := trim(coalesce(p->>'notes', ''));
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or me.role::text not in ('refrigeration_tech', 'ac_tech', 'admin') then raise exception 'NOT_AUTHORIZED'; end if;
  begin v_client := (p->>'client_id')::uuid; exception when others then raise exception 'CLIENT_ID_REQUIRED'; end;
  if v_client is null then raise exception 'CLIENT_ID_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('maint-client:' || v_client::text, 0));
  select * into m from public.asset_maintenance where client_id = v_client;
  if m.id is not null then return jsonb_build_object('id', m.id, 'replayed', true); end if;

  begin select * into f from public.asset_faults where id = nullif(p->>'fault_id', '')::uuid; exception when others then raise exception 'FAULT_NOT_FOUND'; end;
  begin select * into a from public.assets where id = coalesce(f.asset_id, (p->>'asset_id')::uuid); exception when others then raise exception 'ASSET_NOT_FOUND'; end;
  if a.id is null or a.category not in ('refrigeration', 'ac') then raise exception 'ASSET_NOT_FOUND'; end if;
  -- the technician's discipline must match the unit's
  if (me.role::text = 'refrigeration_tech' and a.category <> 'refrigeration') or (me.role::text = 'ac_tech' and a.category <> 'ac') then raise exception 'NOT_AUTHORIZED'; end if;
  if not public.can_access_assets(a.store_code, a.category) then raise exception 'NOT_AUTHORIZED'; end if;
  if length(v_notes) = 0 then raise exception 'NOTE_REQUIRED'; end if;
  if length(v_notes) > 2000 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  if jsonb_array_length(coalesce(p->'photos', '[]'::jsonb)) > 4 then raise exception 'TOO_MANY_PHOTOS'; end if;

  insert into public.asset_maintenance(client_id, asset_id, store_code, kind, fault_id, notes, performed_by, performer_name)
  values (v_client, a.id, a.store_code, 'corrective', f.id, v_notes, me.id, me.full_name) returning * into m;
  perform public._attach_photos(p->'photos', a, 'maintenance', m.id, 'main', me.id);
  if f.id is not null and f.status = 'open' then perform public.update_fault(f.id, 'in_progress', null); end if;
  return jsonb_build_object('id', m.id, 'replayed', false);
end $$;

-- ── technician performance (admin) ───────────────────────────────────
-- Period: p_from 00:00 → p_to 23:59, Africa/Cairo. Every figure is counted from permanent records:
--   resolved      faults this technician moved to "resolved" in the period (a fault reopened and resolved again counts once)
--   avg_hours     average time from report to that resolution (null when nothing was resolved — never 0)
--   started       faults moved to "in progress" by this technician
--   notes         notes added on faults
--   repairs       repair records (corrective maintenance) with photos
--   service       refrigeration: audits done; AC: periodic maintenance done
--   open_now      faults still open / in progress right now in the technician's zones (their discipline)
--   oldest_open_days  age of the oldest of those
--   weeks         the last 8 weeks (Saturday → Friday) ending with the week of p_to: resolved and service per week
-- Technicians shown: active ones, plus former ones who did something in the period.
create or replace function public.tech_performance(p_from date, p_to date, p_category text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t0 timestamptz; t1 timestamptz; w_last date; w_first date; res jsonb;
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_category is not null and p_category not in ('refrigeration', 'ac') then raise exception 'INVALID_CATEGORY'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'INVALID_RANGE'; end if;
  t0 := (p_from::timestamp at time zone 'Africa/Cairo'); t1 := ((p_to + 1)::timestamp at time zone 'Africa/Cairo');
  w_last := public.week_start_of(p_to); w_first := w_last - 49;

  with techs as (
    select s.id, s.full_name, s.active, s.role::text as role, case when s.role::text = 'ac_tech' then 'ac' else 'refrigeration' end as cat
      from public.staff s
     where s.role::text in ('refrigeration_tech', 'ac_tech')
       and (p_category is null or (case when s.role::text = 'ac_tech' then 'ac' else 'refrigeration' end) = p_category)),
  fc as (select f.id, f.reported_at, f.status, f.zone_id, a.category as cat from public.asset_faults f join public.assets a on a.id = f.asset_id),
  ev as (select e.fault_id, e.kind, e.to_status, e.actor_id, e.at, fc.reported_at from public.asset_fault_events e join fc on fc.id = e.fault_id),
  res_ev as (   -- first resolution of each fault by each technician in the period
    select actor_id, fault_id, min(at) as at, min(reported_at) as reported_at from ev
     where kind = 'status' and to_status = 'resolved' and at >= t0 and at < t1 group by actor_id, fault_id),
  svc as (
    select performed_by as staff_id, performed_at as at, 'refrigeration' as cat from public.asset_audits
    union all
    select performed_by, performed_at, 'ac' from public.asset_maintenance m join public.assets a on a.id = m.asset_id
     where m.kind = 'periodic'),
  zones_of as (
    select zt.staff_id, zt.discipline, array_agg(z.code order by z.sort, z.code) as codes, array_agg(z.id) as ids
      from public.zone_technicians zt join public.zones z on z.id = zt.zone_id group by zt.staff_id, zt.discipline),
  rows as (
    select t.id, t.full_name, t.active, t.role, t.cat,
           coalesce(zo.codes, '{}') as zones,
           (select count(*) from res_ev r where r.actor_id = t.id) as resolved,
           (select round(avg(extract(epoch from r.at - r.reported_at) / 3600)::numeric, 1) from res_ev r where r.actor_id = t.id) as avg_hours,
           (select count(distinct fault_id) from ev where actor_id = t.id and kind = 'status' and to_status = 'in_progress' and at >= t0 and at < t1) as started,
           (select count(*) from ev where actor_id = t.id and kind = 'note' and at >= t0 and at < t1) as notes,
           (select count(*) from public.asset_maintenance m where m.performed_by = t.id and m.kind = 'corrective' and m.performed_at >= t0 and m.performed_at < t1) as repairs,
           (select count(*) from svc where svc.staff_id = t.id and svc.cat = t.cat and svc.at >= t0 and svc.at < t1) as service,
           (select count(*) from fc where fc.status <> 'resolved' and fc.cat = t.cat and fc.zone_id = any(coalesce(zo.ids, '{}'))) as open_now,
           (select floor(extract(epoch from now() - min(fc.reported_at)) / 86400)::int from fc
             where fc.status <> 'resolved' and fc.cat = t.cat and fc.zone_id = any(coalesce(zo.ids, '{}'))) as oldest_open_days,
           (select jsonb_agg(jsonb_build_object('week_start', w.ws,
                     'resolved', (select count(distinct e.fault_id) from ev e where e.actor_id = t.id and e.kind = 'status' and e.to_status = 'resolved'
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

revoke execute on function public.fault_category(uuid) from public, anon;
grant execute on function public.fault_category(uuid) to authenticated;
revoke execute on function public.tech_performance(date, date, text) from public, anon;
grant execute on function public.tech_performance(date, date, text) to authenticated;
revoke execute on function public._can_work_fault(public.asset_faults) from public, anon, authenticated;
