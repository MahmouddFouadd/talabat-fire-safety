-- ONE-FILE SETUP for the Supabase SQL Editor (alternative to the 'Deploy database & functions' GitHub Action).
-- Safe to run more than once. Generated from supabase/migrations by scripts/build_setup_all.sh — do not edit by hand.

-- ===== supabase/migrations/20261120000001_schema.sql =====
-- ═══════════════════════════════════════════════════════════════════
-- Fire Safety Management — schema
-- Week = Sunday → Saturday (Africa/Cairo). Week is identified by week_start (a Sunday).
-- ═══════════════════════════════════════════════════════════════════
create extension if not exists pgcrypto;

do $$ begin
  create type public.app_role       as enum ('admin','technician');
  create type public.issue_status   as enum ('open','assigned','in_progress','resolved','closed');
  create type public.issue_priority as enum ('critical','high','medium','low');
exception when duplicate_object then null; end $$;

-- ── helpers ──────────────────────────────────────────────────────────
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at := now(); return new; end $$;

create or replace function public.cairo_today() returns date
language sql stable as $$ select (now() at time zone 'Africa/Cairo')::date $$;

create or replace function public.week_start_of(d date) returns date
language sql immutable as $$ select d - extract(dow from d)::int $$;   -- dow: Sunday = 0

