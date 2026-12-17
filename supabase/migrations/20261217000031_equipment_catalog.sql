-- ═══════════════════════════════════════════════════════════════════
-- Migration 31 — equipment catalog managed by the admin (no code change to add equipment)
-- Owner decision (17 Dec): every department (electrical first, any other too) must be extendable from the admin
-- settings: add / edit / switch off equipment types, file each one under a category or system with sub-categories as
-- deep as needed, register units with their name, number, branch and own data, and keep a separate history per unit.
--
--   • asset_types: one tree per department — kind 'group' (category / system / sub-category) or 'type' (what units are
--     registered as). Built-in types RE, FR, WC, WF, FRESH (refrigeration) and AC (air conditioning) are seeded.
--   • assets: the fixed type / category / number lists are replaced by the catalog: a unit's type must be an active
--     'type'; its department comes from the type; its number from 1 to the type's maximum. New optional unit data:
--     name, brand, model, serial number, install date, free specs (key → value).
--   • a department gets data ('assets') as soon as its first equipment type is added.
--   • faults, repairs, periodic maintenance, audits, plans, photos and history work for any unit department; fault codes
--     and notification titles use the department (e.g. ELE-…, "عطل الكهرباء جديد").
--   • maintenance plans: one per equipment type (so per department and type), days / weeks / months, any type in the
--     catalog; plans can be deleted (audit-logged). Weekly cycles from a start date run on that weekday (e.g. Saturday).
-- Nothing existing changes meaning: refrigeration / AC units, permissions and plans behave exactly as before.
-- Additive except three dropped CHECK constraints that are replaced by stricter catalog checks. Safe to run again.
-- ═══════════════════════════════════════════════════════════════════

-- ── helpers ──────────────────────────────────────────────────────────
create or replace function public._is_unit_dept(p text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.departments where code = p and source = 'assets')
$$;
-- the word used in fault titles: the existing wording for refrigeration / AC, the department's name otherwise
create or replace function public._dept_name(p text) returns text language sql stable security definer set search_path = public as $$
  select case p when 'refrigeration' then 'تبريد' when 'ac' then 'تكييف' else coalesce((select name_ar from public.departments where code = p), p) end
$$;
create or replace function public._fault_prefix(p text) returns text language sql immutable as $$
  select case p when 'ac' then 'AC-' when 'refrigeration' then 'RF-' else upper(left(p, 3)) || '-' end
$$;

-- a department gains data the moment its first equipment type is added (only that path may change the source)
create or replace function public._dept_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare flip boolean := coalesce(current_setting('app.dept_source_flip', true), '') = 'on';
begin
  if tg_op = 'DELETE' then
    if old.builtin then raise exception 'DEPARTMENT_BUILTIN'; end if;
    if exists (select 1 from public.asset_types where department = old.code) then raise exception 'DEPARTMENT_IN_USE'; end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and flip and old.source = 'none' and new.source = 'assets' then new.updated_at := now(); return new; end if;
  if tg_op = 'UPDATE' and old.builtin and (new.code <> old.code or new.source <> old.source or not new.builtin) then raise exception 'DEPARTMENT_BUILTIN'; end if;
  if tg_op = 'INSERT' then new.builtin := false; new.source := 'none'; end if;
  if tg_op = 'UPDATE' and not old.builtin then new.source := old.source; new.builtin := false; end if;
  new.updated_at := now();
  return new;
end $$;

