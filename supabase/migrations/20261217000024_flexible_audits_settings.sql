-- ═══════════════════════════════════════════════════════════════════
-- Migration 24 — flexible checklist audits + central audit settings
--  • audit_templates / audit_template_items: checklists the admin builds (any number, any order),
--    for a section (refrigeration / AC / any) and optionally some unit types. Answer types:
--    pass_fail, number (with optional min / max and unit), text, choice. Per item: required,
--    photo (none / optional / required / on_fail), note required when it fails.
--  • checklist_audits: a technician starts an audit at any time on any unit in their scope
--    (can_access_assets — the same rule as everything else), from a template. The template's items
--    are copied into the audit (snapshot), so editing a template never rewrites old audits.
--    draft → submitted (needs review) → approved | returned → (edited) → submitted …
--    draft → closed (no review needed). Every step is in checklist_audit_events (append-only).
--  • A failed item can open a fault (asset_faults) linked to the audit (asset_faults.source_audit_id):
--    same codes, same notifications as a reported fault, plus the branch manager of the branch.
--  • Notifications: audit_review (admins), audit_returned / audit_approved (the technician).
--  • app_settings: audit_review_mode, audit_allow_drafts, audit_self_review, audit_max_photos;
--    every known setting is validated by a trigger; admin_reset_settings() restores defaults
--    (settings only — no operational data is touched; the change is in the audit log).
-- Additive only: no existing row is changed or removed. Safe to run more than once.
-- ═══════════════════════════════════════════════════════════════════