-- ── zones ────────────────────────────────────────────────────────────
create table if not exists public.zones (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique check (length(trim(code)) between 1 and 40),
  name_ar    text not null check (length(trim(name_ar)) between 1 and 80),
  name_en    text not null check (length(trim(name_en)) between 1 and 80),
  sort       int  not null default 0,
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ── staff (people; a login is linked later through auth_user_id) ─────
create table if not exists public.staff (
  id           uuid primary key default gen_random_uuid(),
  legacy_code  text unique,
  full_name    text not null check (length(trim(full_name)) between 1 and 80),
  username     text unique check (username ~ '^[a-z0-9._-]{3,32}$'),
  role         public.app_role not null default 'technician',
  zone_id      uuid references public.zones(id) on delete set null,
  phone        text check (phone is null or length(phone) <= 30),
  auth_user_id uuid unique references auth.users(id) on delete set null,
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- ── stores (store_code is the stable id and never changes on rename) ─
create table if not exists public.stores (
  store_code       text primary key check (store_code ~ '^[A-Za-z0-9_-]{1,30}$'),
  name             text not null check (length(trim(name)) between 1 and 120),
  zone_id          uuid not null references public.zones(id),
  assigned_tech_id uuid references public.staff(id) on delete set null,
  active           boolean not null default true,
  flagged          boolean not null default false,
  notes            text check (notes is null or length(notes) <= 500),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists stores_tech_idx on public.stores(assigned_tech_id);
create index if not exists stores_zone_idx on public.stores(zone_id);

-- ── equipment types (labels & on/off editable from the UI) ───────────
create table if not exists public.equipment_types (
  code         text primary key check (code in ('p6','co2','fs','hc','al','fp')),
  name_ar      text not null,
  name_en      text not null,
  has_quantity boolean not null,
  active       boolean not null default true,
  sort         int not null default 0,
  updated_at   timestamptz not null default now()
);

-- ── permanent base quantities per store (admin only) ─────────────────
create table if not exists public.store_equipment (
  store_code text primary key references public.stores(store_code) on update cascade on delete cascade,
  p6_qty     int not null default 0 check (p6_qty   between 0 and 9999),
  co2_qty    int not null default 0 check (co2_qty  between 0 and 9999),
  fs_qty     int not null default 0 check (fs_qty   between 0 and 9999),
  hc_total   int not null default 0 check (hc_total between 0 and 9999),
  updated_by uuid references public.staff(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- ── settings (allow-listed keys only) ────────────────────────────────
create table if not exists public.app_settings (
  key        text primary key check (key in (
               'app_name_ar','app_name_en','login_message_ar','login_message_en',
               'overdue_days','require_remarks_on_issue','session_idle_minutes','week_deadline_dow')),
  value      jsonb not null,
  updated_by uuid references public.staff(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- ── inspections (immutable after insert) ─────────────────────────────
create table if not exists public.inspections (
  id                 uuid primary key default gen_random_uuid(),
  inspection_code    text not null unique default ('INS-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,10))),
  client_id          uuid not null unique,
  store_code         text not null references public.stores(store_code) on update cascade,
  tech_id            uuid not null references public.staff(id),
  week_start         date not null check (extract(dow from week_start) = 0),
  inspection_date    date not null,
  submitted_at       timestamptz not null default now(),
  store_name_snapshot text not null,
  zone_snapshot       text not null,
  tech_name_snapshot  text not null,

  p6_qty int not null default 0, p6_good int not null default 0, p6_dmg int not null default 0, p6_miss int not null default 0,
  p6_status text not null default 'na' check (p6_status in ('ok','issue','na')), p6_rmk text,
  co2_qty int not null default 0, co2_good int not null default 0, co2_dmg int not null default 0, co2_miss int not null default 0,
  co2_status text not null default 'na' check (co2_status in ('ok','issue','na')), co2_rmk text,
  fs_qty int not null default 0, fs_good int not null default 0, fs_dmg int not null default 0, fs_miss int not null default 0,
  fs_status text not null default 'na' check (fs_status in ('ok','issue','na')), fs_rmk text,

  hc_total int not null default 0, hc_ok int not null default 0,
  hc_hose  text check (hc_hose  in ('good','damaged','missing')),
  hc_valve text check (hc_valve in ('good','stiff','damaged')),
  hc_glass text check (hc_glass in ('good','broken','missing')),
  hc_status text not null default 'na' check (hc_status in ('ok','issue','na')), hc_rmk text,

  al_system    text check (al_system    in ('ok','fault')),
  al_battery   text check (al_battery   in ('good','low','failed')),
  al_detectors text check (al_detectors in ('good','dirty','missing')),
  al_mcp       text check (al_mcp       in ('good','damaged','missing')),
  al_sounders  text check (al_sounders  in ('working','faulty','missing')),
  al_status text not null default 'na' check (al_status in ('ok','issue','na')), al_rmk text,

  fp_available boolean,
  fp_running   text check (fp_running in ('running','not_running','na')),
  fp_tested    text check (fp_tested  in ('tested','not_tested','na')),
  fp_status text not null default 'na' check (fp_status in ('ok','issue','na')), fp_rmk text,

  overall_status     text not null check (overall_status in ('ok','warn')),
  general_remarks    text,
  duplicate_override boolean not null default false,
  override_reason    text,
  created_by         uuid default auth.uid(),

  check (least(p6_qty,p6_good,p6_dmg,p6_miss,co2_qty,co2_good,co2_dmg,co2_miss,fs_qty,fs_good,fs_dmg,fs_miss,hc_total,hc_ok) >= 0),
  check (p6_good  + p6_dmg  + p6_miss  = p6_qty),
  check (co2_good + co2_dmg + co2_miss = co2_qty),
  check (fs_good  + fs_dmg  + fs_miss  = fs_qty),
  check (hc_ok <= hc_total),
  check (not duplicate_override or length(trim(coalesce(override_reason,''))) > 0),
  check (coalesce(length(general_remarks),0) <= 2000 and coalesce(length(p6_rmk),0) <= 1000 and coalesce(length(co2_rmk),0) <= 1000
     and coalesce(length(fs_rmk),0) <= 1000 and coalesce(length(hc_rmk),0) <= 1000 and coalesce(length(al_rmk),0) <= 1000
     and coalesce(length(fp_rmk),0) <= 1000)
);
create unique index if not exists inspections_one_per_week on public.inspections(store_code, week_start) where not duplicate_override;
create index if not exists inspections_store_idx on public.inspections(store_code, inspection_date desc);
create index if not exists inspections_tech_idx  on public.inspections(tech_id, inspection_date desc);
create index if not exists inspections_week_idx  on public.inspections(week_start);

-- ── issues ───────────────────────────────────────────────────────────
create table if not exists public.issues (
  id               uuid primary key default gen_random_uuid(),
  issue_code       text not null unique,
  inspection_id    uuid references public.inspections(id),
  store_code       text not null references public.stores(store_code) on update cascade,
  equipment        text not null references public.equipment_types(code),
  description      text not null check (length(description) <= 2000),
  priority         public.issue_priority not null,
  status           public.issue_status not null default 'open',
  assigned_to      uuid references public.staff(id) on delete set null,
  created_at       timestamptz not null default now(),
  created_by       uuid references public.staff(id) on delete set null,
  updated_at       timestamptz not null default now(),
  resolved_at      timestamptz,
  resolved_by      uuid references public.staff(id) on delete set null,
  resolution_notes text check (resolution_notes is null or length(resolution_notes) <= 2000),
  check (status not in ('resolved','closed') or (resolved_at is not null and length(trim(coalesce(resolution_notes,''))) > 0))
);
create index if not exists issues_status_idx on public.issues(status, priority);
create index if not exists issues_store_idx  on public.issues(store_code);

create table if not exists public.issue_events (
  id          bigserial primary key,
  issue_id    uuid not null references public.issues(id) on delete cascade,
  from_status public.issue_status,
  to_status   public.issue_status not null,
  note        text,
  actor_id    uuid references public.staff(id) on delete set null,
  at          timestamptz not null default now()
);

-- ── audit log (insert-only, written by triggers / definer functions) ─
create table if not exists public.audit_logs (
  id        bigserial primary key,
  at        timestamptz not null default now(),
  actor_auth uuid,
  actor_staff uuid,
  action    text not null,
  entity    text not null,
  entity_id text,
  detail    jsonb
);
create index if not exists audit_at_idx on public.audit_logs(at desc);

-- updated_at triggers
do $$ declare t text; begin
  foreach t in array array['zones','staff','stores','store_equipment','app_settings','equipment_types','issues'] loop
    execute format('drop trigger if exists trg_touch on public.%I', t);
    execute format('create trigger trg_touch before update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

-- ===== supabase/migrations/20261120000002_security_and_rpc.sql =====
-- ═══════════════════════════════════════════════════════════════════
-- Identity helpers, RLS, audit, business RPCs
-- ═══════════════════════════════════════════════════════════════════

-- ── identity helpers (definer so they can read staff under RLS) ──────
create or replace function public.current_staff_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.staff where auth_user_id = auth.uid() and active limit 1
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.staff where auth_user_id = auth.uid() and active and role = 'admin')
$$;

create or replace function public.setting(k text, fallback jsonb) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select value from public.app_settings where key = k), fallback)
$$;

-- ── audit trigger ────────────────────────────────────────────────────
create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_id text; v_detail jsonb;
begin
  v_id := coalesce(
    to_jsonb(coalesce(new, old))->>'store_code',
    to_jsonb(coalesce(new, old))->>'issue_code',
    to_jsonb(coalesce(new, old))->>'inspection_code',
    to_jsonb(coalesce(new, old))->>'key',
    to_jsonb(coalesce(new, old))->>'code',
    to_jsonb(coalesce(new, old))->>'id');
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(n.key, jsonb_build_object('from', o.value, 'to', n.value)) into v_detail
    from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
    where n.value is distinct from o.value and n.key not in ('updated_at');
    if v_detail is null then return new; end if;
  elsif tg_op = 'INSERT' then
    v_detail := to_jsonb(new) - 'updated_at' - 'created_at';
  else
    v_detail := to_jsonb(old);
  end if;
  insert into public.audit_logs(actor_auth, actor_staff, action, entity, entity_id, detail)
  values (auth.uid(), public.current_staff_id(), lower(tg_op), tg_table_name, v_id, v_detail);
  return coalesce(new, old);
end $$;

do $$ declare t text; begin
  foreach t in array array['zones','staff','stores','store_equipment','app_settings','equipment_types','issues','inspections'] loop
    execute format('drop trigger if exists trg_audit on public.%I', t);
    execute format('create trigger trg_audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t);
  end loop;
end $$;

-- ── guards on staff ──────────────────────────────────────────────────
create or replace function public.staff_guard() returns trigger
language plpgsql set search_path = public as $$  -- invoker on purpose: current_user must be the caller
begin
  -- logins are linked only by the admin-users Edge Function (service role) or by bootstrap
  if tg_op = 'UPDATE' and new.auth_user_id is distinct from old.auth_user_id
     and coalesce(auth.role(),'') <> 'service_role' and current_user not in ('postgres','supabase_admin','service_role') then
    raise exception 'AUTH_LINK_LOCKED';
  end if;
  if tg_op = 'INSERT' and new.auth_user_id is not null
     and coalesce(auth.role(),'') <> 'service_role' and current_user not in ('postgres','supabase_admin','service_role') then
    raise exception 'AUTH_LINK_LOCKED';
  end if;
  -- never leave the system without an active admin
  if tg_op = 'UPDATE' and old.role = 'admin' and old.active and (new.role <> 'admin' or not new.active) then
    if not exists (select 1 from public.staff where id <> old.id and role = 'admin' and active) then
      raise exception 'LAST_ADMIN';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_staff_guard on public.staff;
create trigger trg_staff_guard before insert or update on public.staff for each row execute function public.staff_guard();

-- ── RLS ──────────────────────────────────────────────────────────────
alter table public.zones           enable row level security;
alter table public.staff           enable row level security;
alter table public.stores          enable row level security;
alter table public.equipment_types enable row level security;
alter table public.store_equipment enable row level security;
alter table public.app_settings    enable row level security;
alter table public.inspections     enable row level security;
alter table public.issues          enable row level security;
alter table public.issue_events    enable row level security;
alter table public.audit_logs      enable row level security;

-- reference data: readable by any active staff member, writable by admins
drop policy if exists zones_read on public.zones;
create policy zones_read  on public.zones for select to authenticated using (public.current_staff_id() is not null);
drop policy if exists zones_admin on public.zones;
create policy zones_admin on public.zones for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists eqt_read on public.equipment_types;
create policy eqt_read  on public.equipment_types for select to authenticated using (public.current_staff_id() is not null);
drop policy if exists eqt_admin on public.equipment_types;
create policy eqt_admin on public.equipment_types for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists settings_read on public.app_settings;
create policy settings_read  on public.app_settings for select to authenticated using (public.current_staff_id() is not null);
drop policy if exists settings_admin on public.app_settings;
create policy settings_admin on public.app_settings for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- login screen texts are public (no other data is)
create or replace function public.public_settings() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from public.app_settings
  where key in ('app_name_ar','app_name_en','login_message_ar','login_message_en','session_idle_minutes')
$$;

-- staff: admins see all, a technician sees only their own row
drop policy if exists staff_self on public.staff;
create policy staff_self  on public.staff for select to authenticated using (auth_user_id = auth.uid() or public.is_admin());
drop policy if exists staff_admin_ins on public.staff;
create policy staff_admin_ins on public.staff for insert to authenticated with check (public.is_admin());
drop policy if exists staff_admin_upd on public.staff;
create policy staff_admin_upd on public.staff for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- stores: admins all; technicians only stores assigned to them
drop policy if exists stores_read on public.stores;
create policy stores_read on public.stores for select to authenticated
  using (public.is_admin() or assigned_tech_id = public.current_staff_id());
drop policy if exists stores_admin_ins on public.stores;
create policy stores_admin_ins on public.stores for insert to authenticated with check (public.is_admin());
drop policy if exists stores_admin_upd on public.stores;
create policy stores_admin_upd on public.stores for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists se_read on public.store_equipment;
create policy se_read on public.store_equipment for select to authenticated
  using (public.is_admin() or exists (select 1 from public.stores s where s.store_code = store_equipment.store_code and s.assigned_tech_id = public.current_staff_id()));
drop policy if exists se_admin on public.store_equipment;
create policy se_admin on public.store_equipment for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- inspections: read own / all for admin; writes only through submit_inspection(); never updated or deleted
drop policy if exists ins_read on public.inspections;
create policy ins_read on public.inspections for select to authenticated
  using (public.is_admin() or tech_id = public.current_staff_id());

-- issues: admin all reads; technician reads issues of their stores; changes only through update_issue()
drop policy if exists iss_read on public.issues;
create policy iss_read on public.issues for select to authenticated
  using (public.is_admin() or exists (select 1 from public.stores s where s.store_code = issues.store_code and s.assigned_tech_id = public.current_staff_id()));
drop policy if exists issev_read on public.issue_events;
create policy issev_read on public.issue_events for select to authenticated using (public.is_admin());

drop policy if exists audit_read on public.audit_logs;
create policy audit_read on public.audit_logs for select to authenticated using (public.is_admin());

-- table privileges: anon gets nothing; no direct writes to history tables
revoke all on all tables in schema public from anon;
revoke insert, update, delete on public.inspections, public.issues, public.issue_events, public.audit_logs from authenticated;
revoke delete on public.staff, public.stores, public.store_equipment, public.equipment_types from authenticated;
revoke all on all functions in schema public from anon, public;
grant execute on function public.public_settings() to anon, authenticated;
grant execute on function public.current_staff_id(), public.is_admin(), public.setting(text, jsonb),
  public.cairo_today(), public.week_start_of(date) to authenticated;

create or replace function public.ar_value(v text) returns text language sql immutable as $$
  select case v when 'good' then 'سليم' when 'damaged' then 'تالف' when 'missing' then 'مفقود' when 'stiff' then 'متصلب / عالق'
    when 'broken' then 'مكسور / متشقق' when 'low' then 'منخفضة' when 'failed' then 'معطلة' when 'dirty' then 'تالفة / متسخة'
    when 'working' then 'تعمل' when 'faulty' then 'خلل' when 'ok' then 'يعمل' when 'fault' then 'يوجد عطل'
    when 'running' then 'تعمل' when 'not_running' then 'لا تعمل' when 'tested' then 'تم التجربة' when 'not_tested' then 'لم يتم التجربة'
    else coalesce(v,'—') end
$$;

-- ═══════════════════════════════════════════════════════════════════
-- submit_inspection — the only way to create an inspection.
-- Quantities come from the server-side base, never from the client.
-- ═══════════════════════════════════════════════════════════════════
create or replace function public.submit_inspection(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me public.staff; st public.stores; base public.store_equipment; z public.zones;
  v_client uuid := (p->>'client_id')::uuid;
  v_today date := public.cairo_today();
  v_week  date := public.week_start_of(public.cairo_today());
  v_existing public.inspections;
  v_override boolean := coalesce((p->>'override')::boolean, false);
  act jsonb; r public.inspections; v_issues jsonb := '[]'::jsonb;
  req_rmk boolean := coalesce((public.setting('require_remarks_on_issue','false'::jsonb))::text::boolean, false);
  seq int := 0; it jsonb; eqc text; g int; d int; m int; q int;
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

  select * into st from public.stores where store_code = p->>'store_code';
  if st.store_code is null or not st.active then raise exception 'STORE_NOT_FOUND'; end if;
  if me.role <> 'admin' and st.assigned_tech_id is distinct from me.id then raise exception 'STORE_NOT_ASSIGNED'; end if;

  select * into base from public.store_equipment where store_code = st.store_code;
  if base.store_code is null then raise exception 'NO_BASE_QUANTITIES'; end if;
  select * into z from public.zones where id = st.zone_id;

  if exists (select 1 from public.inspections where store_code = st.store_code and week_start = v_week) then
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
  r.week_start := v_week; r.inspection_date := v_today; r.submitted_at := now();
  r.store_name_snapshot := st.name; r.zone_snapshot := coalesce(z.code,''); r.tech_name_snapshot := me.full_name;
  r.inspection_code := 'INS-' || to_char(v_today,'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,6));

  if coalesce((act->>'p6')::boolean,true) then
    r.p6_qty := base.p6_qty; r.p6_good := (p->'p6'->>'good')::int; r.p6_dmg := (p->'p6'->>'dmg')::int; r.p6_miss := (p->'p6'->>'miss')::int;
    r.p6_status := case when r.p6_dmg + r.p6_miss > 0 then 'issue' else 'ok' end; r.p6_rmk := nullif(trim(p->'p6'->>'rmk'),'');
  end if;
  if coalesce((act->>'co2')::boolean,true) then
    r.co2_qty := base.co2_qty; r.co2_good := (p->'co2'->>'good')::int; r.co2_dmg := (p->'co2'->>'dmg')::int; r.co2_miss := (p->'co2'->>'miss')::int;
    r.co2_status := case when r.co2_dmg + r.co2_miss > 0 then 'issue' else 'ok' end; r.co2_rmk := nullif(trim(p->'co2'->>'rmk'),'');
  end if;
  if coalesce((act->>'fs')::boolean,true) then
    r.fs_qty := base.fs_qty; r.fs_good := (p->'fs'->>'good')::int; r.fs_dmg := (p->'fs'->>'dmg')::int; r.fs_miss := (p->'fs'->>'miss')::int;
    r.fs_status := case when r.fs_dmg + r.fs_miss > 0 then 'issue' else 'ok' end; r.fs_rmk := nullif(trim(p->'fs'->>'rmk'),'');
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
    r.al_system := p->'al'->>'system'; r.al_battery := p->'al'->>'battery'; r.al_detectors := p->'al'->>'detectors';
    r.al_mcp := p->'al'->>'mcp'; r.al_sounders := p->'al'->>'sounders';
    if r.al_system is null or r.al_battery is null or r.al_detectors is null or r.al_mcp is null or r.al_sounders is null then raise exception 'MISSING_FIELD:al'; end if;
    r.al_status := case when r.al_system = 'fault' or r.al_battery <> 'good' or r.al_detectors <> 'good' or r.al_mcp <> 'good' or r.al_sounders <> 'working' then 'issue' else 'ok' end;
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

  r.general_remarks := nullif(trim(p->>'general_remarks'),'');
  r.overall_status := case when 'issue' in (r.p6_status, r.co2_status, r.fs_status, r.hc_status, r.al_status, r.fp_status) then 'warn' else 'ok' end;
  r.duplicate_override := v_override; r.override_reason := case when v_override then trim(p->>'override_reason') end;
  r.created_by := auth.uid();

  if req_rmk then
    if (r.p6_status='issue' and r.p6_rmk is null) or (r.co2_status='issue' and r.co2_rmk is null) or (r.fs_status='issue' and r.fs_rmk is null)
       or (r.hc_status='issue' and r.hc_rmk is null) or (r.al_status='issue' and r.al_rmk is null) or (r.fp_status='issue' and r.fp_rmk is null) then
      raise exception 'REMARKS_REQUIRED';
    end if;
  end if;

  insert into public.inspections select r.*;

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
      case when r.al_status='issue' then jsonb_build_object('eq','al','prio', case when r.al_system='fault' then 'critical' else 'high' end,
        'txt', concat_ws(' · ', 'النظام: '||public.ar_value(r.al_system), 'البطارية: '||public.ar_value(r.al_battery), 'الكواشف: '||public.ar_value(r.al_detectors), 'MCP: '||public.ar_value(r.al_mcp), 'الإنذار الصوتي: '||public.ar_value(r.al_sounders), r.al_rmk)) end,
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

  return jsonb_build_object('id', r.id, 'code', r.inspection_code, 'overall', r.overall_status, 'issues', v_issues, 'replayed', false);
end $$;
grant execute on function public.submit_inspection(jsonb) to authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- update_issue — admin-only workflow with history
-- ═══════════════════════════════════════════════════════════════════
create or replace function public.update_issue(p_issue uuid, p_status public.issue_status, p_assigned uuid default null, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare i public.issues; me uuid := public.current_staff_id();
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  select * into i from public.issues where id = p_issue for update;
  if i.id is null then raise exception 'ISSUE_NOT_FOUND'; end if;
  if i.status in ('resolved','closed') and p_status not in ('closed','open') then raise exception 'INVALID_TRANSITION'; end if;
  if p_status = 'assigned' and p_assigned is null and i.assigned_to is null then raise exception 'ASSIGNEE_REQUIRED'; end if;
  if p_status in ('resolved','closed') and length(trim(coalesce(p_note, i.resolution_notes, ''))) = 0 then raise exception 'RESOLUTION_NOTES_REQUIRED'; end if;

  update public.issues set
    status = p_status,
    assigned_to = coalesce(p_assigned, assigned_to),
    resolved_at = case when p_status in ('resolved','closed') then coalesce(resolved_at, now()) when p_status = 'open' then null else resolved_at end,
    resolved_by = case when p_status in ('resolved','closed') then coalesce(resolved_by, me) when p_status = 'open' then null else resolved_by end,
    resolution_notes = case when p_status in ('resolved','closed') then coalesce(nullif(trim(p_note),''), resolution_notes) else resolution_notes end
  where id = p_issue;
  insert into public.issue_events(issue_id, from_status, to_status, note, actor_id) values (p_issue, i.status, p_status, nullif(trim(p_note),''), me);
end $$;
grant execute on function public.update_issue(uuid, public.issue_status, uuid, text) to authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- Store status + dashboard (computed from real rows; RLS-aware)
-- ═══════════════════════════════════════════════════════════════════
create or replace view public.v_store_status with (security_invoker = true) as
with last as (
  select distinct on (store_code) store_code, inspection_date, week_start, overall_status, inspection_code
  from public.inspections order by store_code, inspection_date desc, submitted_at desc
)
select s.store_code, s.name, s.zone_id, s.assigned_tech_id, s.active, s.flagged,
       l.inspection_date as last_date, l.overall_status as last_overall, l.inspection_code as last_code,
       (se.store_code is not null) as has_base,
       case
         when l.week_start = public.week_start_of(public.cairo_today()) then case when l.overall_status = 'ok' then 'ok' else 'issues' end
         when l.inspection_date is null then 'never'
         when public.cairo_today() - l.inspection_date > coalesce((public.setting('overdue_days','7'::jsonb))::text::int, 7) then 'overdue'
         else 'pending'
       end as status,
       (select count(*) from public.issues i where i.store_code = s.store_code and i.status not in ('resolved','closed')) as open_issues
from public.stores s
left join last l on l.store_code = s.store_code
left join public.store_equipment se on se.store_code = s.store_code;
grant select on public.v_store_status to authenticated;

create or replace function public.dashboard_summary(p_zone uuid default null) returns jsonb
language plpgsql stable security invoker set search_path = public as $$
declare res jsonb; wk date := public.week_start_of(public.cairo_today());
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  with st as (select * from public.v_store_status where active and (p_zone is null or zone_id = p_zone)),
  iss as (select i.* from public.issues i join public.stores s using (store_code) where p_zone is null or s.zone_id = p_zone)
  select jsonb_build_object(
    'week_start', wk,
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
        from public.staff sf join st on st.assigned_tech_id = sf.id group by sf.id) q),
    'trend', (select coalesce(jsonb_agg(jsonb_build_object('week_start', w, 'inspections', coalesce(n,0), 'with_issues', coalesce(b,0)) order by w), '[]') from (
        select gs::date w, x.n, x.b from generate_series(wk - 77, wk, interval '7 day') gs
        left join (select i.week_start, count(*) n, count(*) filter (where i.overall_status='warn') b
                   from public.inspections i join public.stores s using (store_code)
                   where p_zone is null or s.zone_id = p_zone group by i.week_start) x on x.week_start = gs::date) q)
  ) into res;
  return res;
end $$;
grant execute on function public.dashboard_summary(uuid) to authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- bootstrap_admin — run ONCE from the SQL editor after creating the first
-- Auth user in the dashboard. Not callable from the app.
-- ═══════════════════════════════════════════════════════════════════
create or replace function public.bootstrap_admin(p_email text, p_legacy_code text default 'ADMIN01')
returns text language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if exists (select 1 from public.staff where role = 'admin' and auth_user_id is not null) then
    raise exception 'ALREADY_BOOTSTRAPPED';
  end if;
  select id into uid from auth.users where lower(email) = lower(p_email);
  if uid is null then raise exception 'AUTH_USER_NOT_FOUND: create it first in Authentication > Users'; end if;
  update public.staff set auth_user_id = uid, role = 'admin', active = true,
         username = coalesce(username, split_part(lower(p_email), '@', 1))
   where legacy_code = p_legacy_code;
  if not found then raise exception 'STAFF_NOT_FOUND'; end if;
  return 'OK — admin linked to ' || p_email;
end $$;
revoke all on function public.bootstrap_admin(text, text) from public, anon, authenticated;

-- ── final function privileges (Supabase grants EXECUTE to anon by default; take it back) ──
revoke execute on all functions in schema public from public, anon;
grant execute on function public.public_settings() to anon, authenticated;
grant execute on function public.current_staff_id(), public.is_admin(), public.setting(text, jsonb), public.cairo_today(),
  public.week_start_of(date), public.ar_value(text), public.submit_inspection(jsonb),
  public.update_issue(uuid, public.issue_status, uuid, text), public.dashboard_summary(uuid) to authenticated;
revoke execute on function public.bootstrap_admin(text, text) from authenticated;

-- ===== supabase/migrations/20261120000003_master_data.sql =====
-- Generated by scripts/build_master_seed.py — master data only, no credentials.
begin;
insert into public.zones(code,name_ar,name_en,sort) values ('Zone 1','المنطقة 1','Zone 1',1) on conflict (code) do nothing;
insert into public.zones(code,name_ar,name_en,sort) values ('Zone 2','المنطقة 2','Zone 2',2) on conflict (code) do nothing;
insert into public.zones(code,name_ar,name_en,sort) values ('Zone 3','المنطقة 3','Zone 3',3) on conflict (code) do nothing;
insert into public.zones(code,name_ar,name_en,sort) values ('Zone 4','المنطقة 4','Zone 4',4) on conflict (code) do nothing;
insert into public.staff(legacy_code,full_name,username,role,zone_id,active) values ('TECH001','Bassem','tech001','technician',(select id from public.zones where code='Zone 1'),true) on conflict (legacy_code) do nothing;
insert into public.staff(legacy_code,full_name,username,role,zone_id,active) values ('TECH002','Ayman','tech002','technician',(select id from public.zones where code='Zone 2'),true) on conflict (legacy_code) do nothing;
insert into public.staff(legacy_code,full_name,username,role,zone_id,active) values ('TECH003','Tarek','tech003','technician',(select id from public.zones where code='Zone 3'),true) on conflict (legacy_code) do nothing;
insert into public.staff(legacy_code,full_name,username,role,zone_id,active) values ('TECH004','Samir','tech004','technician',(select id from public.zones where code='Zone 4'),true) on conflict (legacy_code) do nothing;
insert into public.staff(legacy_code,full_name,username,role,zone_id,active) values ('ADMIN01','Admin-(ENG Anwer)','admin01','admin',null,true) on conflict (legacy_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS2','Dokki',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS5','Lebanon Square',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS7','Agouza',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS11','Haram Tersa',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS12','Icon Mall',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS18','Hadayek El Ahram',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS22','Sheikh Zayed',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS36','Palm Hills',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS42','Haram 2',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS44','October Wahat',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS47','Seoudi Bright Star',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS53','Sheikh Zayed 2',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS54','Faisal Maryoteya',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS58','October Festival City',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS66','EG Palm Hills (2)',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,true) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS76','EG October Beta Gardens',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,true) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS85','Imbaba',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,true) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS82','West Somid',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,true) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS77','EG Cargo Mall',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,true) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS86','Giza 4',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,true) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS86B','EG Haram (2)',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,true) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS89','EG October Mountain View',(select id from public.zones where code='Zone 1'),(select id from public.staff where legacy_code='TECH001'),true,true) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS1','Maadi',(select id from public.zones where code='Zone 2'),(select id from public.staff where legacy_code='TECH002'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS4','Zahraa El Maadi',(select id from public.zones where code='Zone 2'),(select id from public.staff where legacy_code='TECH002'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS6','Mokattam',(select id from public.zones where code='Zone 2'),(select id from public.staff where legacy_code='TECH002'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS9','Maadi Cornish',(select id from public.zones where code='Zone 2'),(select id from public.staff where legacy_code='TECH002'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS13','Al Manial',(select id from public.zones where code='Zone 2'),(select id from public.staff where legacy_code='TECH002'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS14','Helwan',(select id from public.zones where code='Zone 2'),(select id from public.staff where legacy_code='TECH002'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS15','Sayeda Zeinab',(select id from public.zones where code='Zone 2'),(select id from public.staff where legacy_code='TECH002'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS16','El Daher',(select id from public.zones where code='Zone 2'),(select id from public.staff where legacy_code='TECH002'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS21','Hadayek El Kouba',(select id from public.zones where code='Zone 2'),(select id from public.staff where legacy_code='TECH002'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS45','Mokattam II',(select id from public.zones where code='Zone 2'),(select id from public.staff where legacy_code='TECH002'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS49','Zahraa El Maadi 2',(select id from public.zones where code='Zone 2'),(select id from public.staff where legacy_code='TECH002'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS71','EG Mokattam (3)',(select id from public.zones where code='Zone 2'),(select id from public.staff where legacy_code='TECH002'),true,true) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS81','Maadi 3 Nasr Street',(select id from public.zones where code='Zone 2'),(select id from public.staff where legacy_code='TECH002'),true,true) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS3','Rehab',(select id from public.zones where code='Zone 3'),(select id from public.staff where legacy_code='TECH003'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS10','Heliopolis',(select id from public.zones where code='Zone 3'),(select id from public.staff where legacy_code='TECH003'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS23','Madinaty 1',(select id from public.zones where code='Zone 3'),(select id from public.staff where legacy_code='TECH003'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS28','Shobra',(select id from public.zones where code='Zone 3'),(select id from public.staff where legacy_code='TECH003'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS29','El Shorouk',(select id from public.zones where code='Zone 3'),(select id from public.staff where legacy_code='TECH003'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS30','El Obour',(select id from public.zones where code='Zone 3'),(select id from public.staff where legacy_code='TECH003'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS31','Ain Shams',(select id from public.zones where code='Zone 3'),(select id from public.staff where legacy_code='TECH003'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS39','Madinaty 2',(select id from public.zones where code='Zone 3'),(select id from public.staff where legacy_code='TECH003'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS50','Rehab 2',(select id from public.zones where code='Zone 3'),(select id from public.staff where legacy_code='TECH003'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS51','El Shorouk 2',(select id from public.zones where code='Zone 3'),(select id from public.staff where legacy_code='TECH003'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS52','Heliopolis 2',(select id from public.zones where code='Zone 3'),(select id from public.staff where legacy_code='TECH003'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS57','El Obour 2',(select id from public.zones where code='Zone 3'),(select id from public.staff where legacy_code='TECH003'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS74','EG 10th of Ramadan',(select id from public.zones where code='Zone 3'),(select id from public.staff where legacy_code='TECH003'),true,true) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS_SHOROUK3','Sherouk 3 Chill Out',(select id from public.zones where code='Zone 3'),(select id from public.staff where legacy_code='TECH003'),true,true) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS87','EG Obour (3)',(select id from public.zones where code='Zone 3'),(select id from public.staff where legacy_code='TECH003'),true,true) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS8','Nasr City 1 (Wafa & Amal)',(select id from public.zones where code='Zone 4'),(select id from public.staff where legacy_code='TECH004'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS17','City Stars',(select id from public.zones where code='Zone 4'),(select id from public.staff where legacy_code='TECH004'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS19','First Mall',(select id from public.zones where code='Zone 4'),(select id from public.staff where legacy_code='TECH004'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS20','Fount Mall',(select id from public.zones where code='Zone 4'),(select id from public.staff where legacy_code='TECH004'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS37','Tagamoa 1',(select id from public.zones where code='Zone 4'),(select id from public.staff where legacy_code='TECH004'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS40','Nasr City 2',(select id from public.zones where code='Zone 4'),(select id from public.staff where legacy_code='TECH004'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS43','Tagamoa 5 Mahkama',(select id from public.zones where code='Zone 4'),(select id from public.staff where legacy_code='TECH004'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS46','Golden Square',(select id from public.zones where code='Zone 4'),(select id from public.staff where legacy_code='TECH004'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS55','Banafseg 8',(select id from public.zones where code='Zone 4'),(select id from public.staff where legacy_code='TECH004'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS56','Tagamoa 5 Rock Vera',(select id from public.zones where code='Zone 4'),(select id from public.staff where legacy_code='TECH004'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS59','Nasr City International Park',(select id from public.zones where code='Zone 4'),(select id from public.staff where legacy_code='TECH004'),true,false) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS64','EG Tagamoa 5 Spot Mall',(select id from public.zones where code='Zone 4'),(select id from public.staff where legacy_code='TECH004'),true,true) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS63','EG Nasr City (4)',(select id from public.zones where code='Zone 4'),(select id from public.staff where legacy_code='TECH004'),true,true) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS_CITYSTARS2','City Stars 2 Rabwa Mall',(select id from public.zones where code='Zone 4'),(select id from public.staff where legacy_code='TECH004'),true,true) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS_TAGAMOA10','Tagamoa 10 El Lotus 4',(select id from public.zones where code='Zone 4'),(select id from public.staff where legacy_code='TECH004'),true,true) on conflict (store_code) do nothing;
insert into public.stores(store_code,name,zone_id,assigned_tech_id,active,flagged) values ('DS72','City Stars 2 Rabwa Mall (DS72)',(select id from public.zones where code='Zone 4'),(select id from public.staff where legacy_code='TECH004'),true,true) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS2',6,0,1,2,'2026-10-25T10:19:35.663Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS5',6,0,1,2,'2026-10-25T10:19:36.370Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS30',6,0,1,2,'2026-10-22T13:16:58.043Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS57',8,0,1,2,'2026-10-22T13:16:54.628Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS29',5,1,1,2,'2026-10-22T13:16:58.939Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS51',6,1,1,2,'2026-10-22T13:16:55.534Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS28',5,2,1,2,'2026-10-22T13:28:53.378Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS31',5,0,0,2,'2026-10-22T13:16:57.119Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS3',8,1,2,2,'2026-10-22T13:17:02.344Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS50',5,0,1,2,'2026-10-22T13:16:56.466Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS1',5,2,1,2,'2026-10-25T10:31:32.771Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS4',6,1,1,2,'2026-10-25T10:31:31.209Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS49',6,0,2,2,'2026-10-25T10:20:45.014Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS16',6,1,1,2,'2026-10-25T10:23:39.978Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS9',5,2,1,2,'2026-10-25T10:31:33.441Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS6',5,1,1,2,'2026-10-25T10:31:31.833Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS15',5,1,1,2,'2026-10-25T10:20:47.665Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS13',5,1,1,2,'2026-10-25T10:31:33.976Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS7',4,1,0,2,'2026-10-25T10:19:36.857Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS8',5,0,1,2,'2026-10-22T13:07:31.311Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS17',5,1,1,2,'2026-10-22T13:07:49.128Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS19',5,1,1,2,'2026-10-22T13:08:57.594Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS20',5,1,1,2,'2026-10-22T13:09:23.322Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS43',5,1,1,2,'2026-10-22T13:10:15.375Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS55',6,1,1,2,'2026-10-22T13:11:04.421Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS56',6,0,1,2,'2026-10-22T13:11:25.176Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS59',6,3,1,2,'2026-10-22T13:12:15.481Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS40',8,0,2,2,'2026-10-22T13:14:43.866Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS10',5,1,1,2,'2026-10-22T13:17:01.125Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS21',5,1,1,2,'2026-10-25T10:20:46.146Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS63',5,2,1,2,'2026-10-22T13:38:58.429Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS89',0,0,0,2,'2026-10-25T10:19:24.848Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS86B',0,0,0,2,'2026-10-25T10:19:26.718Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS86',0,0,0,2,'2026-10-25T10:19:27.380Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS77',0,0,0,2,'2026-10-25T10:19:28.045Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS82',0,0,0,2,'2026-10-25T10:19:28.837Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS85',0,0,0,2,'2026-10-25T10:19:29.476Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS76',0,0,0,2,'2026-10-25T10:19:30.269Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS66',0,0,0,2,'2026-10-25T10:19:30.886Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS58',0,0,0,2,'2026-10-25T10:19:32.788Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS54',0,0,0,2,'2026-10-25T10:19:33.571Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS53',0,0,0,2,'2026-10-25T10:19:34.293Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS47',0,0,0,2,'2026-10-25T10:19:34.884Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS11',0,0,0,2,'2026-10-25T10:19:37.348Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS12',0,0,0,2,'2026-10-25T10:19:38.651Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS18',0,0,0,2,'2026-10-25T10:19:39.348Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS22',0,0,0,2,'2026-10-25T10:19:40.148Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS36',0,0,0,2,'2026-10-25T10:19:41.285Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS42',0,0,0,2,'2026-10-25T10:19:42.180Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS44',0,0,0,2,'2026-10-25T10:19:42.809Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS81',5,2,2,2,'2026-10-25T10:28:47.277Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS71',6,2,2,2,'2026-10-25T10:28:47.914Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS45',9,2,1,2,'2026-10-25T10:28:48.548Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.store_equipment(store_code,p6_qty,co2_qty,fs_qty,hc_total,updated_at) values ('DS14',6,1,1,2,'2026-10-25T10:28:50.293Z'::timestamptz) on conflict (store_code) do nothing;
insert into public.equipment_types(code,name_ar,name_en,has_quantity,sort) values
  ('p6','طفايات بودرة 6 كجم','6 kg powder extinguishers',true,1),
  ('co2','طفايات CO2','CO2 extinguishers',true,2),
  ('fs','معدات Fire Search','Fire Search equipment',true,3),
  ('hc','خزائن خراطيم الحريق','Hose cabinets',true,4),
  ('al','نظام إنذار الحريق','Fire alarm system',false,5),
  ('fp','طرمبة الحريق','Fire pump',false,6)
on conflict (code) do nothing;
insert into public.app_settings(key,value) values
  ('app_name_ar','"إدارة السلامة من الحريق"'),('app_name_en','"Fire Safety Management"'),
  ('login_message_ar','"سجّل دخولك باسم المستخدم وكلمة المرور"'),('login_message_en','"Sign in with your username and password"'),
  ('overdue_days','7'),('require_remarks_on_issue','false'),('session_idle_minutes','480'),('week_deadline_dow','6')
on conflict (key) do nothing;
commit;

-- Expected counts after this migration:
--   zones=4 staff=5 stores=66 store_equipment=54 equipment_types=6
-- WARNING: 12 stores have no base quantities: DS23, DS37, DS39, DS46, DS52, DS64, DS72, DS74, DS87, DS_CITYSTARS2, DS_SHOROUK3, DS_TAGAMOA10

-- ===== supabase/migrations/20261120000004_explicit_grants.sql =====
-- Newer Supabase projects do not auto-expose new tables to the API roles.
-- Grant exactly what the app needs; RLS still decides which ROWS each user sees.
grant usage on schema public to authenticated, service_role;

grant select, insert, update on public.zones, public.staff, public.stores, public.store_equipment, public.app_settings to authenticated;
grant select, update on public.equipment_types to authenticated;
grant select on public.inspections, public.issues, public.issue_events, public.audit_logs, public.v_store_status to authenticated;

-- Edge Function (service role) manages login links and writes audit rows
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- anon: nothing except the login-screen settings RPC (granted in 20261120000002)
revoke all on all tables in schema public from anon;

-- ===== supabase/migrations/20261120000005_tech_store_scope.sql =====
-- ═══════════════════════════════════════════════════════════════════
-- Admin option: which stores a technician works on.
--   'assigned' (default) → stores assigned to the technician by name
--   'zone'               → assigned stores + every store in the technician's zone
-- One helper decides access everywhere (RLS + submit_inspection), so UI and API always agree.
-- ═══════════════════════════════════════════════════════════════════
alter table public.app_settings drop constraint if exists app_settings_key_check;
alter table public.app_settings add constraint app_settings_key_check check (key in (
  'app_name_ar','app_name_en','login_message_ar','login_message_en',
  'overdue_days','require_remarks_on_issue','session_idle_minutes','week_deadline_dow','tech_store_scope'));
insert into public.app_settings(key, value) values ('tech_store_scope', '"assigned"') on conflict (key) do nothing;

create or replace function public.can_access_store(p_store text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.stores s
    join public.staff me on me.auth_user_id = auth.uid() and me.active
    where s.store_code = p_store
      and ( me.role = 'admin'
         or s.assigned_tech_id = me.id
         or ( coalesce((select value #>> '{}' from public.app_settings where key = 'tech_store_scope'), 'assigned') = 'zone'
              and me.zone_id is not null and s.zone_id = me.zone_id ) )
  )
$$;

drop policy if exists stores_read on public.stores;
create policy stores_read on public.stores for select to authenticated
  using (public.is_admin() or public.can_access_store(store_code));

drop policy if exists se_read on public.store_equipment;
create policy se_read on public.store_equipment for select to authenticated
  using (public.is_admin() or public.can_access_store(store_code));

drop policy if exists iss_read on public.issues;
create policy iss_read on public.issues for select to authenticated
  using (public.is_admin() or public.can_access_store(store_code));

-- technicians also see inspections of stores they can work on (so "inspected this week"
-- is correct when two technicians share a zone)
drop policy if exists ins_read on public.inspections;
create policy ins_read on public.inspections for select to authenticated
  using (public.is_admin() or tech_id = public.current_staff_id() or public.can_access_store(store_code));

create or replace function public.submit_inspection(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me public.staff; st public.stores; base public.store_equipment; z public.zones;
  v_client uuid := (p->>'client_id')::uuid;
  v_today date := public.cairo_today();
  v_week  date := public.week_start_of(public.cairo_today());
  v_existing public.inspections;
  v_override boolean := coalesce((p->>'override')::boolean, false);
  act jsonb; r public.inspections; v_issues jsonb := '[]'::jsonb;
  req_rmk boolean := coalesce((public.setting('require_remarks_on_issue','false'::jsonb))::text::boolean, false);
  seq int := 0; it jsonb; eqc text; g int; d int; m int; q int;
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

  select * into st from public.stores where store_code = p->>'store_code';
  if st.store_code is null or not st.active then raise exception 'STORE_NOT_FOUND'; end if;
  if not public.can_access_store(st.store_code) then raise exception 'STORE_NOT_ASSIGNED'; end if;

  select * into base from public.store_equipment where store_code = st.store_code;
  if base.store_code is null then raise exception 'NO_BASE_QUANTITIES'; end if;
  select * into z from public.zones where id = st.zone_id;

  if exists (select 1 from public.inspections where store_code = st.store_code and week_start = v_week) then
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
  r.week_start := v_week; r.inspection_date := v_today; r.submitted_at := now();
  r.store_name_snapshot := st.name; r.zone_snapshot := coalesce(z.code,''); r.tech_name_snapshot := me.full_name;
  r.inspection_code := 'INS-' || to_char(v_today,'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,6));

  if coalesce((act->>'p6')::boolean,true) then
    r.p6_qty := base.p6_qty; r.p6_good := (p->'p6'->>'good')::int; r.p6_dmg := (p->'p6'->>'dmg')::int; r.p6_miss := (p->'p6'->>'miss')::int;
    r.p6_status := case when r.p6_dmg + r.p6_miss > 0 then 'issue' else 'ok' end; r.p6_rmk := nullif(trim(p->'p6'->>'rmk'),'');
  end if;
  if coalesce((act->>'co2')::boolean,true) then
    r.co2_qty := base.co2_qty; r.co2_good := (p->'co2'->>'good')::int; r.co2_dmg := (p->'co2'->>'dmg')::int; r.co2_miss := (p->'co2'->>'miss')::int;
    r.co2_status := case when r.co2_dmg + r.co2_miss > 0 then 'issue' else 'ok' end; r.co2_rmk := nullif(trim(p->'co2'->>'rmk'),'');
  end if;
  if coalesce((act->>'fs')::boolean,true) then
    r.fs_qty := base.fs_qty; r.fs_good := (p->'fs'->>'good')::int; r.fs_dmg := (p->'fs'->>'dmg')::int; r.fs_miss := (p->'fs'->>'miss')::int;
    r.fs_status := case when r.fs_dmg + r.fs_miss > 0 then 'issue' else 'ok' end; r.fs_rmk := nullif(trim(p->'fs'->>'rmk'),'');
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
    r.al_system := p->'al'->>'system'; r.al_battery := p->'al'->>'battery'; r.al_detectors := p->'al'->>'detectors';
    r.al_mcp := p->'al'->>'mcp'; r.al_sounders := p->'al'->>'sounders';
    if r.al_system is null or r.al_battery is null or r.al_detectors is null or r.al_mcp is null or r.al_sounders is null then raise exception 'MISSING_FIELD:al'; end if;
    r.al_status := case when r.al_system = 'fault' or r.al_battery <> 'good' or r.al_detectors <> 'good' or r.al_mcp <> 'good' or r.al_sounders <> 'working' then 'issue' else 'ok' end;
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

  r.general_remarks := nullif(trim(p->>'general_remarks'),'');
  r.overall_status := case when 'issue' in (r.p6_status, r.co2_status, r.fs_status, r.hc_status, r.al_status, r.fp_status) then 'warn' else 'ok' end;
  r.duplicate_override := v_override; r.override_reason := case when v_override then trim(p->>'override_reason') end;
  r.created_by := auth.uid();

  if req_rmk then
    if (r.p6_status='issue' and r.p6_rmk is null) or (r.co2_status='issue' and r.co2_rmk is null) or (r.fs_status='issue' and r.fs_rmk is null)
       or (r.hc_status='issue' and r.hc_rmk is null) or (r.al_status='issue' and r.al_rmk is null) or (r.fp_status='issue' and r.fp_rmk is null) then
      raise exception 'REMARKS_REQUIRED';
    end if;
  end if;

  insert into public.inspections select r.*;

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
      case when r.al_status='issue' then jsonb_build_object('eq','al','prio', case when r.al_system='fault' then 'critical' else 'high' end,
        'txt', concat_ws(' · ', 'النظام: '||public.ar_value(r.al_system), 'البطارية: '||public.ar_value(r.al_battery), 'الكواشف: '||public.ar_value(r.al_detectors), 'MCP: '||public.ar_value(r.al_mcp), 'الإنذار الصوتي: '||public.ar_value(r.al_sounders), r.al_rmk)) end,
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

  return jsonb_build_object('id', r.id, 'code', r.inspection_code, 'overall', r.overall_status, 'issues', v_issues, 'replayed', false);
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.public_settings() to anon, authenticated;
grant execute on function public.can_access_store(text), public.submit_inspection(jsonb) to authenticated;

-- ===== supabase/migrations/20261121000006_phone_login.sql =====
-- ═══════════════════════════════════════════════════════════════════
-- Sign in with mobile number (+ password).
-- The number is the one saved on the user's staff record (Users page).
-- No SMS provider is needed: the password is still checked by Supabase Auth.
-- ═══════════════════════════════════════════════════════════════════
create or replace function public.normalize_phone(p text) returns text
language sql immutable set search_path = public as $$
  select case
           when d ~ '^0020(1[0-9]{9})$' then '0' || substr(d, 5)
           when d ~ '^20(1[0-9]{9})$'   then '0' || substr(d, 3)
           when d ~ '^1[0-9]{9}$'       then '0' || d
           else d end
  from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') as d) x
$$;

create index if not exists staff_phone_norm_idx on public.staff (public.normalize_phone(phone)) where phone is not null;

-- Returns the login e-mail for a mobile number. Unknown, inactive or shared numbers get an address
-- that cannot sign in, so the answer looks the same and the password check fails normally.
create or replace function public.login_email(p_identifier text) returns text
language plpgsql stable security definer set search_path = public as $$
declare v text := trim(coalesce(p_identifier, '')); n text; e text; c int;
begin
  if v !~ '^[+0-9 ()-]{8,20}$' then return null; end if;          -- not a phone: the app uses the username
  n := public.normalize_phone(v);
  select count(*), min(u.email) into c, e
    from public.staff s join auth.users u on u.id = s.auth_user_id
   where s.active and s.phone is not null and public.normalize_phone(s.phone) = n;
  if c = 1 then return e; end if;
  return 'nobody-' || md5(n) || '@invalid.local';
end $$;

-- a number may belong to one active person only (checked on save, so existing data is never blocked)
create or replace function public.staff_phone_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.phone is not null and length(public.normalize_phone(new.phone)) > 0
     and (tg_op = 'INSERT' or public.normalize_phone(new.phone) is distinct from public.normalize_phone(old.phone))
     and exists (select 1 from public.staff s where s.id <> new.id and s.active and public.normalize_phone(s.phone) = public.normalize_phone(new.phone)) then
    raise exception 'PHONE_TAKEN';
  end if;
  return new;
end $$;
drop trigger if exists trg_staff_phone on public.staff;
create trigger trg_staff_phone before insert or update of phone on public.staff for each row execute function public.staff_phone_guard();

revoke execute on all functions in schema public from public, anon;
grant execute on function public.public_settings(), public.login_email(text) to anon, authenticated;
grant execute on function public.normalize_phone(text) to authenticated;

-- sign-in texts now mention the mobile number (only if still the original default)
update public.app_settings set value = '"ادخل برقم موبايلك أو اسم المستخدم وكلمة المرور"' where key = 'login_message_ar' and value = '"سجّل دخولك باسم المستخدم وكلمة المرور"';
update public.app_settings set value = '"Sign in with your mobile number or username and password"' where key = 'login_message_en' and value = '"Sign in with your username and password"';

-- ===== supabase/migrations/20261121000007_pin_login.sql =====
-- ═══════════════════════════════════════════════════════════════════
-- PIN sign-in (4–6 digits) as a second way in, next to the password.
--  • PINs are stored only as bcrypt hashes, in a table no app role can read.
--  • 5 wrong PINs → locked 15 minutes; 15 in a row → PIN disabled until the
--    user signs in with the password and sets a new PIN (or an admin resets it).
--  • The check runs only inside the pin-login Edge Function (service role).
-- ═══════════════════════════════════════════════════════════════════
create extension if not exists pgcrypto;

create table if not exists public.staff_pins (
  staff_id     uuid primary key references public.staff(id) on delete cascade,
  pin_hash     text not null,
  failed       int  not null default 0,
  locked_until timestamptz,
  updated_at   timestamptz not null default now()
);
alter table public.staff_pins enable row level security;     -- no policies: invisible to anon/authenticated
revoke all on public.staff_pins from anon, authenticated;
grant all on public.staff_pins to service_role;

create or replace function public.pin_is_weak(p text) returns boolean
language sql immutable set search_path = public as $$
  select p !~ '^[0-9]{4,6}$'
      or p ~ '^(.)\1+$'                                        -- 1111, 000000
      or position(p in '0123456789012345') > 0                -- 1234, 345678, 9012
      or position(p in '9876543210987654') > 0                -- 4321, 987654
$$;

create or replace function public._hash_pin(p text) returns text
language sql volatile set search_path = public, extensions as $$ select crypt(p, gen_salt('bf', 8)) $$;

-- the signed-in user sets / changes their own PIN
create or replace function public.set_my_pin(p_pin text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare me uuid := public.current_staff_id();
begin
  if me is null then raise exception 'NOT_AUTHORIZED'; end if;
  if public.pin_is_weak(p_pin) then raise exception 'WEAK_PIN'; end if;
  insert into public.staff_pins(staff_id, pin_hash, failed, locked_until, updated_at)
  values (me, public._hash_pin(p_pin), 0, null, now())
  on conflict (staff_id) do update set pin_hash = excluded.pin_hash, failed = 0, locked_until = null, updated_at = now();
  insert into public.audit_logs(actor_auth, actor_staff, action, entity, entity_id) values (auth.uid(), me, 'set_pin', 'auth', me::text);
end $$;

create or replace function public.my_pin_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('has_pin', p.staff_id is not null, 'locked', coalesce(p.locked_until > now(), false))
  from (select public.current_staff_id() as me) x left join public.staff_pins p on p.staff_id = x.me
$$;

create or replace function public.clear_my_pin() returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := public.current_staff_id();
begin
  if me is null then raise exception 'NOT_AUTHORIZED'; end if;
  delete from public.staff_pins where staff_id = me;
  insert into public.audit_logs(actor_auth, actor_staff, action, entity, entity_id) values (auth.uid(), me, 'clear_pin', 'auth', me::text);
end $$;

-- admin: set a starting PIN for someone, or remove it (p_pin null)
create or replace function public.admin_set_pin(p_staff uuid, p_pin text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_pin is null then
    delete from public.staff_pins where staff_id = p_staff;
  else
    if public.pin_is_weak(p_pin) then raise exception 'WEAK_PIN'; end if;
    insert into public.staff_pins(staff_id, pin_hash) values (p_staff, public._hash_pin(p_pin))
    on conflict (staff_id) do update set pin_hash = excluded.pin_hash, failed = 0, locked_until = null, updated_at = now();
  end if;
  insert into public.audit_logs(actor_auth, actor_staff, action, entity, entity_id)
  values (auth.uid(), public.current_staff_id(), case when p_pin is null then 'admin_clear_pin' else 'admin_set_pin' end, 'auth', p_staff::text);
end $$;

create or replace function public.admin_pin_list() returns setof uuid
language sql stable security definer set search_path = public as $$
  select staff_id from public.staff_pins where public.is_admin()
$$;

-- service role only: resolve identifier (mobile or username) + check PIN. Returns the login e-mail on success.
create or replace function public.pin_check(p_identifier text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v text := lower(trim(coalesce(p_identifier, ''))); s public.staff; e text; pr public.staff_pins;
begin
  if v ~ '^[+0-9 ()-]{8,20}$' then
    if (select count(*) from public.staff st where st.active and st.phone is not null
          and public.normalize_phone(st.phone) = public.normalize_phone(v)) = 1 then
      select st.* into s from public.staff st where st.active and st.auth_user_id is not null and st.phone is not null
        and public.normalize_phone(st.phone) = public.normalize_phone(v);
    end if;
  else
    select st.* into s from public.staff st where st.active and st.auth_user_id is not null and st.username = v;
  end if;
  if s.id is null then perform crypt(coalesce(p_pin,''), gen_salt('bf', 8)); return jsonb_build_object('error','BAD'); end if;

  select * into pr from public.staff_pins where staff_id = s.id for update;
  if pr.staff_id is null then perform crypt(coalesce(p_pin,''), gen_salt('bf', 8)); return jsonb_build_object('error','BAD'); end if;
  if pr.locked_until is not null and pr.locked_until > now() then return jsonb_build_object('error','LOCKED', 'until', pr.locked_until); end if;

  if crypt(coalesce(p_pin,''), pr.pin_hash) = pr.pin_hash then
    update public.staff_pins set failed = 0, locked_until = null where staff_id = s.id;
    select email into e from auth.users where id = s.auth_user_id;
    insert into public.audit_logs(actor_auth, actor_staff, action, entity, entity_id) values (s.auth_user_id, s.id, 'pin_login', 'auth', s.id::text);
    return jsonb_build_object('ok', true, 'email', e);
  end if;

  update public.staff_pins set failed = failed + 1,
    locked_until = case when failed + 1 >= 15 then 'infinity'::timestamptz
                        when (failed + 1) % 5 = 0 then now() + interval '15 minutes' else locked_until end
   where staff_id = s.id;
  insert into public.audit_logs(actor_auth, actor_staff, action, entity, entity_id) values (null, s.id, 'pin_login_failed', 'auth', s.id::text);
  return jsonb_build_object('error','BAD');
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.public_settings(), public.login_email(text) to anon, authenticated;
grant execute on function public.set_my_pin(text), public.my_pin_status(), public.clear_my_pin(),
  public.admin_set_pin(uuid, text), public.admin_pin_list() to authenticated;
revoke execute on function public.pin_check(text, text), public._hash_pin(text) from authenticated;
grant execute on function public.pin_check(text, text) to service_role;

-- ===== supabase/migrations/20261121000008_admin_full_control.sql =====
-- ═══════════════════════════════════════════════════════════════════
-- Admin full control:
--  • stores can be left without a zone (zone edit: add / remove stores)
--  • admins can add NEW equipment types (count or check), assign them to any stores,
--    and they appear in the technician's inspection automatically
--  • admin delete actions for stores, zones, staff, issues, inspections, equipment types
-- ═══════════════════════════════════════════════════════════════════
alter table public.stores alter column zone_id drop not null;

alter table public.equipment_types drop constraint if exists equipment_types_code_check;
alter table public.equipment_types add constraint equipment_types_code_check check (code ~ '^[a-z][a-z0-9_]{1,30}$');
alter table public.equipment_types add column if not exists kind text not null default 'builtin' check (kind in ('builtin','count','check'));
alter table public.equipment_types add column if not exists icon text check (icon is null or icon ~ '^[a-z0-9_]{1,20}$');
alter table public.equipment_types add column if not exists issue_priority public.issue_priority not null default 'medium';
update public.equipment_types set kind = 'builtin' where code in ('p6','co2','fs','hc','al','fp');

-- quantities of custom equipment per store (built-in ones stay in store_equipment)
create table if not exists public.store_items (
  store_code text not null references public.stores(store_code) on update cascade on delete cascade,
  type_code  text not null references public.equipment_types(code) on update cascade on delete cascade,
  qty        int  not null check (qty between 0 and 9999),
  updated_at timestamptz not null default now(),
  primary key (store_code, type_code)
);
create table if not exists public.inspection_items (
  inspection_id uuid not null references public.inspections(id) on delete cascade,
  type_code text not null references public.equipment_types(code) on update cascade,
  kind      text not null check (kind in ('count','check')),
  qty int not null default 0, good int, dmg int, miss int, ok boolean,
  status text not null check (status in ('ok','issue')),
  rmk text check (rmk is null or length(rmk) <= 1000),
  primary key (inspection_id, type_code),
  check (kind <> 'count' or (good + dmg + miss = qty and least(good, dmg, miss) >= 0))
);
alter table public.store_items enable row level security;
alter table public.inspection_items enable row level security;
drop policy if exists si_read on public.store_items;
create policy si_read on public.store_items for select to authenticated using (public.is_admin() or public.can_access_store(store_code));
drop policy if exists si_admin on public.store_items;
create policy si_admin on public.store_items for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists ii_read on public.inspection_items;
create policy ii_read on public.inspection_items for select to authenticated using (
  public.is_admin() or exists (select 1 from public.inspections i where i.id = inspection_id
                                and (i.tech_id = public.current_staff_id() or public.can_access_store(i.store_code))));
grant select, insert, update, delete on public.store_items to authenticated;
grant select on public.inspection_items to authenticated;
grant all on public.store_items, public.inspection_items to service_role;
drop policy if exists eqt_admin_ins on public.equipment_types;
create policy eqt_admin_ins on public.equipment_types for insert to authenticated with check (public.is_admin() and kind in ('count','check'));
grant insert on public.equipment_types to authenticated;
drop trigger if exists trg_touch on public.store_items;
create trigger trg_touch before update on public.store_items for each row execute function public.touch_updated_at();
drop trigger if exists trg_audit on public.store_items;
create trigger trg_audit after insert or update or delete on public.store_items for each row execute function public.audit_row();

create or replace function public.submit_inspection(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me public.staff; st public.stores; base public.store_equipment; z public.zones;
  v_client uuid := (p->>'client_id')::uuid;
  v_today date := public.cairo_today();
  v_week  date := public.week_start_of(public.cairo_today());
  v_existing public.inspections;
  v_override boolean := coalesce((p->>'override')::boolean, false);
  act jsonb; r public.inspections; v_issues jsonb := '[]'::jsonb;
  req_rmk boolean := coalesce((public.setting('require_remarks_on_issue','false'::jsonb))::text::boolean, false);
  seq int := 0; it jsonb; eqc text; g int; d int; m int; q int;
  ct record; v_items jsonb := '[]'::jsonb;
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

  select * into st from public.stores where store_code = p->>'store_code';
  if st.store_code is null or not st.active then raise exception 'STORE_NOT_FOUND'; end if;
  if not public.can_access_store(st.store_code) then raise exception 'STORE_NOT_ASSIGNED'; end if;

  select * into base from public.store_equipment where store_code = st.store_code;
  if base.store_code is null then raise exception 'NO_BASE_QUANTITIES'; end if;
  select * into z from public.zones where id = st.zone_id;

  if exists (select 1 from public.inspections where store_code = st.store_code and week_start = v_week) then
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
  r.week_start := v_week; r.inspection_date := v_today; r.submitted_at := now();
  r.store_name_snapshot := st.name; r.zone_snapshot := coalesce(z.code,''); r.tech_name_snapshot := me.full_name;
  r.inspection_code := 'INS-' || to_char(v_today,'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,6));

  if coalesce((act->>'p6')::boolean,true) then
    r.p6_qty := base.p6_qty; r.p6_good := (p->'p6'->>'good')::int; r.p6_dmg := (p->'p6'->>'dmg')::int; r.p6_miss := (p->'p6'->>'miss')::int;
    r.p6_status := case when r.p6_dmg + r.p6_miss > 0 then 'issue' else 'ok' end; r.p6_rmk := nullif(trim(p->'p6'->>'rmk'),'');
  end if;
  if coalesce((act->>'co2')::boolean,true) then
    r.co2_qty := base.co2_qty; r.co2_good := (p->'co2'->>'good')::int; r.co2_dmg := (p->'co2'->>'dmg')::int; r.co2_miss := (p->'co2'->>'miss')::int;
    r.co2_status := case when r.co2_dmg + r.co2_miss > 0 then 'issue' else 'ok' end; r.co2_rmk := nullif(trim(p->'co2'->>'rmk'),'');
  end if;
  if coalesce((act->>'fs')::boolean,true) then
    r.fs_qty := base.fs_qty; r.fs_good := (p->'fs'->>'good')::int; r.fs_dmg := (p->'fs'->>'dmg')::int; r.fs_miss := (p->'fs'->>'miss')::int;
    r.fs_status := case when r.fs_dmg + r.fs_miss > 0 then 'issue' else 'ok' end; r.fs_rmk := nullif(trim(p->'fs'->>'rmk'),'');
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
    r.al_system := p->'al'->>'system'; r.al_battery := p->'al'->>'battery'; r.al_detectors := p->'al'->>'detectors';
    r.al_mcp := p->'al'->>'mcp'; r.al_sounders := p->'al'->>'sounders';
    if r.al_system is null or r.al_battery is null or r.al_detectors is null or r.al_mcp is null or r.al_sounders is null then raise exception 'MISSING_FIELD:al'; end if;
    r.al_status := case when r.al_system = 'fault' or r.al_battery <> 'good' or r.al_detectors <> 'good' or r.al_mcp <> 'good' or r.al_sounders <> 'working' then 'issue' else 'ok' end;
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
       or (r.hc_status='issue' and r.hc_rmk is null) or (r.al_status='issue' and r.al_rmk is null) or (r.fp_status='issue' and r.fp_rmk is null)
       or exists (select 1 from jsonb_array_elements(v_items) x where x->>'status' = 'issue' and x->>'rmk' is null) then
      raise exception 'REMARKS_REQUIRED';
    end if;
  end if;

  insert into public.inspections select r.*;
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
      case when r.al_status='issue' then jsonb_build_object('eq','al','prio', case when r.al_system='fault' then 'critical' else 'high' end,
        'txt', concat_ws(' · ', 'النظام: '||public.ar_value(r.al_system), 'البطارية: '||public.ar_value(r.al_battery), 'الكواشف: '||public.ar_value(r.al_detectors), 'MCP: '||public.ar_value(r.al_mcp), 'الإنذار الصوتي: '||public.ar_value(r.al_sounders), r.al_rmk)) end,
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
end $$;

-- ── admin delete actions (each one audited by the row triggers) ──
create or replace function public.admin_delete_store(p_code text, p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n_ins int; n_iss int;
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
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
end $$;

create or replace function public.admin_delete_zone(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  update public.stores set zone_id = null where zone_id = p_id;
  update public.staff set zone_id = null where zone_id = p_id;
  delete from public.zones where id = p_id;
end $$;

create or replace function public.admin_delete_issue(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  delete from public.issues where id = p_id;
end $$;

create or replace function public.admin_delete_inspection(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  delete from public.issues where inspection_id = p_id;
  delete from public.inspections where id = p_id;
end $$;

-- staff with inspection history cannot be deleted (history keeps their name); deactivate instead
create or replace function public.admin_staff_can_delete(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() and not exists (select 1 from public.inspections where tech_id = p_id)
$$;

create or replace function public.admin_delete_equipment_type(p_code text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if exists (select 1 from public.equipment_types where code = p_code and kind = 'builtin') then raise exception 'BUILTIN_TYPE'; end if;
  if exists (select 1 from public.inspection_items where type_code = p_code) or exists (select 1 from public.issues where equipment = p_code) then
    raise exception 'HAS_HISTORY';
  end if;
  delete from public.equipment_types where code = p_code;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.public_settings(), public.login_email(text) to anon, authenticated;
grant execute on function public.submit_inspection(jsonb), public.admin_delete_store(text, boolean), public.admin_delete_zone(uuid),
  public.admin_delete_issue(uuid), public.admin_delete_inspection(uuid), public.admin_staff_can_delete(uuid),
  public.admin_delete_equipment_type(text) to authenticated;

-- ===== supabase/migrations/20261121000009_security_hardening.sql =====
-- ═══════════════════════════════════════════════════════════════════
-- Security hardening (security review, 2026-11-21)
--  1. One inspection per store per week is enforced under concurrency with a clear error,
--     and every admin duplicate override gets its own audit row.
--  2. PIN sign-in: unknown accounts lock exactly like real ones, so "LOCKED" no longer
--     reveals which usernames / mobile numbers exist.
--  3. Audit log: rows record where the request came from (IP, user agent) and cannot be
--     changed or deleted by anyone through the API (including the service role).
--  4. Browser-side exports are written to the audit log (admin-only RPC).
--  5. Service-role helper to end every session of a user (password reset / deactivation).
--  6. Dashboard: open-issue KPIs count active stores only.
--  7. Defense in depth: API roles never hold TRUNCATE / TRIGGER / REFERENCES on app tables.
-- Safe to run more than once.
-- NOTE for future migrations: public.submit_inspection is now a thin wrapper; the inspection
-- logic lives in public._submit_inspection_impl. Redefine the IMPL, not the wrapper.
-- ═══════════════════════════════════════════════════════════════════

-- ── 7. no TRUNCATE etc. for API roles (TRUNCATE ignores RLS) ─────────
revoke truncate, trigger, references on all tables in schema public from anon, authenticated;

-- ── 3. audit source + immutability ───────────────────────────────────
create or replace function public.request_source() returns jsonb
language plpgsql stable set search_path = public as $$
declare h jsonb;
begin
  begin h := nullif(current_setting('request.headers', true), '')::jsonb; exception when others then h := null; end;
  if h is null then return null; end if;
  return nullif(jsonb_strip_nulls(jsonb_build_object(
    'ip', nullif(trim(split_part(coalesce(h->>'cf-connecting-ip', h->>'x-real-ip', h->>'x-forwarded-for', ''), ',', 1)), ''),
    'ua', left(h->>'user-agent', 200))), '{}'::jsonb);
end $$;

alter table public.audit_logs add column if not exists source jsonb;
alter table public.audit_logs alter column source set default public.request_source();

create or replace function public.audit_immutable() returns trigger
language plpgsql set search_path = public as $$
begin
  raise exception 'AUDIT_LOG_IMMUTABLE';
end $$;
drop trigger if exists trg_audit_immutable on public.audit_logs;
create trigger trg_audit_immutable before update or delete on public.audit_logs
  for each row execute function public.audit_immutable();
drop trigger if exists trg_audit_no_truncate on public.audit_logs;
create trigger trg_audit_no_truncate before truncate on public.audit_logs
  for each statement execute function public.audit_immutable();

-- ── 4. audited browser-side events (exports) ─────────────────────────
create or replace function public.log_event(p_action text, p_detail jsonb default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_action not in ('export_csv', 'export_backup') then raise exception 'INVALID_ACTION'; end if;
  if p_detail is not null and length(p_detail::text) > 4000 then raise exception 'DETAIL_TOO_LARGE'; end if;
  insert into public.audit_logs(actor_auth, actor_staff, action, entity, entity_id, detail)
  values (auth.uid(), public.current_staff_id(), p_action, 'export', p_detail->>'table', p_detail);
end $$;

-- ── 1. submit_inspection: serialize per store+week, clean duplicate error, audit overrides ──
-- Move the existing implementation aside once (re-runs see the wrapper marker and skip).
do $$
declare src text;
begin
  select p.prosrc into src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'submit_inspection' and pg_get_function_identity_arguments(p.oid) = 'p jsonb';
  if src is not null and position('submit-wrapper-v1' in src) = 0 then
    drop function if exists public._submit_inspection_impl(jsonb);
    alter function public.submit_inspection(jsonb) rename to _submit_inspection_impl;
  end if;
end $$;

create or replace function public.submit_inspection(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
-- submit-wrapper-v1: the real checks are in _submit_inspection_impl
declare
  v_client uuid;
  v_week date := public.week_start_of(public.cairo_today());
  v_store text := p->>'store_code';
  res jsonb; ex public.inspections; c text;
begin
  begin v_client := (p->>'client_id')::uuid; exception when others then raise exception 'CLIENT_ID_REQUIRED'; end;
  -- one submission at a time per store+week (two phones, double taps, retries racing each other)
  if v_store is not null then
    perform pg_advisory_xact_lock(hashtextextended('inspection:' || v_store || ':' || v_week::text, 0));
  end if;
  if v_client is not null then
    perform pg_advisory_xact_lock(hashtextextended('inspection-client:' || v_client::text, 0));
  end if;

  begin
    res := public._submit_inspection_impl(p);
  exception when unique_violation then
    get stacked diagnostics c = constraint_name;
    -- same client_id saved meanwhile → behave like a replay
    select * into ex from public.inspections where client_id = v_client;
    if ex.id is not null then
      if ex.tech_id is distinct from public.current_staff_id() and not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
      return jsonb_build_object('id', ex.id, 'code', ex.inspection_code, 'replayed', true, 'overall', ex.overall_status);
    end if;
    if c = 'inspections_one_per_week' then raise exception 'DUPLICATE_WEEK'; end if;
    raise;
  end;

  if not coalesce((res->>'replayed')::boolean, false) then
    select * into ex from public.inspections where id = (res->>'id')::uuid;
    if ex.duplicate_override then
      insert into public.audit_logs(actor_auth, actor_staff, action, entity, entity_id, detail)
      values (auth.uid(), public.current_staff_id(), 'duplicate_override', 'inspections', ex.inspection_code,
              jsonb_build_object('store_code', ex.store_code, 'week_start', ex.week_start, 'reason', ex.override_reason,
                                 'approved_by', public.current_staff_id(), 'approved_at', now()));
    end if;
  end if;
  return res;
end $$;

-- ── 2. PIN: identical lockout for unknown accounts (no enumeration) ──
create table if not exists public.pin_attempts (
  key          text primary key,               -- md5 of the normalized identifier, never the identifier itself
  failed       int not null default 0,
  locked_until timestamptz,
  updated_at   timestamptz not null default now()
);
alter table public.pin_attempts enable row level security;   -- no policies: invisible to app roles
revoke all on public.pin_attempts from anon, authenticated;
grant all on public.pin_attempts to service_role;

create or replace function public.pin_check(p_identifier text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v text := lower(trim(coalesce(p_identifier, ''))); s public.staff; e text; pr public.staff_pins;
        k text; pa public.pin_attempts; is_phone boolean;
begin
  is_phone := v ~ '^[+0-9 ()-]{8,20}$';
  if is_phone then
    if (select count(*) from public.staff st where st.active and st.phone is not null
          and public.normalize_phone(st.phone) = public.normalize_phone(v)) = 1 then
      select st.* into s from public.staff st where st.active and st.auth_user_id is not null and st.phone is not null
        and public.normalize_phone(st.phone) = public.normalize_phone(v);
    end if;
  else
    select st.* into s from public.staff st where st.active and st.auth_user_id is not null and st.username = v;
  end if;
  if s.id is not null then
    select * into pr from public.staff_pins where staff_id = s.id for update;
  end if;

  if pr.staff_id is null then
    -- no such account (or no PIN): count the attempt exactly like a real one, so the answers match
    perform crypt(coalesce(p_pin,''), gen_salt('bf', 8));
    k := md5('pin:' || case when is_phone then public.normalize_phone(v) else v end);
    insert into public.pin_attempts(key) values (k) on conflict (key) do nothing;
    select * into pa from public.pin_attempts where key = k for update;
    if pa.locked_until is not null and pa.locked_until > now() then return jsonb_build_object('error','LOCKED', 'until', pa.locked_until); end if;
    update public.pin_attempts set failed = failed + 1, updated_at = now(),
      locked_until = case when failed + 1 >= 15 then 'infinity'::timestamptz
                          when (failed + 1) % 5 = 0 then now() + interval '15 minutes' else locked_until end
     where key = k;
    delete from public.pin_attempts where updated_at < now() - interval '30 days' and (locked_until is null or locked_until < now());
    return jsonb_build_object('error','BAD');
  end if;

  if pr.locked_until is not null and pr.locked_until > now() then return jsonb_build_object('error','LOCKED', 'until', pr.locked_until); end if;

  if crypt(coalesce(p_pin,''), pr.pin_hash) = pr.pin_hash then
    update public.staff_pins set failed = 0, locked_until = null where staff_id = s.id;
    select email into e from auth.users where id = s.auth_user_id;
    insert into public.audit_logs(actor_auth, actor_staff, action, entity, entity_id) values (s.auth_user_id, s.id, 'pin_login', 'auth', s.id::text);
    return jsonb_build_object('ok', true, 'email', e);
  end if;

  update public.staff_pins set failed = failed + 1,
    locked_until = case when failed + 1 >= 15 then 'infinity'::timestamptz
                        when (failed + 1) % 5 = 0 then now() + interval '15 minutes' else locked_until end
   where staff_id = s.id;
  insert into public.audit_logs(actor_auth, actor_staff, action, entity, entity_id) values (null, s.id, 'pin_login_failed', 'auth', s.id::text);
  return jsonb_build_object('error','BAD');
end $$;

-- ── 5. end all sessions of a login (service role only; used by the admin-users function) ──
create or replace function public.revoke_user_sessions(p_user uuid) returns int
language plpgsql security definer set search_path = public as $$
declare n int := 0;
begin
  if p_user is null then return 0; end if;
  begin
    if to_regclass('auth.sessions') is not null then
      execute 'delete from auth.sessions where user_id = $1' using p_user;   -- refresh tokens go with their session
      get diagnostics n = row_count;
    end if;
    if to_regclass('auth.refresh_tokens') is not null then
      execute 'update auth.refresh_tokens set revoked = true where user_id = $1::text and not revoked' using p_user;
    end if;
  exception when insufficient_privilege then
    return -1;   -- platform refused: caller reports it; access tokens still expire on their own
  end;
  return n;
end $$;

-- ── 6. dashboard: issue KPIs from active stores only ─────────────────
create or replace function public.dashboard_summary(p_zone uuid default null) returns jsonb
language plpgsql stable security invoker set search_path = public as $$
declare res jsonb; wk date := public.week_start_of(public.cairo_today());
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  with st as (select * from public.v_store_status where active and (p_zone is null or zone_id = p_zone)),
  iss as (select i.* from public.issues i join public.stores s using (store_code) where s.active and (p_zone is null or s.zone_id = p_zone))
  select jsonb_build_object(
    'week_start', wk,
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
        from public.staff sf join st on st.assigned_tech_id = sf.id group by sf.id) q),
    'trend', (select coalesce(jsonb_agg(jsonb_build_object('week_start', w, 'inspections', coalesce(n,0), 'with_issues', coalesce(b,0)) order by w), '[]') from (
        select gs::date w, x.n, x.b from generate_series(wk - 77, wk, interval '7 day') gs
        left join (select i.week_start, count(*) n, count(*) filter (where i.overall_status='warn') b
                   from public.inspections i join public.stores s using (store_code)
                   where p_zone is null or s.zone_id = p_zone group by i.week_start) x on x.week_start = gs::date) q)
  ) into res;
  return res;
end $$;

-- ── privileges ───────────────────────────────────────────────────────
revoke execute on all functions in schema public from public, anon;
grant execute on function public.public_settings(), public.login_email(text) to anon, authenticated;
grant execute on function public.submit_inspection(jsonb), public.log_event(text, jsonb), public.dashboard_summary(uuid) to authenticated;
revoke execute on function public._submit_inspection_impl(jsonb), public.revoke_user_sessions(uuid),
  public.pin_check(text, text), public.audit_immutable(), public.request_source() from authenticated;
grant execute on function public.revoke_user_sessions(uuid), public.pin_check(text, text), public.request_source() to service_role;
-- request_source() is a column default: the role inserting the audit row must be able to run it
grant execute on function public.request_source() to authenticated;

-- ===== supabase/migrations/20261123000010_service_role_normalize_phone.sql =====
-- ═══════════════════════════════════════════════════════════════════
-- Fix: "Create login" failed with LINK_FAILED for staff that have a mobile number.
--
-- staff_phone_norm_idx is an expression index on public.normalize_phone(phone).
-- Whenever a staff row with a phone gets a new index entry (any UPDATE that changes an
-- indexed column such as auth_user_id or username), Postgres evaluates normalize_phone()
-- as the CURRENT role and checks EXECUTE on it. Earlier migrations revoked EXECUTE on all
-- public functions from PUBLIC and granted normalize_phone only to `authenticated`, so the
-- admin-users Edge Function (role service_role) got "permission denied for function
-- normalize_phone" while linking the new login, and the login was rolled back.
-- Safe to run more than once.
-- ═══════════════════════════════════════════════════════════════════
grant execute on function public.normalize_phone(text) to service_role;

-- ===== supabase/migrations/20261212000011_fire_alarm_auto_status_saturday_week.sql =====
-- ═══════════════════════════════════════════════════════════════════
-- 1. Fire alarm audit
--    • The overall alarm status (al_system) is no longer chosen by hand: it is "ok" when every
--      item is healthy and "fault" as soon as one item is not. A client that still sends a
--      contradicting value is rejected (AL_STATUS_MISMATCH).
--    • Every item that is not healthy needs its own comment (ITEM_COMMENT_REQUIRED:<item>).
-- 2. The working week now starts on SATURDAY (Saturday 00:00 → Friday 23:59, Africa/Cairo).
--    Nothing is deleted or rewritten: rows saved under the old Sunday week keep their week_start,
--    and "this week" checks use the inspection date, so they are counted in the right new week.
-- Safe to run more than once. Redefines the IMPL of submit_inspection (see migration 9).
-- ═══════════════════════════════════════════════════════════════════

-- ── week = Saturday → Friday ─────────────────────────────────────────
create or replace function public.week_start_of(d date) returns date
language sql immutable as $$ select d - ((extract(dow from d)::int + 1) % 7) $$;   -- dow: Saturday = 6

alter table public.inspections drop constraint if exists inspections_week_start_check;
alter table public.inspections drop constraint if exists inspections_week_start_dow;
-- 0 = Sunday (weeks saved before this change), 6 = Saturday (from now on)
alter table public.inspections add constraint inspections_week_start_dow check (extract(dow from week_start) in (0, 6));

-- ── per-item comments for the fire alarm ─────────────────────────────
alter table public.inspections add column if not exists al_battery_rmk   text check (al_battery_rmk   is null or length(al_battery_rmk)   <= 1000);
alter table public.inspections add column if not exists al_detectors_rmk text check (al_detectors_rmk is null or length(al_detectors_rmk) <= 1000);
alter table public.inspections add column if not exists al_mcp_rmk       text check (al_mcp_rmk       is null or length(al_mcp_rmk)       <= 1000);
alter table public.inspections add column if not exists al_sounders_rmk  text check (al_sounders_rmk  is null or length(al_sounders_rmk)  <= 1000);

-- the stored overall alarm status can never contradict its items (new rows; old rows are left as they were)
create or replace function public.inspection_alarm_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.al_battery is not null and new.al_system is distinct from
     (case when new.al_battery <> 'good' or new.al_detectors <> 'good' or new.al_mcp <> 'good' or new.al_sounders <> 'working' then 'fault' else 'ok' end) then
    raise exception 'AL_STATUS_MISMATCH';
  end if;
  return new;
end $$;
drop trigger if exists trg_alarm_guard on public.inspections;
create trigger trg_alarm_guard before insert on public.inspections for each row execute function public.inspection_alarm_guard();

create or replace function public._submit_inspection_impl(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me public.staff; st public.stores; base public.store_equipment; z public.zones;
  v_client uuid := (p->>'client_id')::uuid;
  v_today date := public.cairo_today();
  v_week  date := public.week_start_of(public.cairo_today());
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
  r.week_start := v_week; r.inspection_date := v_today; r.submitted_at := now();
  r.store_name_snapshot := st.name; r.zone_snapshot := coalesce(z.code,''); r.tech_name_snapshot := me.full_name;
  r.inspection_code := 'INS-' || to_char(v_today,'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,6));

  if coalesce((act->>'p6')::boolean,true) then
    r.p6_qty := base.p6_qty; r.p6_good := (p->'p6'->>'good')::int; r.p6_dmg := (p->'p6'->>'dmg')::int; r.p6_miss := (p->'p6'->>'miss')::int;
    r.p6_status := case when r.p6_dmg + r.p6_miss > 0 then 'issue' else 'ok' end; r.p6_rmk := nullif(trim(p->'p6'->>'rmk'),'');
  end if;
  if coalesce((act->>'co2')::boolean,true) then
    r.co2_qty := base.co2_qty; r.co2_good := (p->'co2'->>'good')::int; r.co2_dmg := (p->'co2'->>'dmg')::int; r.co2_miss := (p->'co2'->>'miss')::int;
    r.co2_status := case when r.co2_dmg + r.co2_miss > 0 then 'issue' else 'ok' end; r.co2_rmk := nullif(trim(p->'co2'->>'rmk'),'');
  end if;
  if coalesce((act->>'fs')::boolean,true) then
    r.fs_qty := base.fs_qty; r.fs_good := (p->'fs'->>'good')::int; r.fs_dmg := (p->'fs'->>'dmg')::int; r.fs_miss := (p->'fs'->>'miss')::int;
    r.fs_status := case when r.fs_dmg + r.fs_miss > 0 then 'issue' else 'ok' end; r.fs_rmk := nullif(trim(p->'fs'->>'rmk'),'');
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
end $$;


-- ── store status: "done this week" is decided by the inspection date ──
create or replace view public.v_store_status with (security_invoker = true) as
with last as (
  select distinct on (store_code) store_code, inspection_date, week_start, overall_status, inspection_code
  from public.inspections order by store_code, inspection_date desc, submitted_at desc
)
select s.store_code, s.name, s.zone_id, s.assigned_tech_id, s.active, s.flagged,
       l.inspection_date as last_date, l.overall_status as last_overall, l.inspection_code as last_code,
       (se.store_code is not null) as has_base,
       case
         when l.inspection_date >= public.week_start_of(public.cairo_today()) then case when l.overall_status = 'ok' then 'ok' else 'issues' end
         when l.inspection_date is null then 'never'
         when public.cairo_today() - l.inspection_date > coalesce((public.setting('overdue_days','7'::jsonb))::text::int, 7) then 'overdue'
         else 'pending'
       end as status,
       (select count(*) from public.issues i where i.store_code = s.store_code and i.status not in ('resolved','closed')) as open_issues
from public.stores s
left join last l on l.store_code = s.store_code
left join public.store_equipment se on se.store_code = s.store_code;
grant select on public.v_store_status to authenticated;

-- ── dashboard: weekly trend grouped by the Saturday week of the inspection date ──
create or replace function public.dashboard_summary(p_zone uuid default null) returns jsonb
language plpgsql stable security invoker set search_path = public as $$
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
        from public.staff sf join st on st.assigned_tech_id = sf.id group by sf.id) q),
    'trend', (select coalesce(jsonb_agg(jsonb_build_object('week_start', w, 'inspections', coalesce(n,0), 'with_issues', coalesce(b,0)) order by w), '[]') from (
        select gs::date w, x.n, x.b from generate_series(wk - 77, wk, interval '7 day') gs
        left join (select public.week_start_of(i.inspection_date) ws, count(*) n, count(*) filter (where i.overall_status='warn') b
                   from public.inspections i join public.stores s using (store_code)
                   where p_zone is null or s.zone_id = p_zone group by 1) x on x.ws = gs::date) q)
  ) into res;
  return res;
end $$;

-- ── privileges ───────────────────────────────────────────────────────
revoke execute on all functions in schema public from public, anon;
grant execute on function public.public_settings(), public.login_email(text) to anon, authenticated;
grant execute on function public.submit_inspection(jsonb), public.dashboard_summary(uuid), public.week_start_of(date) to authenticated;
revoke execute on function public._submit_inspection_impl(jsonb), public.inspection_alarm_guard() from authenticated;
grant execute on function public.request_source() to authenticated;

-- ===== supabase/migrations/20261212000012_maintenance_roles_enum.sql =====
-- ═══════════════════════════════════════════════════════════════════
-- New roles (own migration: an enum value must be committed before other migrations use it).
--   technician          = Fire Safety Technician (unchanged: weekly fire-safety inspections)
--   branch_manager      = reports refrigeration faults for their own branch
--   refrigeration_tech  = refrigeration audits / repairs in the zones assigned to them
--   ac_tech             = periodic AC maintenance in the zones assigned to them
-- Code that compares with the new values uses role::text, so it also works when every
-- migration runs in one transaction (setup_all.sql in the SQL editor).
-- ═══════════════════════════════════════════════════════════════════
alter type public.app_role add value if not exists 'branch_manager';
alter type public.app_role add value if not exists 'refrigeration_tech';
alter type public.app_role add value if not exists 'ac_tech';

-- ===== supabase/migrations/20261212000013_maintenance_roles_zones_assets.sql =====
-- ═══════════════════════════════════════════════════════════════════
-- Refrigeration & AC maintenance — roles, zone assignments, equipment registry
--  • staff.branch_code: the branch a Branch Manager reports for
--  • zone_technicians: many-to-many technician ↔ zone per discipline
--      refrigeration: 1 or 2 technicians per zone (enforced), ac: any number
--  • assets: permanent identity for every refrigeration unit (RE / FR / WC / WF / Fresh, 1–15
--    per type per branch) and AC unit (AC 1, AC 2 …). Registered by admins only; never deleted
--    once it has history (deactivate instead), so its log survives every reassignment.
--  • can_access_assets(): one rule used by RLS and every RPC
--  • fire-safety access (can_access_store) is limited to admins + fire-safety technicians
-- Safe to run more than once.
-- ═══════════════════════════════════════════════════════════════════

-- ── who am I ─────────────────────────────────────────────────────────
create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role::text from public.staff where auth_user_id = auth.uid() and active limit 1
$$;

-- ── branch manager → branch ──────────────────────────────────────────
alter table public.staff add column if not exists branch_code text references public.stores(store_code) on update cascade on delete set null;
alter table public.staff drop constraint if exists staff_branch_role_chk;
alter table public.staff add constraint staff_branch_role_chk check (branch_code is null or role::text = 'branch_manager');
create index if not exists staff_branch_idx on public.staff(branch_code) where branch_code is not null;

-- ── fire-safety store access: only admins and fire-safety technicians ─
create or replace function public.can_access_store(p_store text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.stores s
    join public.staff me on me.auth_user_id = auth.uid() and me.active
    where s.store_code = p_store
      and me.role::text in ('admin', 'technician')
      and ( me.role::text = 'admin'
         or s.assigned_tech_id = me.id
         or ( coalesce((select value #>> '{}' from public.app_settings where key = 'tech_store_scope'), 'assigned') = 'zone'
              and me.zone_id is not null and s.zone_id = me.zone_id ) )
  )
$$;

-- ── technician ↔ zone assignments ────────────────────────────────────
create table if not exists public.zone_technicians (
  zone_id     uuid not null references public.zones(id) on delete cascade,
  staff_id    uuid not null references public.staff(id) on delete cascade,
  discipline  text not null check (discipline in ('refrigeration', 'ac')),
  assigned_at timestamptz not null default now(),
  assigned_by uuid references public.staff(id) on delete set null,
  primary key (zone_id, staff_id, discipline)
);
create index if not exists zone_techs_staff_idx on public.zone_technicians(staff_id);

create or replace function public.zone_tech_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text; n int;
begin
  select role::text into r from public.staff where id = new.staff_id and active;
  if r is null then raise exception 'STAFF_NOT_FOUND'; end if;
  if (new.discipline = 'refrigeration' and r <> 'refrigeration_tech') or (new.discipline = 'ac' and r <> 'ac_tech') then
    raise exception 'ROLE_MISMATCH';
  end if;
  if new.discipline = 'refrigeration' then
    perform pg_advisory_xact_lock(hashtextextended('zone-tech:' || new.zone_id::text, 0));
    select count(*) into n from public.zone_technicians
     where zone_id = new.zone_id and discipline = 'refrigeration' and staff_id <> new.staff_id;
    if n >= 2 then raise exception 'ZONE_TECH_LIMIT'; end if;
  end if;
  new.assigned_by := coalesce(new.assigned_by, public.current_staff_id());
  return new;
end $$;
drop trigger if exists trg_zone_tech_guard on public.zone_technicians;
create trigger trg_zone_tech_guard before insert or update on public.zone_technicians for each row execute function public.zone_tech_guard();

-- ── equipment registry ───────────────────────────────────────────────
create table if not exists public.assets (
  id         uuid primary key default gen_random_uuid(),
  store_code text not null references public.stores(store_code) on update cascade,   -- no cascade delete: history stays
  category   text not null check (category in ('refrigeration', 'ac')),
  type_code  text not null check (type_code in ('RE', 'FR', 'WC', 'WF', 'FRESH', 'AC')),
  number     int  not null,
  label      text generated always as (
               case when type_code = 'AC' then 'AC ' || number::text
                    when type_code = 'FRESH' then 'Fresh-' || number::text
                    else type_code || '-' || number::text end) stored,
  active     boolean not null default true,
  notes      text check (notes is null or length(notes) <= 500),
  created_at timestamptz not null default now(),
  created_by uuid references public.staff(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint assets_unique_number unique (store_code, type_code, number),
  constraint assets_category_type check ((category = 'ac') = (type_code = 'AC')),
  constraint assets_number_range check (number >= 1 and number <= case when type_code = 'AC' then 99 else 15 end)
);
create index if not exists assets_store_idx on public.assets(store_code, category);

create or replace function public.asset_defaults() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then new.created_by := public.current_staff_id(); end if;
  new.category := case when new.type_code = 'AC' then 'ac' else 'refrigeration' end;
  return new;
end $$;
drop trigger if exists trg_asset_defaults on public.assets;
create trigger trg_asset_defaults before insert or update on public.assets for each row execute function public.asset_defaults();

-- ── the one access rule for maintenance data ─────────────────────────
-- admin: everything · branch manager: own branch · refrigeration / AC technician: stores in
-- zones assigned to them for that discipline.
create or replace function public.can_access_assets(p_store text, p_category text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.staff me
    where me.auth_user_id = auth.uid() and me.active
      and ( me.role::text = 'admin'
         or (me.role::text = 'branch_manager' and me.branch_code is not null and me.branch_code = p_store)
         or (me.role::text = 'refrigeration_tech' and p_category = 'refrigeration'
             and exists (select 1 from public.stores s join public.zone_technicians zt on zt.zone_id = s.zone_id
                          where s.store_code = p_store and zt.staff_id = me.id and zt.discipline = 'refrigeration'))
         or (me.role::text = 'ac_tech' and p_category = 'ac'
             and exists (select 1 from public.stores s join public.zone_technicians zt on zt.zone_id = s.zone_id
                          where s.store_code = p_store and zt.staff_id = me.id and zt.discipline = 'ac')) )
  )
$$;

-- stores a maintenance user may see (names / zone of their branches)
create or replace function public.can_see_store_maint(p_store text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_access_assets(p_store, 'refrigeration') or public.can_access_assets(p_store, 'ac')
$$;

-- ── RLS ──────────────────────────────────────────────────────────────
alter table public.zone_technicians enable row level security;
alter table public.assets enable row level security;

drop policy if exists zt_read on public.zone_technicians;
create policy zt_read on public.zone_technicians for select to authenticated
  using (public.is_admin() or staff_id = public.current_staff_id());
drop policy if exists zt_admin on public.zone_technicians;
create policy zt_admin on public.zone_technicians for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists assets_read on public.assets;
create policy assets_read on public.assets for select to authenticated using (public.can_access_assets(store_code, category));
drop policy if exists assets_admin_ins on public.assets;
create policy assets_admin_ins on public.assets for insert to authenticated with check (public.is_admin());
drop policy if exists assets_admin_upd on public.assets;
create policy assets_admin_upd on public.assets for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- maintenance users see the stores they serve (fire-safety access is unchanged)
drop policy if exists stores_read_maint on public.stores;
create policy stores_read_maint on public.stores for select to authenticated using (public.can_see_store_maint(store_code));

grant select, insert, update, delete on public.zone_technicians to authenticated;
grant select, insert, update on public.assets to authenticated;
grant all on public.zone_technicians, public.assets to service_role;

-- history: every assignment / registry change is in the audit log
do $$ declare t text; begin
  foreach t in array array['zone_technicians', 'assets'] loop
    execute format('drop trigger if exists trg_audit on public.%I', t);
    execute format('create trigger trg_audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t);
  end loop;
end $$;
drop trigger if exists trg_touch on public.assets;
create trigger trg_touch before update on public.assets for each row execute function public.touch_updated_at();

-- ── admin: delete equipment only while it has no history ─────────────
create or replace function public.admin_delete_asset(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  -- later migrations add history tables; any row referencing the asset blocks deletion (FK restrict)
  begin
    delete from public.assets where id = p_id;
  exception when foreign_key_violation then raise exception 'HAS_HISTORY';
  end;
  if not found then raise exception 'ASSET_NOT_FOUND'; end if;
end $$;

-- ── stores with registered equipment are not deleted (equipment history would go) ──
create or replace function public.admin_delete_store(p_code text, p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n_ins int; n_iss int;
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if exists (select 1 from public.assets where store_code = p_code) then raise exception 'HAS_ASSETS'; end if;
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
end $$;

-- ── privileges ───────────────────────────────────────────────────────
revoke execute on all functions in schema public from public, anon;
grant execute on function public.public_settings(), public.login_email(text) to anon, authenticated;
grant execute on function public.my_role(), public.can_access_store(text), public.can_access_assets(text, text), public.can_see_store_maint(text),
  public.admin_delete_asset(uuid), public.admin_delete_store(text, boolean) to authenticated;
revoke execute on function public.zone_tech_guard(), public.asset_defaults() from authenticated;
grant execute on function public.request_source() to authenticated;

-- ===== supabase/migrations/20261212000014_refrigeration_faults_history.sql =====
-- ═══════════════════════════════════════════════════════════════════
-- Refrigeration faults, repairs, photos, notifications, equipment history
--  • asset_faults: a branch manager reports a fault on a registered unit (comment + photo)
--  • asset_fault_events: every status change / note on a fault (who, when) — never overwritten
--  • asset_maintenance: repair actions (corrective) and periodic maintenance (AC, later) —
--    separate records, all pointing at the same permanent asset id
--  • asset_photos: every photo, linked to its record; files live in the private Storage bucket
--    "maintenance" under <store_code>/<asset_id>/<file>
--  • notifications: persistent inbox per user (new fault → zone technicians + admins;
--    status change → reporter + admins)
--  • asset_history(): the whole life of one unit with analytics
-- Nothing here is ever deleted by the app: no DELETE grants, FKs are RESTRICT.
-- Safe to run more than once.
-- ═══════════════════════════════════════════════════════════════════

-- ── tables ───────────────────────────────────────────────────────────
create table if not exists public.asset_faults (
  id            uuid primary key default gen_random_uuid(),
  fault_code    text not null unique,
  client_id     uuid not null unique,                         -- idempotent retries from the phone
  asset_id      uuid not null references public.assets(id),
  store_code    text not null references public.stores(store_code) on update cascade,   -- where the unit was when reported
  zone_id       uuid references public.zones(id) on delete set null,
  asset_label   text not null,
  type_code     text not null,
  description   text not null check (length(trim(description)) between 1 and 2000),
  status        text not null default 'open' check (status in ('open', 'in_progress', 'resolved')),
  reported_by   uuid references public.staff(id) on delete set null,
  reporter_name text not null,
  reported_at   timestamptz not null default now(),
  resolved_at   timestamptz,
  resolved_by   uuid references public.staff(id) on delete set null,
  resolution_notes text check (resolution_notes is null or length(resolution_notes) <= 2000),
  updated_at    timestamptz not null default now(),
  check (status <> 'resolved' or (resolved_at is not null and length(trim(coalesce(resolution_notes, ''))) > 0))
);
create index if not exists asset_faults_asset_idx on public.asset_faults(asset_id, reported_at desc);
create index if not exists asset_faults_status_idx on public.asset_faults(status, reported_at desc);
create index if not exists asset_faults_store_idx on public.asset_faults(store_code);

create table if not exists public.asset_fault_events (
  id          bigserial primary key,
  fault_id    uuid not null references public.asset_faults(id),
  kind        text not null check (kind in ('reported', 'status', 'note')),
  from_status text,
  to_status   text,
  note        text check (note is null or length(note) <= 2000),
  actor_id    uuid references public.staff(id) on delete set null,
  actor_name  text not null,
  actor_role  text not null,
  at          timestamptz not null default now()
);
create index if not exists asset_fault_events_fault_idx on public.asset_fault_events(fault_id, at);

create table if not exists public.asset_maintenance (
  id             uuid primary key default gen_random_uuid(),
  client_id      uuid not null unique,
  asset_id       uuid not null references public.assets(id),
  store_code     text not null references public.stores(store_code) on update cascade,
  kind           text not null check (kind in ('corrective', 'periodic')),
  fault_id       uuid references public.asset_faults(id),
  notes          text check (notes is null or length(notes) <= 2000),
  performed_by   uuid references public.staff(id) on delete set null,
  performer_name text not null,
  performed_at   timestamptz not null default now(),
  check (kind <> 'corrective' or length(trim(coalesce(notes, ''))) > 0)
);
create index if not exists asset_maint_asset_idx on public.asset_maintenance(asset_id, performed_at desc);
create index if not exists asset_maint_staff_idx on public.asset_maintenance(performed_by, performed_at desc);

create table if not exists public.asset_photos (
  id          uuid primary key default gen_random_uuid(),
  path        text not null unique,
  asset_id    uuid not null references public.assets(id),
  record_kind text not null check (record_kind in ('fault', 'maintenance', 'audit')),
  record_id   uuid not null,
  slot        text not null default 'main' check (slot ~ '^[a-z_]{1,20}$'),
  uploaded_by uuid references public.staff(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists asset_photos_record_idx on public.asset_photos(record_kind, record_id);
create index if not exists asset_photos_asset_idx on public.asset_photos(asset_id);

create table if not exists public.notifications (
  id           bigserial primary key,
  recipient_id uuid not null references public.staff(id) on delete cascade,
  kind         text not null check (kind in ('fault_new', 'fault_status')),
  title        text not null,
  body         text not null,
  fault_id     uuid references public.asset_faults(id),
  asset_id     uuid references public.assets(id),
  store_code   text,
  created_at   timestamptz not null default now(),
  read_at      timestamptz
);
create index if not exists notifications_inbox_idx on public.notifications(recipient_id, created_at desc);

-- ── access ───────────────────────────────────────────────────────────
-- a record is visible to whoever may see the unit now, or the branch it was reported at
create or replace function public.can_access_asset_id(p_asset uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.assets a where a.id = p_asset and public.can_access_assets(a.store_code, a.category))
$$;

alter table public.asset_faults enable row level security;
alter table public.asset_fault_events enable row level security;
alter table public.asset_maintenance enable row level security;
alter table public.asset_photos enable row level security;
alter table public.notifications enable row level security;

drop policy if exists af_read on public.asset_faults;
create policy af_read on public.asset_faults for select to authenticated
  using (public.can_access_assets(store_code, 'refrigeration') or public.can_access_asset_id(asset_id));
drop policy if exists afe_read on public.asset_fault_events;
create policy afe_read on public.asset_fault_events for select to authenticated
  using (exists (select 1 from public.asset_faults f where f.id = fault_id
                  and (public.can_access_assets(f.store_code, 'refrigeration') or public.can_access_asset_id(f.asset_id))));
drop policy if exists am_read on public.asset_maintenance;
create policy am_read on public.asset_maintenance for select to authenticated using (public.can_access_asset_id(asset_id));
drop policy if exists ap_read on public.asset_photos;
create policy ap_read on public.asset_photos for select to authenticated using (public.can_access_asset_id(asset_id));
drop policy if exists notif_read on public.notifications;
create policy notif_read on public.notifications for select to authenticated using (recipient_id = public.current_staff_id());

-- reads only; every write goes through the functions below
grant select on public.asset_faults, public.asset_fault_events, public.asset_maintenance, public.asset_photos, public.notifications to authenticated;
revoke insert, update, delete on public.asset_faults, public.asset_fault_events, public.asset_maintenance, public.asset_photos, public.notifications from authenticated;
grant all on public.asset_faults, public.asset_fault_events, public.asset_maintenance, public.asset_photos, public.notifications to service_role;
grant usage, select on all sequences in schema public to service_role;

do $$ declare t text; begin
  foreach t in array array['asset_faults', 'asset_maintenance'] loop
    execute format('drop trigger if exists trg_audit on public.%I', t);
    execute format('create trigger trg_audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t);
  end loop;
end $$;
drop trigger if exists trg_touch on public.asset_faults;
create trigger trg_touch before update on public.asset_faults for each row execute function public.touch_updated_at();

-- ── photo storage (private bucket) ───────────────────────────────────
-- upload: <store_code>/<asset_id>/<file> for a unit the user may access (path must match the unit's branch)
create or replace function public.can_upload_asset_photo(p_name text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare a public.assets; v_id uuid;
begin
  if p_name !~ '^[A-Za-z0-9_-]{1,30}/[0-9a-f-]{36}/[A-Za-z0-9_.-]{1,80}$' then return false; end if;
  begin v_id := split_part(p_name, '/', 2)::uuid; exception when others then return false; end;
  select * into a from public.assets where id = v_id;
  return a.id is not null and a.active and a.store_code = split_part(p_name, '/', 1)
     and public.can_access_assets(a.store_code, a.category) and public.my_role() <> 'technician';
end $$;
-- view: a linked photo follows the unit's access; an unlinked one only by its uploader (just uploaded)
create or replace function public.can_view_asset_photo(p_name text, p_owner text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.asset_photos p where p.path = p_name and public.can_access_asset_id(p.asset_id))
      or (p_owner = auth.uid()::text and not exists (select 1 from public.asset_photos p where p.path = p_name))
$$;

do $$
begin
  if to_regclass('storage.objects') is null then return; end if;
  insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
  values ('maintenance', 'maintenance', false, 8388608, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
  execute 'drop policy if exists maint_photo_insert on storage.objects';
  execute $p$create policy maint_photo_insert on storage.objects for insert to authenticated
           with check (bucket_id = 'maintenance' and public.can_upload_asset_photo(name))$p$;
  execute 'drop policy if exists maint_photo_select on storage.objects';
  execute $p$create policy maint_photo_select on storage.objects for select to authenticated
           using (bucket_id = 'maintenance' and public.can_view_asset_photo(name, coalesce(owner_id, owner::text)))$p$;
  -- the uploader may remove a file that was never attached to a record (failed submission)
  execute 'drop policy if exists maint_photo_delete on storage.objects';
  execute $p$create policy maint_photo_delete on storage.objects for delete to authenticated
           using (bucket_id = 'maintenance' and coalesce(owner_id, owner::text) = auth.uid()::text
                  and not exists (select 1 from public.asset_photos p where p.path = name))$p$;
end $$;

-- attach uploaded photos to a record (inside the submitting function)
create or replace function public._attach_photos(p_paths jsonb, p_asset public.assets, p_kind text, p_record uuid, p_slot text, p_by uuid) returns int
language plpgsql security definer set search_path = public as $$
declare v text; n int := 0;
begin
  for v in select jsonb_array_elements_text(coalesce(p_paths, '[]'::jsonb)) loop
    if split_part(v, '/', 1) <> p_asset.store_code or split_part(v, '/', 2) <> p_asset.id::text
       or v !~ '^[A-Za-z0-9_-]{1,30}/[0-9a-f-]{36}/[A-Za-z0-9_.-]{1,80}$' then
      raise exception 'INVALID_PHOTO';
    end if;
    if to_regclass('storage.objects') is not null then
      if not exists (select 1 from storage.objects o where o.bucket_id = 'maintenance' and o.name = v) then raise exception 'PHOTO_NOT_UPLOADED'; end if;
    end if;
    insert into public.asset_photos(path, asset_id, record_kind, record_id, slot, uploaded_by) values (v, p_asset.id, p_kind, p_record, p_slot, p_by);
    n := n + 1;
  end loop;
  return n;
end $$;

-- ── notifications ────────────────────────────────────────────────────
create or replace function public._notify(p_recipients uuid[], p_kind text, p_title text, p_body text, f public.asset_faults) returns void
language sql security definer set search_path = public as $$
  insert into public.notifications(recipient_id, kind, title, body, fault_id, asset_id, store_code)
  select distinct r, p_kind, p_title, p_body, f.id, f.asset_id, f.store_code from unnest(p_recipients) r
   where r is not null and r is distinct from public.current_staff_id()
$$;

-- ── report a fault (branch manager; admin may too) ───────────────────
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
  if a.id is null or not a.active or a.category <> 'refrigeration' then raise exception 'ASSET_NOT_FOUND'; end if;
  if not public.can_access_assets(a.store_code, a.category) then raise exception 'NOT_AUTHORIZED'; end if;
  if length(v_desc) = 0 then raise exception 'DESCRIPTION_REQUIRED'; end if;
  if length(v_desc) > 2000 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  n := jsonb_array_length(coalesce(p->'photos', '[]'::jsonb));
  if n < 1 then raise exception 'PHOTO_REQUIRED'; end if;
  if n > 4 then raise exception 'TOO_MANY_PHOTOS'; end if;

  select * into st from public.stores where store_code = a.store_code;
  select * into z from public.zones where id = st.zone_id;
  insert into public.asset_faults(fault_code, client_id, asset_id, store_code, zone_id, asset_label, type_code, description, reported_by, reporter_name)
  values ('RF-' || to_char(public.cairo_today(), 'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 5)),
          v_client, a.id, a.store_code, st.zone_id, a.label, a.type_code, v_desc, me.id, me.full_name)
  returning * into f;
  perform public._attach_photos(p->'photos', a, 'fault', f.id, 'main', me.id);
  insert into public.asset_fault_events(fault_id, kind, to_status, note, actor_id, actor_name, actor_role)
  values (f.id, 'reported', 'open', v_desc, me.id, me.full_name, me.role::text);

  -- the zone's refrigeration technicians + every active admin
  select array_agg(distinct x) into recips from (
    select zt.staff_id x from public.zone_technicians zt join public.staff s on s.id = zt.staff_id and s.active
     where zt.zone_id = st.zone_id and zt.discipline = 'refrigeration'
    union select id from public.staff where role = 'admin' and active) q;
  perform public._notify(recips, 'fault_new', 'عطل تبريد جديد — ' || st.name || ' · ' || a.label,
    concat_ws(E'\n', 'الفرع: ' || st.name || ' (' || st.store_code || ')', 'الزون: ' || coalesce(z.code, '—'), 'المعدة: ' || a.label,
              'المشكلة: ' || v_desc, 'المُبلّغ: ' || me.full_name, 'الوقت: ' || to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI')), f);
  return jsonb_build_object('id', f.id, 'code', f.fault_code, 'replayed', false, 'notified', coalesce(array_length(recips, 1), 0));
end $$;

-- ── who may work on faults: refrigeration technicians of the zone, admins ──
create or replace function public._can_work_fault(f public.asset_faults) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or (public.my_role() = 'refrigeration_tech'
     and (public.can_access_assets(f.store_code, 'refrigeration') or public.can_access_asset_id(f.asset_id)))
$$;

-- ── change status / add a note ───────────────────────────────────────
create or replace function public.update_fault(p_fault uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare me public.staff; f public.asset_faults; v_note text := nullif(trim(coalesce(p_note, '')), ''); recips uuid[]; st public.stores;
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null then raise exception 'NOT_AUTHORIZED'; end if;
  select * into f from public.asset_faults where id = p_fault for update;
  if f.id is null then raise exception 'FAULT_NOT_FOUND'; end if;
  if not public._can_work_fault(f) then raise exception 'NOT_AUTHORIZED'; end if;
  if v_note is not null and length(v_note) > 2000 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  if p_status is null or p_status = f.status then
    if v_note is null then raise exception 'NOTE_REQUIRED'; end if;
    insert into public.asset_fault_events(fault_id, kind, note, actor_id, actor_name, actor_role) values (f.id, 'note', v_note, me.id, me.full_name, me.role::text);
    return;
  end if;
  if p_status not in ('open', 'in_progress', 'resolved') then raise exception 'INVALID_TRANSITION'; end if;
  if f.status = 'resolved' and not public.is_admin() then raise exception 'INVALID_TRANSITION'; end if;   -- only an admin reopens
  if f.status = 'resolved' and p_status <> 'open' then raise exception 'INVALID_TRANSITION'; end if;
  if p_status = 'resolved' and v_note is null then raise exception 'RESOLUTION_NOTES_REQUIRED'; end if;

  update public.asset_faults set status = p_status,
    resolved_at = case when p_status = 'resolved' then now() else null end,
    resolved_by = case when p_status = 'resolved' then me.id else null end,
    resolution_notes = case when p_status = 'resolved' then v_note else resolution_notes end
   where id = f.id;
  insert into public.asset_fault_events(fault_id, kind, from_status, to_status, note, actor_id, actor_name, actor_role)
  values (f.id, 'status', f.status, p_status, v_note, me.id, me.full_name, me.role::text);

  select * into st from public.stores where store_code = f.store_code;
  select array_agg(distinct x) into recips from (select f.reported_by x union select id from public.staff where role = 'admin' and active) q;
  perform public._notify(recips, 'fault_status', 'تحديث عطل ' || f.asset_label || ' — ' || coalesce(st.name, f.store_code),
    concat_ws(E'\n', 'الحالة: ' || case p_status when 'open' then 'مفتوح' when 'in_progress' then 'جاري الإصلاح' else 'اتحل' end,
              'بواسطة: ' || me.full_name, v_note), f);
end $$;

-- ── record a repair (corrective maintenance) with photos ─────────────
create or replace function public.add_repair(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.staff; a public.assets; f public.asset_faults; m public.asset_maintenance; v_client uuid; v_notes text := trim(coalesce(p->>'notes', ''));
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or me.role::text not in ('refrigeration_tech', 'admin') then raise exception 'NOT_AUTHORIZED'; end if;
  begin v_client := (p->>'client_id')::uuid; exception when others then raise exception 'CLIENT_ID_REQUIRED'; end;
  if v_client is null then raise exception 'CLIENT_ID_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('maint-client:' || v_client::text, 0));
  select * into m from public.asset_maintenance where client_id = v_client;
  if m.id is not null then return jsonb_build_object('id', m.id, 'replayed', true); end if;

  begin select * into f from public.asset_faults where id = nullif(p->>'fault_id', '')::uuid; exception when others then raise exception 'FAULT_NOT_FOUND'; end;
  begin select * into a from public.assets where id = coalesce(f.asset_id, (p->>'asset_id')::uuid); exception when others then raise exception 'ASSET_NOT_FOUND'; end;
  if a.id is null or a.category <> 'refrigeration' then raise exception 'ASSET_NOT_FOUND'; end if;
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

-- ── inbox ────────────────────────────────────────────────────────────
create or replace function public.mark_notifications_read(p_ids bigint[] default null) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.notifications set read_at = now()
   where recipient_id = public.current_staff_id() and read_at is null and (p_ids is null or id = any(p_ids));
  get diagnostics n = row_count;
  return n;
end $$;

-- ── the whole life of one unit ───────────────────────────────────────
create or replace function public.asset_history(p_asset uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a public.assets; res jsonb; gaps numeric; rep int;
begin
  select * into a from public.assets where id = p_asset;
  if a.id is null then raise exception 'ASSET_NOT_FOUND'; end if;
  if not public.can_access_assets(a.store_code, a.category) then raise exception 'NOT_AUTHORIZED'; end if;

  -- days between consecutive faults; a "repeat" is a fault within 30 days of the previous one
  select avg(d), count(*) filter (where d <= 30) into gaps, rep from (
    select extract(epoch from reported_at - lag(reported_at) over (order by reported_at)) / 86400 d from public.asset_faults where asset_id = a.id) x
   where d is not null;

  select jsonb_build_object(
    'asset', to_jsonb(a),
    'store', (select jsonb_build_object('store_code', s.store_code, 'name', s.name, 'zone_code', z.code, 'zone_ar', z.name_ar, 'zone_en', z.name_en)
                from public.stores s left join public.zones z on z.id = s.zone_id where s.store_code = a.store_code),
    'technicians', (select coalesce(jsonb_agg(sf.full_name order by sf.full_name), '[]') from public.stores s
                      join public.zone_technicians zt on zt.zone_id = s.zone_id and zt.discipline = a.category
                      join public.staff sf on sf.id = zt.staff_id where s.store_code = a.store_code),
    'stats', jsonb_build_object(
       'faults', (select count(*) from public.asset_faults where asset_id = a.id),
       'open', (select count(*) from public.asset_faults where asset_id = a.id and status <> 'resolved'),
       'resolved', (select count(*) from public.asset_faults where asset_id = a.id and status = 'resolved'),
       'repeats_30d', coalesce(rep, 0),
       'avg_days_between', round(gaps, 1),
       'avg_resolution_hours', (select round(avg(extract(epoch from resolved_at - reported_at) / 3600)::numeric, 1) from public.asset_faults where asset_id = a.id and status = 'resolved'),
       'last_fault_at', (select max(reported_at) from public.asset_faults where asset_id = a.id),
       'repairs', (select count(*) from public.asset_maintenance where asset_id = a.id and kind = 'corrective'),
       'periodic', (select count(*) from public.asset_maintenance where asset_id = a.id and kind = 'periodic')),
    'faults', (select coalesce(jsonb_agg(jsonb_build_object(
         'id', f.id, 'code', f.fault_code, 'description', f.description, 'status', f.status, 'store_code', f.store_code,
         'reporter', f.reporter_name, 'reported_at', f.reported_at, 'resolved_at', f.resolved_at, 'resolution_notes', f.resolution_notes,
         'photos', (select coalesce(jsonb_agg(p.path order by p.created_at), '[]') from public.asset_photos p where p.record_kind = 'fault' and p.record_id = f.id),
         'events', (select coalesce(jsonb_agg(jsonb_build_object('kind', e.kind, 'from', e.from_status, 'to', e.to_status, 'note', e.note,
                      'actor', e.actor_name, 'role', e.actor_role, 'at', e.at) order by e.at, e.id), '[]') from public.asset_fault_events e where e.fault_id = f.id)
       ) order by f.reported_at desc), '[]') from public.asset_faults f where f.asset_id = a.id),
    'maintenance', (select coalesce(jsonb_agg(jsonb_build_object(
         'id', m.id, 'kind', m.kind, 'fault_id', m.fault_id, 'notes', m.notes, 'by', m.performer_name, 'at', m.performed_at,
         'photos', (select coalesce(jsonb_agg(p.path order by p.created_at), '[]') from public.asset_photos p where p.record_kind = 'maintenance' and p.record_id = m.id)
       ) order by m.performed_at desc), '[]') from public.asset_maintenance m where m.asset_id = a.id)
  ) into res;
  return res;
end $$;

-- ── privileges ───────────────────────────────────────────────────────
revoke execute on all functions in schema public from public, anon;
grant execute on function public.public_settings(), public.login_email(text) to anon, authenticated;
grant execute on function public.can_access_asset_id(uuid), public.can_upload_asset_photo(text), public.can_view_asset_photo(text, text),
  public.report_fault(jsonb), public.update_fault(uuid, text, text), public.add_repair(jsonb), public.mark_notifications_read(bigint[]),
  public.asset_history(uuid) to authenticated;
revoke execute on function public._attach_photos(jsonb, public.assets, text, uuid, text, uuid), public._notify(uuid[], text, text, text, public.asset_faults),
  public._can_work_fault(public.asset_faults) from authenticated;
grant execute on function public.request_source() to authenticated;

-- ===== supabase/migrations/20261212000015_fridge_audit_ac_periodic_plans.sql =====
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
create or replace function public.maintenance_due(p_category text default null) returns table (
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

-- ===== supabase/migrations/20261212000016_weekly_achievement.sql =====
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

-- ===== supabase/migrations/20261212000017_admin_notification_monitor.sql =====
-- Admin control center: the admin can review every in-app notification and whether it was read.
-- Recipients still see only their own (notif_read). Notifications stay read-only to the app;
-- only mark_notifications_read() changes read_at, for the caller's own rows. Safe to run more than once.
drop policy if exists notif_admin_read on public.notifications;
create policy notif_admin_read on public.notifications for select to authenticated using (public.is_admin());

-- delivery overview per recipient (admin only)
create or replace function public.notification_overview(p_days int default 30) returns table (
  recipient_id uuid, recipient_name text, recipient_role text, recipient_active boolean,
  total bigint, unread bigint, unread_over_24h bigint, last_at timestamptz, last_read_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  return query
  select s.id, s.full_name, s.role::text, s.active, count(n.id), count(n.id) filter (where n.read_at is null),
         count(n.id) filter (where n.read_at is null and n.created_at < now() - interval '24 hours'), max(n.created_at), max(n.read_at)
    from public.notifications n join public.staff s on s.id = n.recipient_id
   where n.created_at >= now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 366)))
   group by s.id, s.full_name, s.role, s.active
   order by count(n.id) filter (where n.read_at is null) desc, s.full_name;
end $$;
revoke execute on function public.notification_overview(int) from public, anon;
grant execute on function public.notification_overview(int) to authenticated;

-- ===== supabase/migrations/20261212000018_dashboard_layouts.sql =====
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

-- ===== supabase/migrations/20261212000019_neutral_app_name.sql =====
-- ═══════════════════════════════════════════════════════════════════
-- One platform for every technical area: the default app name is no longer fire-safety only.
-- Only replaces the ORIGINAL seeded defaults (migration 03); a name the admin changed in Settings is kept.
-- Reversible: run the same updates with the two values swapped. Safe to run more than once.
-- ═══════════════════════════════════════════════════════════════════
update public.app_settings set value = '"إدارة الصيانة والسلامة"'::jsonb, updated_at = now()
 where key = 'app_name_ar' and value = '"إدارة السلامة من الحريق"'::jsonb;
update public.app_settings set value = '"Maintenance & Safety"'::jsonb, updated_at = now()
 where key = 'app_name_en' and value = '"Fire Safety Management"'::jsonb;

-- ===== supabase/migrations/20261212000020_zone_refrigeration_limit_setting.sql =====
-- ═══════════════════════════════════════════════════════════════════
-- Refrigeration technicians per zone: no fixed limit in the code.
--  • zones.max_refrigeration_techs: optional maximum set by the admin per zone (NULL = no limit)
--  • zones that exist when this migration is first applied keep today's rule (2) until the admin changes it;
--    zones created later have no limit
--  • the maximum cannot be set below the number of technicians already assigned to the zone
-- Additive and safe to run more than once: the "existing zones = 2" step runs only when the column is created,
-- so a value the admin changed is never reset. Rollback: drop the column and restore zone_tech_guard from 013.
-- ═══════════════════════════════════════════════════════════════════
do $$ begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'zones' and column_name = 'max_refrigeration_techs') then
    alter table public.zones add column max_refrigeration_techs int
      constraint zones_max_rf_chk check (max_refrigeration_techs is null or max_refrigeration_techs between 1 and 50);
    update public.zones set max_refrigeration_techs = 2;
  end if;
end $$;

-- assignment guard: same role checks as before, the limit now comes from the zone
create or replace function public.zone_tech_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text; n int; lim int;
begin
  select role::text into r from public.staff where id = new.staff_id and active;
  if r is null then raise exception 'STAFF_NOT_FOUND'; end if;
  if (new.discipline = 'refrigeration' and r <> 'refrigeration_tech') or (new.discipline = 'ac' and r <> 'ac_tech') then
    raise exception 'ROLE_MISMATCH';
  end if;
  if new.discipline = 'refrigeration' then
    perform pg_advisory_xact_lock(hashtextextended('zone-tech:' || new.zone_id::text, 0));
    select max_refrigeration_techs into lim from public.zones where id = new.zone_id;
    if lim is not null then
      select count(*) into n from public.zone_technicians
       where zone_id = new.zone_id and discipline = 'refrigeration' and staff_id <> new.staff_id;
      if n >= lim then raise exception 'ZONE_TECH_LIMIT'; end if;
    end if;
  end if;
  new.assigned_by := coalesce(new.assigned_by, public.current_staff_id());
  return new;
end $$;

-- the maximum cannot drop below the technicians already in the zone (remove one first)
create or replace function public.zone_limit_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if new.max_refrigeration_techs is not null
     and new.max_refrigeration_techs is distinct from old.max_refrigeration_techs then
    perform pg_advisory_xact_lock(hashtextextended('zone-tech:' || new.id::text, 0));
    select count(*) into n from public.zone_technicians where zone_id = new.id and discipline = 'refrigeration';
    if n > new.max_refrigeration_techs then raise exception 'ZONE_LIMIT_BELOW_CURRENT'; end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_zone_limit_guard on public.zones;
create trigger trg_zone_limit_guard before update of max_refrigeration_techs on public.zones
  for each row execute function public.zone_limit_guard();
revoke execute on function public.zone_limit_guard() from public, anon, authenticated;

-- ===== supabase/migrations/20261212000021_dashboard_by_discipline.sql =====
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

-- ===== supabase/migrations/20261212000022_ac_faults_tech_performance.sql =====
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

-- ===== supabase/migrations/20261212000023_staff_zone_to_zone_technicians.sql =====
-- Migration 23: refrigeration / AC technicians saved with a zone on the staff form get that zone assignment.
--
-- Until now the staff form wrote only staff.zone_id, which only the electrical (fire-safety) technicians use
-- ("all stores of his zone" setting). Refrigeration and AC technicians are scoped by zone_technicians, so a
-- technician created with a zone saw "no zone assigned" and was missing from "Zone technicians".
-- From this version the staff form writes zone_technicians itself (one or more zones). staff.zone_id alone
-- still grants nothing to refrigeration / AC technicians (unchanged rule, tested in SQL file 40).
--
-- This migration only repairs the technicians saved before: for each active refrigeration / AC technician
-- with a staff zone and no assignment there, the (zone, technician, section) row is added. A zone already at
-- its refrigeration limit is skipped with a notice (assign from Equipment → Zone technicians).
-- Additive and safe to run again. No row is deleted or changed.
do $$
declare s record; d text;
begin
  for s in select id, zone_id, role::text r from public.staff
            where active and zone_id is not null and role::text in ('refrigeration_tech', 'ac_tech') loop
    d := case when s.r = 'ac_tech' then 'ac' else 'refrigeration' end;
    continue when exists (select 1 from public.zone_technicians where zone_id = s.zone_id and staff_id = s.id and discipline = d);
    begin
      insert into public.zone_technicians (zone_id, staff_id, discipline) values (s.zone_id, s.id, d);
    exception when others then
      raise notice 'staff % not added to zone % (%): assign from Equipment → Zone technicians', s.id, s.zone_id, sqlerrm;
    end;
  end loop;
end $$;
