-- ═══════════════════════════════════════════════════════════════════
-- Refrigeration unit audit (handwritten technician sheet), AC periodic maintenance,
-- preventive-maintenance intervals set by the admin.
--  • asset_audits: one technician audit of one refrigeration unit:
--      condition ok | problem, refrigerator temperature (text + 1 photo),
--      digital reading (text + 1 photo), periodic maintenance & cleaning (text + 2 photos).
--      No temperature limits are applied: the sheet defines none.
--      Assumption (documented): a "problem" audit needs a note describing the problem.
--  • AC periodic maintenance: asset_maintenance kind 'periodic' with 1–4 photos (photo only).
--  • maintenance_plans: interval in days per unit type, set by the admin. No defaults are
--    shipped; without a plan a unit has no due date.
-- Append-only, RLS read-only, writes through checked functions. Safe to run more than once.
-- ═══════════════════════════════════════════════════════════════════

create table if not exists public.asset_audits (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid not null unique,
  asset_id        uuid not null references public.assets(id),
  store_code      text not null references public.stores(store_code) on update cascade,
  zone_id         uuid references public.zones(id) on delete set null,
  asset_label     text not null,
  week_start      date not null check (extract(dow from week_start) = 6),
  condition       text not null check (condition in ('ok', 'problem')),
  temp_reading    text not null check (length(trim(temp_reading)) between 1 and 60),
  digital_reading text not null check (length(trim(digital_reading)) between 1 and 60),
  cleaning_notes  text not null check (length(trim(cleaning_notes)) between 1 and 2000),
  notes           text check (notes is null or length(notes) <= 2000),
  performed_by    uuid references public.staff(id) on delete set null,
  performer_name  text not null,
  performed_at    timestamptz not null default now(),
  check (condition = 'ok' or length(trim(coalesce(notes, ''))) > 0)
);
create index if not exists asset_audits_asset_idx on public.asset_audits(asset_id, performed_at desc);
create index if not exists asset_audits_week_idx on public.asset_audits(week_start, store_code);
create index if not exists asset_audits_staff_idx on public.asset_audits(performed_by, week_start);

create table if not exists public.maintenance_plans (
  type_code     text primary key check (type_code in ('RE', 'FR', 'WC', 'WF', 'FRESH', 'AC')),
  interval_days int not null check (interval_days between 1 and 366),
  active        boolean not null default true,
  updated_by    uuid references public.staff(id) on delete set null,
  updated_at    timestamptz not null default now()
);

alter table public.asset_audits enable row level security;
alter table public.maintenance_plans enable row level security;
drop policy if exists aa_read on public.asset_audits;
create policy aa_read on public.asset_audits for select to authenticated using (public.can_access_asset_id(asset_id));
drop policy if exists mp_read on public.maintenance_plans;
create policy mp_read on public.maintenance_plans for select to authenticated using (public.my_role() is not null);
drop policy if exists mp_admin on public.maintenance_plans;
create policy mp_admin on public.maintenance_plans for all to authenticated using (public.is_admin()) with check (public.is_admin());

grant select on public.asset_audits to authenticated;
revoke insert, update, delete on public.asset_audits from authenticated;
grant select, insert, update, delete on public.maintenance_plans to authenticated;   -- RLS: admin only writes
grant all on public.asset_audits, public.maintenance_plans to service_role;

create or replace function public._plan_stamp() returns trigger language plpgsql security definer set search_path = public as $$
begin new.updated_by := public.current_staff_id(); new.updated_at := now(); return new; end $$;
drop trigger if exists trg_plan_stamp on public.maintenance_plans;
create trigger trg_plan_stamp before insert or update on public.maintenance_plans for each row execute function public._plan_stamp();

