-- ═══════════════════════════════════════════════════════════════════
-- Admin dashboard split by discipline (electrical / fire safety · refrigeration · AC).
--  • maint_dashboard(p_zone, p_category): the same figures as before, optionally for one discipline only
--    (p_category = 'refrigeration' | 'ac'; null = both, exactly as before). A fault belongs to its unit's category.
--  • new 'week' object: this week's completion per discipline (Saturday → Friday, Africa/Cairo):
--      refrigeration: active units audited this week / active units
--      ac           : active units with periodic maintenance this week / active units
--    A unit counts once whatever the number of technicians in its zone.
-- Read-only function, no data change. Safe to run more than once.
-- Rollback: drop function public.maint_dashboard(uuid, text) and re-run the maint_dashboard block of migration 18.
-- ═══════════════════════════════════════════════════════════════════

drop function if exists public.maint_dashboard(uuid);

create or replace function public.maint_dashboard(p_zone uuid default null, p_category text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb; v_ws date := public.week_start_of(public.cairo_today());
        t0 timestamptz := (v_ws::timestamp at time zone 'Africa/Cairo'); t1 timestamptz := ((v_ws + 7)::timestamp at time zone 'Africa/Cairo');
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_category is not null and p_category not in ('refrigeration', 'ac') then raise exception 'INVALID_CATEGORY'; end if;
  with f as (select x.* from public.asset_faults x join public.assets a on a.id = x.asset_id
              where (p_zone is null or x.zone_id = p_zone) and (p_category is null or a.category = p_category)),
  prev as (select x.*, lag(x.reported_at) over (partition by x.asset_id order by x.reported_at) prev_at
             from public.asset_faults x join public.assets a on a.id = x.asset_id where p_category is null or a.category = p_category),
  d as (select * from public.maintenance_due(null) where (p_zone is null or zone_id = p_zone) and (p_category is null or category = p_category)),
  u as (select a.id, a.category from public.assets a join public.stores st on st.store_code = a.store_code and st.active
         where a.active and a.category in ('refrigeration', 'ac') and (p_zone is null or st.zone_id = p_zone) and (p_category is null or a.category = p_category))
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
               count(*) filter (where case when u.category = 'ac'
                 then exists (select 1 from public.asset_maintenance m where m.asset_id = u.id and m.kind = 'periodic' and m.performed_at >= t0 and m.performed_at < t1)
                 else exists (select 1 from public.asset_audits x where x.asset_id = u.id and x.week_start = v_ws) end) done
          from u group by u.category) w)),
    'notifications', jsonb_build_object(
      'unread_24h', (select count(*) from public.notifications where read_at is null and created_at < now() - interval '24 hours'),
      'recipients_24h', (select count(distinct recipient_id) from public.notifications where read_at is null and created_at < now() - interval '24 hours'),
      'sent_7d', (select count(*) from public.notifications where created_at >= now() - interval '7 days'))
  ) into res;
  return res;
end $$;

revoke execute on function public.maint_dashboard(uuid, text) from public, anon;
grant execute on function public.maint_dashboard(uuid, text) to authenticated;