-- ── the catalog ──────────────────────────────────────────────────────
create table if not exists public.asset_types (
  code        text primary key check (code ~ '^[A-Z]{2,10}$'),
  department  text not null references public.departments(code) on update cascade,
  parent_code text references public.asset_types(code) on update cascade,
  kind        text not null default 'type' check (kind in ('group', 'type')),
  name_ar     text not null check (length(trim(name_ar)) between 1 and 80),
  name_en     text not null check (length(trim(name_en)) between 1 and 80),
  max_number  int  not null default 99 check (max_number between 1 and 9999),
  active      boolean not null default true,
  builtin     boolean not null default false,
  sort        int not null default 100,
  updated_at  timestamptz not null default now(),
  check (parent_code is null or parent_code <> code)
);
create index if not exists asset_types_dept_idx on public.asset_types(department, sort);
insert into public.asset_types(code, department, kind, name_ar, name_en, max_number, builtin, sort) values
  ('RE', 'refrigeration', 'type', 'تلاجة تبريد', 'Reach-in fridge', 15, true, 10),
  ('FR', 'refrigeration', 'type', 'تلاجة تجميد', 'Reach-in freezer', 15, true, 20),
  ('WC', 'refrigeration', 'type', 'غرفة تبريد', 'Walk-in cooler', 15, true, 30),
  ('WF', 'refrigeration', 'type', 'غرفة تجميد', 'Walk-in freezer', 15, true, 40),
  ('FRESH', 'refrigeration', 'type', 'غرفة فريش', 'Fresh room', 15, true, 50),
  ('AC', 'ac', 'type', 'تكييف', 'Air conditioner', 99, true, 10)
on conflict (code) do nothing;

alter table public.asset_types enable row level security;
drop policy if exists atype_read on public.asset_types;
create policy atype_read on public.asset_types for select to authenticated using (true);
drop policy if exists atype_admin on public.asset_types;
create policy atype_admin on public.asset_types for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.asset_types to authenticated;   -- RLS: admin only writes
grant all on public.asset_types to service_role;

create or replace function public._atype_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare src text; p public.asset_types; depth int := 0; cur text;
begin
  if tg_op = 'DELETE' then
    if old.builtin then raise exception 'TYPE_BUILTIN'; end if;
    if exists (select 1 from public.asset_types where parent_code = old.code) then raise exception 'TYPE_HAS_CHILDREN'; end if;
    if exists (select 1 from public.assets where type_code = old.code) or exists (select 1 from public.maintenance_plans where type_code = old.code)
       or exists (select 1 from public.asset_faults where type_code = old.code) then raise exception 'TYPE_IN_USE'; end if;
    return old;
  end if;
  if tg_op = 'INSERT' then new.builtin := false; end if;
  if tg_op = 'UPDATE' then
    if new.code <> old.code then raise exception 'TYPE_CODE_FIXED'; end if;
    if old.builtin and (new.department <> old.department or new.kind <> old.kind or not new.builtin) then raise exception 'TYPE_BUILTIN'; end if;
    if new.department <> old.department and exists (select 1 from public.assets where type_code = old.code) then raise exception 'TYPE_IN_USE'; end if;
    if new.kind <> old.kind and (exists (select 1 from public.assets where type_code = old.code) or exists (select 1 from public.asset_types where parent_code = old.code))
      then raise exception 'TYPE_IN_USE'; end if;
    if not old.builtin then new.builtin := false; end if;
  end if;
  select source into src from public.departments where code = new.department;
  if src is null then raise exception 'DEPARTMENT_NOT_FOUND'; end if;
  if src = 'fire' then raise exception 'DEPARTMENT_NOT_FOR_UNITS'; end if;   -- fire safety keeps its own module
  -- the parent is a category of the same department, and the tree has no loop
  if new.parent_code is not null then
    select * into p from public.asset_types where code = new.parent_code;
    if p.code is null or p.kind <> 'group' or p.department <> new.department then raise exception 'INVALID_PARENT'; end if;
    cur := new.parent_code;
    while cur is not null loop
      if cur = new.code then raise exception 'INVALID_PARENT'; end if;
      depth := depth + 1; if depth > 8 then raise exception 'INVALID_PARENT'; end if;
      select parent_code into cur from public.asset_types where code = cur;
    end loop;
  end if;
  if src = 'none' and new.kind = 'type' then
    perform set_config('app.dept_source_flip', 'on', true);
    update public.departments set source = 'assets' where code = new.department;
    perform set_config('app.dept_source_flip', 'off', true);
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists trg_atype_guard on public.asset_types;
create trigger trg_atype_guard before insert or update or delete on public.asset_types for each row execute function public._atype_guard();
drop trigger if exists trg_audit on public.asset_types;
create trigger trg_audit after insert or update or delete on public.asset_types for each row execute function public.audit_row();

