-- Customizable dashboard: per-user named views (layouts) stored in the database so they follow the user
-- across devices, plus one admin summary RPC for the refrigeration / AC / notification widgets.
-- A layout only says which widgets are shown, in which order and size: saving one never touches
-- operational data. Safe to run more than once.

create table if not exists public.dashboard_layouts (
  id          uuid primary key default gen_random_uuid(),
  staff_id    uuid not null references public.staff(id) on delete cascade,
  name        text not null check (length(trim(name)) between 1 and 60),
  layout      jsonb not null,
  is_default  boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint dashboard_layouts_name_unique unique (staff_id, name)
);
create unique index if not exists dashboard_layouts_one_default on public.dashboard_layouts(staff_id) where is_default;

alter table public.dashboard_layouts enable row level security;
-- read: own views only. No write policy: writes go through the functions below.
drop policy if exists dash_own_read on public.dashboard_layouts;
create policy dash_own_read on public.dashboard_layouts for select to authenticated using (staff_id = public.current_staff_id());
revoke insert, update, delete on public.dashboard_layouts from anon, authenticated;
grant select on public.dashboard_layouts to authenticated;

-- layout = [{"w": "<widget id>", "size": "s|m|l", "hidden": bool}, ...]; widget ids are checked by shape only, so
-- a client that does not know a widget (older version) skips it instead of failing.
create or replace function public._valid_layout(p jsonb) returns boolean language sql immutable as $$
  select jsonb_typeof(p) = 'array' and jsonb_array_length(p) between 0 and 40
     and not exists (
       select 1 from jsonb_array_elements(p) e
        where jsonb_typeof(e) <> 'object'
           or coalesce(e->>'w', '') !~ '^[a-z][a-z0-9_]{0,39}$'
           or coalesce(e->>'size', '') not in ('s', 'm', 'l')
           or jsonb_typeof(coalesce(e->'hidden', 'false'::jsonb)) <> 'boolean'
           or (select count(*) from jsonb_object_keys(e)) > 3)
     and (select count(distinct e->>'w') from jsonb_array_elements(p) e) = jsonb_array_length(p)
$$;

-- create (p_id null) or update one of the caller's views. Returns the view id.
create or replace function public.save_dashboard_layout(p_id uuid, p_name text, p_layout jsonb, p_make_default boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.current_staff_id(); vid uuid;
begin
  if me is null then raise exception 'NOT_AUTHORIZED'; end if;
  if p_name is null or length(trim(p_name)) not between 1 and 60 then raise exception 'NAME_REQUIRED'; end if;
  if p_layout is null or not public._valid_layout(p_layout) then raise exception 'INVALID_LAYOUT'; end if;
  perform pg_advisory_xact_lock(hashtext('dash:' || me::text));
  if p_id is null then
    if (select count(*) from public.dashboard_layouts where staff_id = me) >= 20 then raise exception 'TOO_MANY_VIEWS'; end if;
    if exists (select 1 from public.dashboard_layouts where staff_id = me and name = trim(p_name)) then raise exception 'NAME_TAKEN'; end if;
    insert into public.dashboard_layouts(staff_id, name, layout) values (me, trim(p_name), p_layout) returning id into vid;
  else
    if exists (select 1 from public.dashboard_layouts where staff_id = me and name = trim(p_name) and id <> p_id) then raise exception 'NAME_TAKEN'; end if;
    update public.dashboard_layouts set name = trim(p_name), layout = p_layout, updated_at = now()
     where id = p_id and staff_id = me returning id into vid;
    if vid is null then raise exception 'NOT_FOUND'; end if;            -- someone else's view looks the same as a missing one
  end if;
  if p_make_default or not exists (select 1 from public.dashboard_layouts where staff_id = me and is_default) then
    update public.dashboard_layouts set is_default = false where staff_id = me and is_default and id <> vid;
    update public.dashboard_layouts set is_default = true where id = vid;
  end if;
  return vid;
end $$;

create or replace function public.set_default_dashboard_layout(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := public.current_staff_id();
begin
  if me is null then raise exception 'NOT_AUTHORIZED'; end if;
  perform pg_advisory_xact_lock(hashtext('dash:' || me::text));
  if not exists (select 1 from public.dashboard_layouts where id = p_id and staff_id = me) then raise exception 'NOT_FOUND'; end if;
  update public.dashboard_layouts set is_default = false where staff_id = me and is_default and id <> p_id;
  update public.dashboard_layouts set is_default = true where id = p_id;
end $$;

-- a view is a personal preference, not a record: the owner may remove it. The next view becomes the default.
create or replace function public.delete_dashboard_layout(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := public.current_staff_id(); was boolean;
begin
  if me is null then raise exception 'NOT_AUTHORIZED'; end if;
  perform pg_advisory_xact_lock(hashtext('dash:' || me::text));
  delete from public.dashboard_layouts where id = p_id and staff_id = me returning is_default into was;
  if not found then raise exception 'NOT_FOUND'; end if;
  if was then
    update public.dashboard_layouts set is_default = true
     where id = (select id from public.dashboard_layouts where staff_id = me order by created_at limit 1);
  end if;
end $$;

-- ── admin summary for refrigeration / AC / notification widgets ─────────────────────────────
-- Everything is counted from the records; values that cannot be computed are null (never 0).
create or replace function public.maint_dashboard(p_zone uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  with f as (select * from public.asset_faults where p_zone is null or zone_id = p_zone),
  prev as (select f.*, lag(reported_at) over (partition by asset_id order by reported_at) prev_at from public.asset_faults f),
  d as (select * from public.maintenance_due(null) where p_zone is null or zone_id = p_zone)
  select jsonb_build_object(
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
    'notifications', jsonb_build_object(
      'unread_24h', (select count(*) from public.notifications where read_at is null and created_at < now() - interval '24 hours'),
      'recipients_24h', (select count(distinct recipient_id) from public.notifications where read_at is null and created_at < now() - interval '24 hours'),
      'sent_7d', (select count(*) from public.notifications where created_at >= now() - interval '7 days'))
  ) into res;
  return res;
end $$;

revoke execute on function public._valid_layout(jsonb) from public, anon, authenticated;
revoke execute on function public.save_dashboard_layout(uuid, text, jsonb, boolean), public.set_default_dashboard_layout(uuid),
  public.delete_dashboard_layout(uuid), public.maint_dashboard(uuid) from public, anon;
grant execute on function public.save_dashboard_layout(uuid, text, jsonb, boolean), public.set_default_dashboard_layout(uuid),
  public.delete_dashboard_layout(uuid), public.maint_dashboard(uuid) to authenticated;