do $$ declare t text; begin
  foreach t in array array['asset_audits', 'maintenance_plans'] loop
    execute format('drop trigger if exists trg_audit on public.%I', t);
    execute format('create trigger trg_audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t);
  end loop;
end $$;

-- photo list helper: exact count per slot
create or replace function public._photo_count(p jsonb, lo int, hi int, err text) returns jsonb
language plpgsql immutable as $$
declare n int := case when jsonb_typeof(p) = 'array' then jsonb_array_length(p) else 0 end;
begin
  if n < lo then raise exception '%', err; end if;
  if n > hi then raise exception 'TOO_MANY_PHOTOS'; end if;
  return coalesce(p, '[]'::jsonb);
end $$;

-- ── technician audit of one refrigeration unit ───────────────────────
create or replace function public.submit_asset_audit(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me public.staff; a public.assets; st public.stores; r public.asset_audits; v_client uuid;
  v_cond text := p->>'condition';
  v_temp text := trim(coalesce(p->>'temp_reading', '')); v_dig text := trim(coalesce(p->>'digital_reading', ''));
  v_clean text := trim(coalesce(p->>'cleaning_notes', '')); v_notes text := nullif(trim(coalesce(p->>'notes', '')), '');
  ph_temp jsonb; ph_dig jsonb; ph_clean jsonb;
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or me.role::text not in ('refrigeration_tech', 'admin') then raise exception 'NOT_AUTHORIZED'; end if;
  begin v_client := (p->>'client_id')::uuid; exception when others then raise exception 'CLIENT_ID_REQUIRED'; end;
  if v_client is null then raise exception 'CLIENT_ID_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('audit-client:' || v_client::text, 0));
  select * into r from public.asset_audits where client_id = v_client;
  if r.id is not null then
    if r.performed_by is distinct from me.id then raise exception 'NOT_AUTHORIZED'; end if;
    return jsonb_build_object('id', r.id, 'replayed', true);
  end if;

  begin select * into a from public.assets where id = (p->>'asset_id')::uuid; exception when others then raise exception 'ASSET_NOT_FOUND'; end;
  if a.id is null or not a.active or a.category <> 'refrigeration' then raise exception 'ASSET_NOT_FOUND'; end if;
  if not public.can_access_assets(a.store_code, a.category) then raise exception 'NOT_AUTHORIZED'; end if;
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
end $$;

-- ── AC periodic maintenance (photo only, optional note) ──────────────
create or replace function public.add_periodic_maintenance(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.staff; a public.assets; m public.asset_maintenance; v_client uuid; v_notes text := nullif(trim(coalesce(p->>'notes', '')), ''); ph jsonb;
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or me.role::text not in ('ac_tech', 'admin') then raise exception 'NOT_AUTHORIZED'; end if;
  begin v_client := (p->>'client_id')::uuid; exception when others then raise exception 'CLIENT_ID_REQUIRED'; end;
  if v_client is null then raise exception 'CLIENT_ID_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('maint-client:' || v_client::text, 0));
  select * into m from public.asset_maintenance where client_id = v_client;
  if m.id is not null then
    if m.performed_by is distinct from me.id then raise exception 'NOT_AUTHORIZED'; end if;
    return jsonb_build_object('id', m.id, 'replayed', true);
  end if;
  begin select * into a from public.assets where id = (p->>'asset_id')::uuid; exception when others then raise exception 'ASSET_NOT_FOUND'; end;
  if a.id is null or not a.active or a.category <> 'ac' then raise exception 'ASSET_NOT_FOUND'; end if;
  if not public.can_access_assets(a.store_code, a.category) then raise exception 'NOT_AUTHORIZED'; end if;
  if length(coalesce(v_notes, '')) > 2000 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  ph := public._photo_count(p->'photos', 1, 4, 'PHOTO_REQUIRED');
  insert into public.asset_maintenance(client_id, asset_id, store_code, kind, notes, performed_by, performer_name)
  values (v_client, a.id, a.store_code, 'periodic', v_notes, me.id, me.full_name) returning * into m;
  perform public._attach_photos(ph, a, 'maintenance', m.id, 'main', me.id);
  return jsonb_build_object('id', m.id, 'replayed', false);
end $$;

-- ── preventive maintenance: last service and next due date per unit in the caller's scope ──
-- last service = latest audit (refrigeration) or periodic maintenance (AC); due = last + plan interval;
-- a unit never serviced is due now when a plan exists.
-- (dropped first: migration 27 adds columns; dropping keeps re-running every migration possible)
drop function if exists public.maintenance_due(text);
create function public.maintenance_due(p_category text default null) returns table (
  asset_id uuid, store_code text, store_name text, zone_id uuid, category text, type_code text, label text,
  last_service timestamptz, interval_days int, due_date date, days_overdue int, status text)
language sql stable security definer set search_path = public as $$
  with u as (
    select a.*, s.name sname, s.zone_id szone,
           case when a.category = 'ac' then (select max(m.performed_at) from public.asset_maintenance m where m.asset_id = a.id and m.kind = 'periodic')
                else (select max(x.performed_at) from public.asset_audits x where x.asset_id = a.id) end last_service,
           mp.interval_days
      from public.assets a join public.stores s on s.store_code = a.store_code and s.active
      left join public.maintenance_plans mp on mp.type_code = a.type_code and mp.active
     where a.active and (p_category is null or a.category = p_category)
       and public.can_access_assets(a.store_code, a.category))
  select id, store_code, sname, szone, category, type_code, label, last_service, interval_days,
         case when interval_days is null then null
              when last_service is null then public.cairo_today()
              else (last_service at time zone 'Africa/Cairo')::date + interval_days end,
         case when interval_days is null then null
              else greatest(0, public.cairo_today() - coalesce((last_service at time zone 'Africa/Cairo')::date + interval_days, public.cairo_today())) end,
         case when interval_days is null then 'no_plan'
              when last_service is null then 'due'
              when (last_service at time zone 'Africa/Cairo')::date + interval_days < public.cairo_today() then 'overdue'
              when (last_service at time zone 'Africa/Cairo')::date + interval_days <= public.cairo_today() + 3 then 'due'
              else 'ok' end
    from u
$$;

-- ── unit history now includes audits ─────────────────────────────────
create or replace function public.asset_audits_of(p_asset uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'week_start', x.week_start, 'condition', x.condition, 'temp', x.temp_reading, 'digital', x.digital_reading,
      'cleaning', x.cleaning_notes, 'notes', x.notes, 'by', x.performer_name, 'at', x.performed_at,
      'photos', (select coalesce(jsonb_object_agg(slot, paths), '{}') from (
                  select ph.slot, jsonb_agg(ph.path order by ph.created_at) paths from public.asset_photos ph
                   where ph.record_kind = 'audit' and ph.record_id = x.id group by ph.slot) s)
    ) order by x.performed_at desc), '[]')
  from public.asset_audits x where x.asset_id = p_asset and public.can_access_asset_id(p_asset)
$$;

-- the unit's history plus audits and its preventive-maintenance status (asset_history keeps doing the access check)
create or replace function public.asset_history_full(p_asset uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  return public.asset_history(p_asset) || jsonb_build_object(
    'audits', public.asset_audits_of(p_asset),
    'due', (select to_jsonb(d) from public.maintenance_due(null) d where d.asset_id = p_asset));
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.public_settings(), public.login_email(text) to anon, authenticated;
grant execute on function public.submit_asset_audit(jsonb), public.add_periodic_maintenance(jsonb), public.maintenance_due(text),
  public.asset_audits_of(uuid), public.asset_history_full(uuid) to authenticated;
revoke execute on function public._photo_count(jsonb, int, int, text), public._plan_stamp() from authenticated;