-- ── units: the catalog replaces the fixed lists; optional unit data ─────
alter table public.assets drop constraint if exists assets_type_code_check;
alter table public.assets drop constraint if exists assets_category_check;
alter table public.assets drop constraint if exists assets_category_type;
alter table public.assets drop constraint if exists assets_number_range;
alter table public.assets add column if not exists name text;
alter table public.assets add column if not exists brand text;
alter table public.assets add column if not exists model text;
alter table public.assets add column if not exists serial_no text;
alter table public.assets add column if not exists install_date date;
alter table public.assets add column if not exists specs jsonb not null default '{}'::jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'assets_type_fk') then
    alter table public.assets add constraint assets_type_fk foreign key (type_code) references public.asset_types(code) on update cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'assets_category_fk') then
    alter table public.assets add constraint assets_category_fk foreign key (category) references public.departments(code) on update cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'assets_data_chk') then
    alter table public.assets add constraint assets_data_chk check (
      (name is null or length(name) <= 120) and (brand is null or length(brand) <= 80) and (model is null or length(model) <= 80)
      and (serial_no is null or length(serial_no) <= 80) and jsonb_typeof(specs) = 'object' and length(specs::text) <= 4000) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'assets_number_min') then
    alter table public.assets add constraint assets_number_min check (number >= 1) not valid;
  end if;
end $$;

create or replace function public.asset_defaults() returns trigger language plpgsql security definer set search_path = public as $$
declare t public.asset_types;
begin
  if tg_op = 'INSERT' then new.created_by := public.current_staff_id(); end if;
  select * into t from public.asset_types where code = new.type_code;
  if t.code is null or t.kind <> 'type' then raise exception 'INVALID_TYPE' using errcode = '23514'; end if;
  if (tg_op = 'INSERT' or new.type_code is distinct from old.type_code) and not t.active then raise exception 'TYPE_INACTIVE' using errcode = '23514'; end if;
  if (tg_op = 'INSERT' or new.number is distinct from old.number or new.type_code is distinct from old.type_code)
     and (new.number < 1 or new.number > t.max_number) then raise exception 'UNIT_NUMBER_RANGE' using errcode = '23514'; end if;
  new.category := t.department;
  new.name := nullif(trim(coalesce(new.name, '')), ''); new.brand := nullif(trim(coalesce(new.brand, '')), '');
  new.model := nullif(trim(coalesce(new.model, '')), ''); new.serial_no := nullif(trim(coalesce(new.serial_no, '')), '');
  new.specs := coalesce(new.specs, '{}'::jsonb);
  return new;
end $$;

-- audits, templates and manager scopes accept any unit department / catalog type
alter table public.checklist_audits drop constraint if exists checklist_audits_category_check;
alter table public.audit_templates drop constraint if exists audit_templates_discipline_check;
alter table public.audit_templates drop constraint if exists audit_templates_type_codes_check;
create or replace function public._tpl_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.discipline is not null and not public._is_unit_dept(new.discipline) then raise exception 'INVALID_SETTING: discipline'; end if;
  if new.type_codes is not null and exists (select 1 from unnest(new.type_codes) c where not exists (
       select 1 from public.asset_types t where t.code = c and t.kind = 'type' and (new.discipline is null or t.department = new.discipline))) then
    raise exception 'TEMPLATE_TYPE_MISMATCH';
  end if;
  return new;
end $$;
drop trigger if exists trg_tpl_guard on public.audit_templates;
create trigger trg_tpl_guard before insert or update on public.audit_templates for each row execute function public._tpl_guard();

