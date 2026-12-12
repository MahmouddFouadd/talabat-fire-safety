-- ═══════════════════════════════════════════════════════════════════
-- Weekly achievement (Saturday 00:00 → Friday 23:59, Africa/Cairo) and permanent weekly archive.
--  • Counters "reset" every Saturday because they are computed per week; no record is ever reset.
--  • fire        : stores inspected this week / active stores assigned to the fire-safety technician
--  • refrigeration: refrigeration units audited this week / active units in the technician's zones
--                   (a unit counts for every technician of the zone; done = audited by anyone that week,
--                    by_me = audited by this technician)
--  • ac          : AC units with periodic maintenance this week / active AC units in the technician's zones
--  • weekly_snapshots keeps each finished week as it was (targets change when assignments change).
--    Captured by capture_weekly_snapshots(): called by the admin archive page for any finished week
--    not yet captured, and by pg_cron every Saturday 00:05 Cairo when pg_cron is installed.
-- Safe to run more than once.
-- ═══════════════════════════════════════════════════════════════════

create table if not exists public.weekly_snapshots (
  week_start  date not null check (extract(dow from week_start) = 6),
  staff_id    uuid not null references public.staff(id),
  discipline  text not null check (discipline in ('fire', 'refrigeration', 'ac')),
  staff_name  text not null,
  done        int not null check (done >= 0),
  by_me       int not null check (by_me >= 0),
  total       int not null check (total >= 0),
  zones       text[] not null default '{}',
  captured_at timestamptz not null default now(),
  late        boolean not null default false,   -- captured more than a day after the week ended: targets are those of the capture day
  primary key (week_start, staff_id, discipline)
);
alter table public.weekly_snapshots enable row level security;
drop policy if exists ws_read on public.weekly_snapshots;
create policy ws_read on public.weekly_snapshots for select to authenticated using (public.is_admin() or staff_id = public.current_staff_id());
grant select on public.weekly_snapshots to authenticated;
revoke insert, update, delete on public.weekly_snapshots from authenticated;
grant all on public.weekly_snapshots to service_role;

-- live numbers for one week (any week; targets use today's assignments)
create or replace function public._week_rows(p_week date) returns table (
  staff_id uuid, staff_name text, discipline text, done int, by_me int, total int, zones text[])
language sql stable security definer set search_path = public as $$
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
  -- refrigeration / AC: units in the zones the technician is assigned to
  select s.id, s.full_name, zt.discipline,
         (select count(distinct a.id) from public.assets a join public.stores st on st.store_code = a.store_code and st.active, w
           where st.zone_id = any(array_agg(zt.zone_id)) and a.active and a.category = zt.discipline
             and case when zt.discipline = 'ac'
                      then exists (select 1 from public.asset_maintenance m where m.asset_id = a.id and m.kind = 'periodic' and m.performed_at >= w.t0 and m.performed_at < w.t1)
                      else exists (select 1 from public.asset_audits x where x.asset_id = a.id and x.week_start = w.ws) end)::int,
         (select count(distinct a.id) from public.assets a join public.stores st on st.store_code = a.store_code and st.active, w
           where st.zone_id = any(array_agg(zt.zone_id)) and a.active and a.category = zt.discipline
             and case when zt.discipline = 'ac'
                      then exists (select 1 from public.asset_maintenance m where m.asset_id = a.id and m.kind = 'periodic' and m.performed_by = s.id and m.performed_at >= w.t0 and m.performed_at < w.t1)
                      else exists (select 1 from public.asset_audits x where x.asset_id = a.id and x.performed_by = s.id and x.week_start = w.ws) end)::int,
         (select count(*) from public.assets a join public.stores st on st.store_code = a.store_code and st.active
           where st.zone_id = any(array_agg(zt.zone_id)) and a.active and a.category = zt.discipline)::int,
         array_agg(distinct z.code order by z.code)
    from public.zone_technicians zt join public.staff s on s.id = zt.staff_id and s.active join public.zones z on z.id = zt.zone_id
   group by s.id, s.full_name, zt.discipline
$$;

-- capture finished weeks that are not archived yet (never overwrites an existing snapshot)
alter table public.weekly_snapshots add column if not exists late boolean not null default false;
create or replace function public.capture_weekly_snapshots(p_week date default null) returns int
language plpgsql security definer set search_path = public as $$
declare v_cur date := public.week_start_of(public.cairo_today()); v_week date; n int := 0; k int;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  -- the requested week, or the last 4 finished weeks (catches up when no scheduler ran)
  for v_week in
    select p_week where p_week is not null
    union select generate_series(v_cur - 28, v_cur - 7, interval '7 days')::date where p_week is null
  loop
    if v_week >= v_cur or extract(dow from v_week) <> 6 then continue; end if;
    insert into public.weekly_snapshots(week_start, staff_id, discipline, staff_name, done, by_me, total, zones, late)
    select v_week, r.staff_id, r.discipline, r.staff_name, r.done, r.by_me, r.total, r.zones,
           now() > ((v_week + 8)::timestamp at time zone 'Africa/Cairo')
      from public._week_rows(v_week) r
    on conflict do nothing;
    get diagnostics k = row_count; n := n + k;
  end loop;
  return n;
end $$;

-- the page: current week live, finished weeks from the archive (live as a fallback, flagged)
create or replace function public.weekly_achievement(p_week date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_cur date := public.week_start_of(public.cairo_today()); v_week date := coalesce(p_week, v_cur); me uuid := public.current_staff_id();
        rows jsonb; archived boolean := false;
begin
  if me is null then raise exception 'NOT_AUTHORIZED'; end if;
  if extract(dow from v_week) <> 6 then v_week := public.week_start_of(v_week); end if;
  if v_week < v_cur and exists (select 1 from public.weekly_snapshots where week_start = v_week) then
    archived := true;
    select coalesce(jsonb_agg(to_jsonb(s) - 'captured_at' - 'week_start' order by s.discipline, s.staff_name), '[]') into rows
      from public.weekly_snapshots s where s.week_start = v_week and (public.is_admin() or s.staff_id = me);
  else
    select coalesce(jsonb_agg(to_jsonb(r) order by r.discipline, r.staff_name), '[]') into rows
      from public._week_rows(v_week) r where public.is_admin() or r.staff_id = me;
  end if;
  return jsonb_build_object('week_start', v_week, 'week_end', v_week + 6, 'current', v_week = v_cur, 'archived', archived, 'rows', rows,
    'weeks', (select coalesce(jsonb_agg(w order by w desc), '[]') from (select distinct week_start w from public.weekly_snapshots
               where public.is_admin() or staff_id = me) x));
end $$;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    -- Friday 22:05 UTC = Saturday 00:05 Cairo in winter, 01:05 in summer time: always after the week ends
    perform cron.unschedule(jobid) from cron.job where jobname = 'weekly-snapshots';
    perform cron.schedule('weekly-snapshots', '5 22 * * 5', 'select public.capture_weekly_snapshots()');
  end if;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.public_settings(), public.login_email(text) to anon, authenticated;
grant execute on function public.weekly_achievement(date), public.capture_weekly_snapshots(date) to authenticated;
revoke execute on function public._week_rows(date) from authenticated;