-- ── templates ────────────────────────────────────────────────────────
create table if not exists public.audit_templates (
  id              uuid primary key default gen_random_uuid(),
  code            text unique check (code is null or code ~ '^[a-z0-9_]{2,40}$'),
  name_ar         text not null check (length(trim(name_ar)) between 1 and 120),
  name_en         text not null check (length(trim(name_en)) between 1 and 120),
  description     text check (description is null or length(description) <= 1000),
  kind            text not null default 'checklist'
                  check (kind in ('general', 'type', 'discipline', 'checklist', 'custom', 'fault_linked', 'scheduled', 'spot')),
  discipline      text check (discipline is null or discipline in ('refrigeration', 'ac')),
  type_codes      text[] check (type_codes is null or type_codes <@ array['RE', 'FR', 'WC', 'WF', 'FRESH', 'AC']),
  requires_review boolean not null default true,
  active          boolean not null default true,
  sort            int not null default 0,
  updated_by      uuid references public.staff(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table if not exists public.audit_template_items (
  id           uuid primary key default gen_random_uuid(),
  template_id  uuid not null references public.audit_templates(id) on delete cascade,
  sort         int not null default 0,
  label_ar     text not null check (length(trim(label_ar)) between 1 and 200),
  label_en     text not null check (length(trim(label_en)) between 1 and 200),
  answer       text not null check (answer in ('pass_fail', 'number', 'text', 'choice')),
  choices      text[] check (choices is null or cardinality(choices) between 2 and 12),
  unit         text check (unit is null or length(unit) <= 20),
  min_value    numeric,
  max_value    numeric,
  required     boolean not null default true,
  photo        text not null default 'optional' check (photo in ('none', 'optional', 'required', 'on_fail')),
  note_on_fail boolean not null default true,
  check (answer <> 'choice' or choices is not null),
  check (min_value is null or max_value is null or min_value <= max_value)
);
create index if not exists audit_template_items_tpl_idx on public.audit_template_items(template_id, sort);

-- ── audits ───────────────────────────────────────────────────────────
create table if not exists public.checklist_audits (
  id               uuid primary key default gen_random_uuid(),
  client_id        uuid not null unique,                          -- idempotent retries from the phone
  audit_code       text not null unique,
  template_id      uuid references public.audit_templates(id) on delete set null,
  template_name_ar text not null,
  template_name_en text not null,
  items            jsonb not null,                                -- snapshot of the template's items
  asset_id         uuid not null references public.assets(id),
  store_code       text not null references public.stores(store_code) on update cascade,
  zone_id          uuid references public.zones(id) on delete set null,
  asset_label      text not null,
  category         text not null check (category in ('refrigeration', 'ac')),
  type_code        text not null,
  kind             text not null default 'spot' check (kind in ('spot', 'scheduled', 'fault_linked')),
  related_fault_id uuid references public.asset_faults(id),
  status           text not null default 'draft' check (status in ('draft', 'submitted', 'returned', 'approved', 'closed')),
  result           text check (result is null or result in ('ok', 'remarks', 'fault')),
  answers          jsonb not null default '[]',
  notes            text check (notes is null or length(notes) <= 2000),
  fault_id         uuid references public.asset_faults(id),
  performed_by     uuid references public.staff(id) on delete set null,
  performer_name   text not null,
  started_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  submitted_at     timestamptz,
  reviewed_by      uuid references public.staff(id) on delete set null,
  reviewer_name    text,
  reviewed_at      timestamptz,
  review_note      text check (review_note is null or length(review_note) <= 2000),
  check (status = 'draft' or submitted_at is not null),
  check (status in ('draft', 'returned') or result is not null)
);
create index if not exists checklist_audits_asset_idx on public.checklist_audits(asset_id, started_at desc);
create index if not exists checklist_audits_status_idx on public.checklist_audits(status, submitted_at desc);
create index if not exists checklist_audits_staff_idx on public.checklist_audits(performed_by, started_at desc);
create index if not exists checklist_audits_store_idx on public.checklist_audits(store_code);

create table if not exists public.checklist_audit_events (
  id          bigserial primary key,
  audit_id    uuid not null references public.checklist_audits(id),
  action      text not null check (action in ('created', 'saved', 'submitted', 'approved', 'returned', 'closed', 'fault_opened')),
  from_status text,
  to_status   text,
  note        text check (note is null or length(note) <= 2000),
  actor_id    uuid references public.staff(id) on delete set null,
  actor_name  text not null,
  actor_role  text not null,
  at          timestamptz not null default now()
);
create index if not exists checklist_audit_events_audit_idx on public.checklist_audit_events(audit_id, at);

-- a fault opened from an audit points back to it
alter table public.asset_faults add column if not exists source_audit_id uuid references public.checklist_audits(id);

-- photos of an audit item: record_kind 'checklist', slot 'q' + item id without dashes
alter table public.asset_photos drop constraint if exists asset_photos_record_kind_check;
alter table public.asset_photos add constraint asset_photos_record_kind_check check (record_kind in ('fault', 'maintenance', 'audit', 'checklist'));
alter table public.asset_photos drop constraint if exists asset_photos_slot_check;
alter table public.asset_photos add constraint asset_photos_slot_check check (slot ~ '^[a-z0-9_]{1,40}$');

-- notifications about audits
alter table public.notifications add column if not exists audit_id uuid references public.checklist_audits(id);
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('fault_new', 'fault_status', 'audit_review', 'audit_returned', 'audit_approved'));

-- ── access ───────────────────────────────────────────────────────────
alter table public.audit_templates enable row level security;
alter table public.audit_template_items enable row level security;
alter table public.checklist_audits enable row level security;
alter table public.checklist_audit_events enable row level security;

drop policy if exists atpl_read on public.audit_templates;
create policy atpl_read on public.audit_templates for select to authenticated using (public.my_role() is not null);
drop policy if exists atpli_read on public.audit_template_items;
create policy atpli_read on public.audit_template_items for select to authenticated using (public.my_role() is not null);
-- an audit is visible to whoever may see the unit now, and always to its own technician
drop policy if exists ca_read on public.checklist_audits;
create policy ca_read on public.checklist_audits for select to authenticated
  using (public.can_access_asset_id(asset_id) or performed_by = public.current_staff_id());
drop policy if exists cae_read on public.checklist_audit_events;
create policy cae_read on public.checklist_audit_events for select to authenticated
  using (exists (select 1 from public.checklist_audits a where a.id = audit_id
                  and (public.can_access_asset_id(a.asset_id) or a.performed_by = public.current_staff_id())));
-- photos of an audit: also visible to the technician who took them (the unit may have moved out of their zone)
drop policy if exists ap_read on public.asset_photos;
create policy ap_read on public.asset_photos for select to authenticated
  using (public.can_access_asset_id(asset_id)
         or (record_kind = 'checklist' and exists (select 1 from public.checklist_audits a where a.id = record_id and a.performed_by = public.current_staff_id())));

-- reads only; every write goes through the functions below
grant select on public.audit_templates, public.audit_template_items, public.checklist_audits, public.checklist_audit_events to authenticated;
revoke insert, update, delete on public.audit_templates, public.audit_template_items, public.checklist_audits, public.checklist_audit_events from authenticated;
grant all on public.audit_templates, public.audit_template_items, public.checklist_audits, public.checklist_audit_events to service_role;
grant usage, select on all sequences in schema public to service_role;

do $$ declare t text; begin
  foreach t in array array['audit_templates', 'audit_template_items', 'checklist_audits'] loop
    execute format('drop trigger if exists trg_audit on public.%I', t);
    execute format('create trigger trg_audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t);
  end loop;
end $$;

-- the audit trail of an audit is append-only, even for the database owner's app code
create or replace function public._cae_immutable() returns trigger language plpgsql as $$
begin raise exception 'AUDIT_LOG_IMMUTABLE'; end $$;
drop trigger if exists trg_cae_immutable on public.checklist_audit_events;
create trigger trg_cae_immutable before update or delete on public.checklist_audit_events for each row execute function public._cae_immutable();

-- ── settings: known keys, validated values, defaults ─────────────────
alter table public.app_settings drop constraint if exists app_settings_key_check;
alter table public.app_settings add constraint app_settings_key_check check (key in (
  'app_name_ar', 'app_name_en', 'login_message_ar', 'login_message_en',
  'overdue_days', 'require_remarks_on_issue', 'session_idle_minutes', 'week_deadline_dow', 'tech_store_scope',
  'audit_review_mode', 'audit_allow_drafts', 'audit_self_review', 'audit_max_photos')) not valid;   -- not valid: keys added by later migrations stay valid when this file is re-run

-- default value of every setting the app knows (used by the reset and as the fallback when a row is missing)
create or replace function public.setting_defaults() returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'app_name_ar', 'إدارة الصيانة والسلامة', 'app_name_en', 'Maintenance & Safety',
    'login_message_ar', 'سجّل دخولك باسم المستخدم وكلمة المرور', 'login_message_en', 'Sign in with your username and password',
    'overdue_days', 7, 'require_remarks_on_issue', false, 'session_idle_minutes', 480, 'week_deadline_dow', 6,
    'tech_store_scope', 'assigned',
    'audit_review_mode', 'template', 'audit_allow_drafts', true, 'audit_self_review', false, 'audit_max_photos', 4)
$$;

-- a wrong value is refused before it is saved, so a setting can never break the app
create or replace function public._settings_validate() returns trigger language plpgsql as $$
declare v jsonb := new.value; t text := jsonb_typeof(new.value);
begin
  case new.key
    when 'app_name_ar', 'app_name_en' then
      if t <> 'string' or length(trim(v #>> '{}')) not between 1 and 200 then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'login_message_ar', 'login_message_en' then
      if t <> 'string' or length(v #>> '{}') > 200 then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'overdue_days' then
      if t <> 'number' or (v #>> '{}')::numeric not between 1 and 60 then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'session_idle_minutes' then
      if t <> 'number' or (v #>> '{}')::numeric not between 5 and 1440 then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'week_deadline_dow' then
      if t <> 'number' or (v #>> '{}')::numeric not between 0 and 6 then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'require_remarks_on_issue', 'audit_allow_drafts', 'audit_self_review' then
      if t <> 'boolean' then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'tech_store_scope' then
      if v #>> '{}' not in ('assigned', 'zone') then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'audit_review_mode' then
      if t <> 'string' or v #>> '{}' not in ('template', 'always', 'never') then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'audit_max_photos' then
      if t <> 'number' or (v #>> '{}')::numeric not in (1, 2, 3, 4, 5, 6, 7, 8, 9, 10) then raise exception 'INVALID_SETTING: %', new.key; end if;
    else null;
  end case;
  return new;
end $$;
drop trigger if exists trg_settings_validate on public.app_settings;
create trigger trg_settings_validate before insert or update on public.app_settings for each row execute function public._settings_validate();

insert into public.app_settings(key, value)
select k, public.setting_defaults()->k from unnest(array['audit_review_mode', 'audit_allow_drafts', 'audit_self_review', 'audit_max_photos']) k
on conflict (key) do nothing;

-- the effective value of a setting (stored value, else the default)
create or replace function public.setting(p_key text) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select value from public.app_settings where key = p_key), public.setting_defaults()->p_key)
$$;

-- admin: put settings back to their defaults (only the given keys; null = every key). Settings only.
create or replace function public.admin_reset_settings(p_keys text[] default null) returns int
language plpgsql security definer set search_path = public as $$
declare k text; n int := 0;
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  for k in select jsonb_object_keys(public.setting_defaults()) loop
    if p_keys is null or k = any(p_keys) then
      insert into public.app_settings(key, value) values (k, public.setting_defaults()->k)
      on conflict (key) do update set value = excluded.value where public.app_settings.value is distinct from excluded.value;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- ── templates: admin builds them in one call (template + all its items) ──
create or replace function public.save_audit_template(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare tpl public.audit_templates; v_id uuid; it jsonb; i int := 0; keep uuid[] := '{}'; v_item uuid; v_types text[]; v_choices text[];
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if jsonb_typeof(p->'items') <> 'array' or jsonb_array_length(p->'items') = 0 then raise exception 'TEMPLATE_ITEMS_REQUIRED'; end if;
  if jsonb_array_length(p->'items') > 60 then raise exception 'TOO_MANY_ITEMS'; end if;
  if length(trim(coalesce(p->>'name_ar', ''))) = 0 or length(trim(coalesce(p->>'name_en', ''))) = 0 then raise exception 'NAME_REQUIRED'; end if;
  if jsonb_typeof(p->'type_codes') = 'array' and jsonb_array_length(p->'type_codes') > 0 then
    select array_agg(x) into v_types from jsonb_array_elements_text(p->'type_codes') x;
  end if;
  begin v_id := nullif(p->>'id', '')::uuid; exception when others then raise exception 'TEMPLATE_NOT_FOUND'; end;
  if v_id is not null then
    update public.audit_templates set name_ar = trim(p->>'name_ar'), name_en = trim(p->>'name_en'), description = nullif(trim(coalesce(p->>'description', '')), ''),
           kind = coalesce(p->>'kind', kind), discipline = nullif(p->>'discipline', ''), type_codes = v_types,
           requires_review = coalesce((p->>'requires_review')::boolean, requires_review), active = coalesce((p->>'active')::boolean, active),
           sort = coalesce((p->>'sort')::int, sort), updated_by = public.current_staff_id(), updated_at = now()
     where id = v_id returning * into tpl;
    if tpl.id is null then raise exception 'TEMPLATE_NOT_FOUND'; end if;
  else
    insert into public.audit_templates(name_ar, name_en, description, kind, discipline, type_codes, requires_review, active, sort, updated_by)
    values (trim(p->>'name_ar'), trim(p->>'name_en'), nullif(trim(coalesce(p->>'description', '')), ''), coalesce(p->>'kind', 'checklist'),
            nullif(p->>'discipline', ''), v_types, coalesce((p->>'requires_review')::boolean, true), coalesce((p->>'active')::boolean, true),
            coalesce((p->>'sort')::int, 0), public.current_staff_id())
    returning * into tpl;
  end if;
  -- a type restriction must fit the section
  if tpl.discipline = 'ac' and tpl.type_codes is not null and not tpl.type_codes <@ array['AC'] then raise exception 'TEMPLATE_TYPE_MISMATCH'; end if;
  if tpl.discipline = 'refrigeration' and tpl.type_codes is not null and 'AC' = any(tpl.type_codes) then raise exception 'TEMPLATE_TYPE_MISMATCH'; end if;

  for it in select * from jsonb_array_elements(p->'items') loop
    i := i + 1;
    if length(trim(coalesce(it->>'label_ar', ''))) = 0 or length(trim(coalesce(it->>'label_en', ''))) = 0 then raise exception 'ITEM_LABEL_REQUIRED'; end if;
    v_choices := null;
    if jsonb_typeof(it->'choices') = 'array' and jsonb_array_length(it->'choices') > 0 then
      select array_agg(trim(x)) into v_choices from jsonb_array_elements_text(it->'choices') x where trim(x) <> '';
    end if;
    begin v_item := nullif(it->>'id', '')::uuid; exception when others then v_item := null; end;
    if v_item is not null and exists (select 1 from public.audit_template_items where id = v_item and template_id = tpl.id) then
      update public.audit_template_items set sort = i, label_ar = trim(it->>'label_ar'), label_en = trim(it->>'label_en'), answer = it->>'answer',
             choices = v_choices, unit = nullif(trim(coalesce(it->>'unit', '')), ''), min_value = nullif(it->>'min_value', '')::numeric,
             max_value = nullif(it->>'max_value', '')::numeric, required = coalesce((it->>'required')::boolean, true),
             photo = coalesce(it->>'photo', 'optional'), note_on_fail = coalesce((it->>'note_on_fail')::boolean, true)
       where id = v_item;
    else
      insert into public.audit_template_items(template_id, sort, label_ar, label_en, answer, choices, unit, min_value, max_value, required, photo, note_on_fail)
      values (tpl.id, i, trim(it->>'label_ar'), trim(it->>'label_en'), it->>'answer', v_choices, nullif(trim(coalesce(it->>'unit', '')), ''),
              nullif(it->>'min_value', '')::numeric, nullif(it->>'max_value', '')::numeric, coalesce((it->>'required')::boolean, true),
              coalesce(it->>'photo', 'optional'), coalesce((it->>'note_on_fail')::boolean, true))
      returning id into v_item;
    end if;
    keep := keep || v_item;
  end loop;
  -- items left out are removed from the template (past audits keep their own copy)
  delete from public.audit_template_items where template_id = tpl.id and id <> all(keep);
  return tpl.id;
end $$;

-- a template that was used is kept for the record (switch it off instead)
create or replace function public.delete_audit_template(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if exists (select 1 from public.checklist_audits where template_id = p_id) then raise exception 'HAS_HISTORY'; end if;
  delete from public.audit_templates where id = p_id;
  if not found then raise exception 'TEMPLATE_NOT_FOUND'; end if;
end $$;

-- ── helpers ──────────────────────────────────────────────────────────
create or replace function public._audit_event(a public.checklist_audits, p_action text, p_from text, p_note text, me public.staff) returns void
language sql security definer set search_path = public as $$
  insert into public.checklist_audit_events(audit_id, action, from_status, to_status, note, actor_id, actor_name, actor_role)
  values (a.id, p_action, p_from, a.status, p_note, me.id, me.full_name, me.role::text)
$$;

create or replace function public._notify_audit(p_recipients uuid[], p_kind text, p_title text, p_body text, a public.checklist_audits) returns void
language sql security definer set search_path = public as $$
  insert into public.notifications(recipient_id, kind, title, body, asset_id, store_code, audit_id)
  select distinct r, p_kind, p_title, p_body, a.asset_id, a.store_code, a.id from unnest(p_recipients) r
   where r is not null and r is distinct from public.current_staff_id()
$$;

-- may this person audit units of this section? (same roles that service the section)
create or replace function public._can_audit_category(p_role text, p_category text) returns boolean language sql immutable as $$
  select p_role = 'admin' or (p_role = 'refrigeration_tech' and p_category = 'refrigeration') or (p_role = 'ac_tech' and p_category = 'ac')
$$;

-- ── start / save / submit an audit ───────────────────────────────────
-- p: client_id, [id], template_id, asset_id, answers [{item_id, value, note, photos[]}], notes,
--    submit (bool), create_fault (bool), fault_description, related_fault_id
create or replace function public.save_checklist_audit(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me public.staff; a public.assets; st public.stores; z public.zones; tpl public.audit_templates; r public.checklist_audits; f public.asset_faults;
  v_client uuid; v_id uuid; v_submit boolean := coalesce((p->>'submit')::boolean, false); v_fault boolean := coalesce((p->>'create_fault')::boolean, false);
  v_items jsonb; v_answers jsonb := '[]'; it jsonb; ans jsonb; v_val text; v_num numeric; v_fail boolean; n_fail int := 0; v_photos jsonb; n_ph int;
  v_from text; v_review boolean; v_mode text; v_maxph int := (public.setting('audit_max_photos') #>> '{}')::int; v_notes text := nullif(trim(coalesce(p->>'notes', '')), '');
  v_desc text; failed text[] := '{}'; recips uuid[]; v_rel uuid; ph text; v_slot text;
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or me.role::text not in ('admin', 'refrigeration_tech', 'ac_tech') then raise exception 'NOT_AUTHORIZED'; end if;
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
  if not public._can_audit_category(me.role::text, a.category) or not public.can_access_assets(a.store_code, a.category) then raise exception 'NOT_AUTHORIZED'; end if;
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
           result = case when n_fail = 0 then 'ok' when v_fault then 'fault' else 'remarks' end,
           submitted_at = now(), reviewed_by = null, reviewer_name = null, reviewed_at = null
     where id = r.id returning * into r;
    perform public._audit_event(r, case when v_review then 'submitted' else 'closed' end, v_from, null, me);

    if v_fault then
      v_desc := coalesce(nullif(trim(coalesce(p->>'fault_description', '')), ''),
                         'من الفحص ' || r.audit_code || ': ' || array_to_string(failed, '، '));
      if length(v_desc) > 2000 then v_desc := left(v_desc, 2000); end if;
      select * into z from public.zones where id = st.zone_id;
      insert into public.asset_faults(fault_code, client_id, asset_id, store_code, zone_id, asset_label, type_code, description, reported_by, reporter_name, source_audit_id)
      values ((case when a.category = 'ac' then 'AC-' else 'RF-' end) || to_char(public.cairo_today(), 'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 5)),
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
        union select id from public.staff where role = 'admin' and active) q;
      perform public._notify(recips, 'fault_new', (case when a.category = 'ac' then 'عطل تكييف من فحص — ' else 'عطل تبريد من فحص — ' end) || st.name || ' · ' || a.label,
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
end $$;

-- ── review: approve or return with a reason ──────────────────────────
create or replace function public.review_checklist_audit(p_id uuid, p_decision text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.staff; r public.checklist_audits; v_note text := nullif(trim(coalesce(p_note, '')), ''); v_from text;
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or me.role::text <> 'admin' then raise exception 'NOT_AUTHORIZED'; end if;
  if p_decision not in ('approve', 'return') then raise exception 'INVALID_TRANSITION'; end if;
  select * into r from public.checklist_audits where id = p_id for update;
  if r.id is null then raise exception 'AUDIT_NOT_FOUND'; end if;
  if r.status <> 'submitted' then raise exception 'INVALID_TRANSITION'; end if;
  if r.performed_by = me.id and not (public.setting('audit_self_review') #>> '{}')::boolean then raise exception 'SELF_REVIEW'; end if;
  if p_decision = 'return' and v_note is null then raise exception 'RETURN_REASON_REQUIRED'; end if;
  if length(coalesce(v_note, '')) > 2000 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  v_from := r.status;
  update public.checklist_audits set status = case when p_decision = 'approve' then 'approved' else 'returned' end,
         reviewed_by = me.id, reviewer_name = me.full_name, reviewed_at = now(), review_note = v_note, updated_at = now()
   where id = r.id returning * into r;
  perform public._audit_event(r, case when p_decision = 'approve' then 'approved' else 'returned' end, v_from, v_note, me);
  perform public._notify_audit(array[r.performed_by], case when p_decision = 'approve' then 'audit_approved' else 'audit_returned' end,
    case when p_decision = 'approve' then 'تم اعتماد الفحص — ' else 'الفحص راجع لك للتعديل — ' end || r.asset_label || ' · ' || r.store_code,
    concat_ws(E'\n', 'الفحص: ' || r.audit_code, 'المراجع: ' || me.full_name, case when v_note is not null then 'الملاحظة: ' || v_note end), r);
  return jsonb_build_object('id', r.id, 'status', r.status);
end $$;

-- ── starter templates (configuration, editable by the admin; no limits invented) ──
do $$
declare v uuid;
begin
  if not exists (select 1 from public.audit_templates where code = 'rf_general') then
    insert into public.audit_templates(code, name_ar, name_en, description, kind, discipline, requires_review, sort)
    values ('rf_general', 'فحص تبريد عام', 'General refrigeration audit', 'نموذج بداية — عدّله من قوالب الفحص.', 'discipline', 'refrigeration', true, 1)
    returning id into v;
    insert into public.audit_template_items(template_id, sort, label_ar, label_en, answer, unit, required, photo, note_on_fail) values
      (v, 1, 'درجة حرارة التشغيل', 'Operating temperature', 'number', '°C', true, 'optional', true),
      (v, 2, 'الكاوتش (جوانات الباب)', 'Door seals', 'pass_fail', null, true, 'on_fail', true),
      (v, 3, 'المكثف والمبخر نظاف', 'Condenser & evaporator clean', 'pass_fail', null, true, 'on_fail', true),
      (v, 4, 'المراوح والصوت والاهتزاز', 'Fans, noise & vibration', 'pass_fail', null, true, 'on_fail', true),
      (v, 5, 'تصريف المياه', 'Drainage', 'pass_fail', null, true, 'on_fail', true),
      (v, 6, 'التوصيلات الكهربائية', 'Electrical connections', 'pass_fail', null, true, 'on_fail', true),
      (v, 7, 'لا يوجد تسريب فريون ظاهر', 'No visible refrigerant leak', 'pass_fail', null, true, 'on_fail', true),
      (v, 8, 'صورة عامة للجهاز', 'General photo of the unit', 'pass_fail', null, true, 'required', true);
  end if;
  if not exists (select 1 from public.audit_templates where code = 'ac_general') then
    insert into public.audit_templates(code, name_ar, name_en, description, kind, discipline, type_codes, requires_review, sort)
    values ('ac_general', 'فحص تكييف عام', 'General AC audit', 'نموذج بداية — عدّله من قوالب الفحص.', 'discipline', 'ac', array['AC'], true, 2)
    returning id into v;
    insert into public.audit_template_items(template_id, sort, label_ar, label_en, answer, unit, required, photo, note_on_fail) values
      (v, 1, 'حرارة هواء الخروج', 'Supply air temperature', 'number', '°C', true, 'optional', true),
      (v, 2, 'حرارة هواء الراجع', 'Return air temperature', 'number', '°C', true, 'optional', true),
      (v, 3, 'الفلاتر', 'Filters', 'pass_fail', null, true, 'on_fail', true),
      (v, 4, 'الكويلات', 'Coils', 'pass_fail', null, true, 'on_fail', true),
      (v, 5, 'تصريف المياه', 'Drainage', 'pass_fail', null, true, 'on_fail', true),
      (v, 6, 'الصوت والاهتزاز', 'Noise & vibration', 'pass_fail', null, true, 'on_fail', true),
      (v, 7, 'التوصيلات الكهربائية', 'Electrical connections', 'pass_fail', null, true, 'on_fail', true),
      (v, 8, 'صورة عامة للجهاز', 'General photo of the unit', 'pass_fail', null, true, 'required', true);
  end if;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.public_settings(), public.login_email(text) to anon, authenticated;
grant execute on function public.save_checklist_audit(jsonb), public.review_checklist_audit(uuid, text, text), public.save_audit_template(jsonb),
  public.delete_audit_template(uuid), public.admin_reset_settings(text[]), public.setting(text), public.setting_defaults() to authenticated;
revoke execute on function public._audit_event(public.checklist_audits, text, text, text, public.staff), public._notify_audit(uuid[], text, text, text, public.checklist_audits),
  public._can_audit_category(text, text), public._settings_validate(), public._cae_immutable() from authenticated;