create or replace function public._ms_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.staff where id = new.staff_id and role::text = 'maintenance_manager') then raise exception 'ROLE_MISMATCH'; end if;
  if new.kind = 'discipline' and not public._is_unit_dept(new.value) then raise exception 'INVALID_SETTING: discipline'; end if;
  if new.kind = 'zone' and new.value <> '*' and not exists (select 1 from public.zones where id::text = new.value) then raise exception 'INVALID_SETTING: zone'; end if;
  if new.kind = 'store' and not exists (select 1 from public.stores where store_code = new.value) then raise exception 'STORE_NOT_FOUND'; end if;
  if new.kind = 'tech' and not exists (select 1 from public.staff where id::text = new.value and role::text in ('refrigeration_tech', 'ac_tech')) then
    raise exception 'INVALID_SETTING: tech';
  end if;
  new.created_by := coalesce(new.created_by, public.current_staff_id());
  return new;
end $$;

create or replace function public.can_see_store_maint(p_store text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.departments d where d.source = 'assets' and public.can_access_assets(p_store, d.code))
$$;

-- ── maintenance plans: any catalog type; delete is a logged admin action ──
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'maintenance_plans_type_fk') then
    alter table public.maintenance_plans add constraint maintenance_plans_type_fk foreign key (type_code) references public.asset_types(code) on update cascade;
  end if;
end $$;
create or replace function public.save_maintenance_plan(p jsonb) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if not exists (select 1 from public.asset_types where code = coalesce(p->>'type_code', '') and kind = 'type') then raise exception 'INVALID_SETTING: type_code'; end if;
  insert into public.maintenance_plans(type_code, interval_days, interval_value, interval_unit, active, approved, due_basis, change_effect, anchor_date)
  values (p->>'type_code', 1, (p->>'interval_value')::int, coalesce(p->>'interval_unit', 'day'), coalesce((p->>'active')::boolean, true),
          coalesce((p->>'approved')::boolean, false), coalesce(p->>'due_basis', 'last_service'), coalesce(p->>'change_effect', 'immediate'),
          nullif(p->>'anchor_date', '')::date)
  on conflict (type_code) do update set interval_value = excluded.interval_value, interval_unit = excluded.interval_unit, active = excluded.active,
    approved = excluded.approved, approved_at = case when excluded.approved then clock_timestamp() end, due_basis = excluded.due_basis, change_effect = excluded.change_effect,
    anchor_date = coalesce(excluded.anchor_date, public.maintenance_plans.anchor_date);
exception when check_violation then raise exception 'INVALID_SETTING: plan';
end $$;
create or replace function public.delete_maintenance_plan(p_type text) returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  delete from public.maintenance_plans where type_code = p_type;
  return found;     -- the row (old values) is kept in audit_logs by its audit trigger
end $$;

