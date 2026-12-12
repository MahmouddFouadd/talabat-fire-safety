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