-- ── existing functions, opened to any unit department (only the department-specific lines change) ──
CREATE OR REPLACE FUNCTION public.report_fault(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  if a.id is null or not a.active or not public._is_unit_dept(a.category) then raise exception 'ASSET_NOT_FOUND'; end if;
  if not public.can_access_assets(a.store_code, a.category) then raise exception 'NOT_AUTHORIZED'; end if;
  if length(v_desc) = 0 then raise exception 'DESCRIPTION_REQUIRED'; end if;
  if length(v_desc) > 2000 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  n := jsonb_array_length(coalesce(p->'photos', '[]'::jsonb));
  if n < 1 then raise exception 'PHOTO_REQUIRED'; end if;
  if n > 4 then raise exception 'TOO_MANY_PHOTOS'; end if;

  select * into st from public.stores where store_code = a.store_code;
  select * into z from public.zones where id = st.zone_id;
  insert into public.asset_faults(fault_code, client_id, asset_id, store_code, zone_id, asset_label, type_code, description, reported_by, reporter_name)
  values (public._fault_prefix(a.category) || to_char(public.cairo_today(), 'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 5)),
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
  perform public._notify(recips, 'fault_new', 'عطل ' || public._dept_name(a.category) || ' جديد — ' || st.name || ' · ' || a.label,
    concat_ws(E'\n', 'الفرع: ' || st.name || ' (' || st.store_code || ')', 'الزون: ' || coalesce(z.code, '—'), 'المعدة: ' || a.label,
              'المشكلة: ' || v_desc, 'المُبلّغ: ' || me.full_name, 'الوقت: ' || to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI')), f);
  return jsonb_build_object('id', f.id, 'code', f.fault_code, 'replayed', false, 'notified', coalesce(array_length(recips, 1), 0));
end $function$;

CREATE OR REPLACE FUNCTION public.save_checklist_audit(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      values (public._fault_prefix(a.category) || to_char(public.cairo_today(), 'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 5)),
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
      perform public._notify(recips, 'fault_new', 'عطل ' || public._dept_name(a.category) || ' من فحص — ' || st.name || ' · ' || a.label,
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
end $function$;

CREATE OR REPLACE FUNCTION public.add_repair(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  if a.id is null or not public._is_unit_dept(a.category) then raise exception 'ASSET_NOT_FOUND'; end if;
  if (me.role::text = 'refrigeration_tech' and a.category <> 'refrigeration') or (me.role::text = 'ac_tech' and a.category <> 'ac') then raise exception 'NOT_AUTHORIZED'; end if;
  if not public.can_access_assets(a.store_code, a.category) then raise exception 'NOT_AUTHORIZED'; end if;
  if f.id is not null and f.status in ('resolved', 'pending_close') then raise exception 'INVALID_TRANSITION'; end if;
  if length(v_notes) = 0 then raise exception 'NOTE_REQUIRED'; end if;
  if length(v_notes) > 2000 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  if jsonb_array_length(coalesce(p->'photos', '[]'::jsonb)) > 4 or jsonb_array_length(coalesce(p->'before_photos', '[]'::jsonb)) > 4 then raise exception 'TOO_MANY_PHOTOS'; end if;

  insert into public.asset_maintenance(client_id, asset_id, store_code, kind, fault_id, notes, performed_by, performer_name)
  values (v_client, a.id, a.store_code, 'corrective', f.id, v_notes, me.id, me.full_name) returning * into m;
  perform public._attach_photos(p->'before_photos', a, 'maintenance', m.id, 'before', me.id);
  perform public._attach_photos(p->'photos', a, 'maintenance', m.id, 'main', me.id);
  if f.id is not null and f.status = 'open' then perform public.update_fault(f.id, 'in_progress', null); end if;
  return jsonb_build_object('id', m.id, 'replayed', false);
end $function$;

CREATE OR REPLACE FUNCTION public.add_periodic_maintenance(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  if a.id is null or not a.active or a.category = 'refrigeration' or not public._is_unit_dept(a.category) or (me.role::text = 'ac_tech' and a.category <> 'ac') then raise exception 'ASSET_NOT_FOUND'; end if;
  if not public.can_access_assets(a.store_code, a.category) then raise exception 'NOT_AUTHORIZED'; end if;
  if length(coalesce(v_notes, '')) > 2000 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  ph := public._photo_count(p->'photos', 1, 4, 'PHOTO_REQUIRED');
  insert into public.asset_maintenance(client_id, asset_id, store_code, kind, notes, performed_by, performer_name)
  values (v_client, a.id, a.store_code, 'periodic', v_notes, me.id, me.full_name) returning * into m;
  perform public._attach_photos(ph, a, 'maintenance', m.id, 'main', me.id);
  return jsonb_build_object('id', m.id, 'replayed', false);
end $function$;

CREATE OR REPLACE FUNCTION public.maintenance_due(p_category text DEFAULT NULL::text)
 RETURNS TABLE(asset_id uuid, store_code text, store_name text, zone_id uuid, category text, type_code text, label text, last_service timestamp with time zone, interval_days integer, due_date date, days_overdue integer, status text, interval_value integer, interval_unit text, plan_source text, due_basis text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with u as (
    select a.id, a.store_code, a.category, a.type_code, a.label, s.name sname, s.zone_id szone,
           greatest(
             case when a.category <> 'refrigeration' then (select max(m.performed_at) from public.asset_maintenance m where m.asset_id = a.id and m.kind = 'periodic')
                  else (select max(x.performed_at) from public.asset_audits x where x.asset_id = a.id) end,
             (select max(coalesce(c.reviewed_at, c.submitted_at)) from public.checklist_audits c where c.asset_id = a.id and c.pm_counted)) last_service,
           o.asset_id is not null as has_override,
           mp.type_code is not null as has_plan, coalesce(mp.approved, false) as approved,
           coalesce(mp.due_basis, 'last_service') basis, mp.anchor_date, mp.change_effect, mp.changed_at,
           mp.prev_interval_value, mp.prev_interval_unit,
           coalesce(o.interval_value, mp.interval_value) iv, coalesce(o.interval_unit, mp.interval_unit) iu
      from public.assets a join public.stores s on s.store_code = a.store_code and s.active
      left join public.maintenance_plans mp on mp.type_code = a.type_code and mp.active
      left join public.asset_plan_overrides o on o.asset_id = a.id and o.active
     where a.active and (p_category is null or a.category = p_category)
       and public.can_access_assets(a.store_code, a.category)),
  e as (   -- interval in force: "from the next cycle" keeps the previous one until the unit is serviced after the change
    select u.*,
           case when not has_override and change_effect = 'next_cycle' and prev_interval_value is not null and changed_at is not null
                     and (last_service is null or last_service < changed_at) then prev_interval_value else iv end ev,
           case when not has_override and change_effect = 'next_cycle' and prev_interval_value is not null and changed_at is not null
                     and (last_service is null or last_service < changed_at) then prev_interval_unit else iu end eu,
           (last_service at time zone 'Africa/Cairo')::date last_day
      from u),
  d as (
    select e.*, (has_override or (has_plan and approved)) usable,
           case when not (has_override or (has_plan and approved)) then null
                when basis = 'schedule' and not has_override then public._next_slot(coalesce(anchor_date, public.cairo_today()), ev, eu, last_day)
                when last_day is null then public.cairo_today()
                else public._add_interval(last_day, ev, eu) end due
      from e)
  select id, store_code, sname, szone, category, type_code, label, last_service,
         case when usable then public._interval_days(ev, eu) end,
         due,
         case when due is null then null else greatest(0, public.cairo_today() - due) end,
         case when not has_plan and not has_override then 'no_plan'
              when not usable then 'unapproved'
              when due < public.cairo_today() then 'overdue'
              when last_day is null and basis <> 'schedule' then 'due'
              when due <= public.cairo_today() + 3 then 'due'
              else 'ok' end,
         case when usable then ev end, case when usable then eu end,
         case when has_override then 'asset' when has_plan then 'type' end, basis
    from d
$function$;

-- audit log: maintenance plans are identified by their equipment type, so each plan has its own change history
CREATE OR REPLACE FUNCTION public.audit_row()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_id text; v_detail jsonb;
begin
  v_id := coalesce(
    to_jsonb(coalesce(new, old))->>'store_code',
    to_jsonb(coalesce(new, old))->>'issue_code',
    to_jsonb(coalesce(new, old))->>'inspection_code',
    to_jsonb(coalesce(new, old))->>'key',
    to_jsonb(coalesce(new, old))->>'code',
    to_jsonb(coalesce(new, old))->>'type_code',          -- maintenance plans: one row per equipment type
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
end $function$;

-- ── grants ───────────────────────────────────────────────────────────
revoke execute on function public._is_unit_dept(text), public._dept_name(text), public._fault_prefix(text), public._atype_guard(), public._tpl_guard(),
  public._dept_guard(), public._ms_guard(), public.asset_defaults() from public, anon, authenticated;
revoke execute on function public.delete_maintenance_plan(text) from public, anon;
grant execute on function public.delete_maintenance_plan(text), public.save_maintenance_plan(jsonb), public.can_see_store_maint(text) to authenticated;
