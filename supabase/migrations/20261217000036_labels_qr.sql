-- ═══════════════════════════════════════════════════════════════════
-- Migration 36 — QR labels: permissions, saved label templates, server-side label data, QR resolver address
--
-- The QR on a label holds only "<resolver>/u/<unit id>": the unit's permanent id, never its branch, number or name,
-- so a printed label keeps working after the unit is moved or renamed. The resolver address is a setting (admin
-- only), separate from the app's address; the Cloudflare Worker at that address redirects /u/<id> to the app
-- (worker/index.js, APP_URL). Initial value: the production Worker address, verified serving the app.
--
--   labels.print      scoped (department / zone / branch / unit): label_data() returns only units in the scope
--   labels.templates  not scoped: save / archive label templates, through RPCs with a reason (audit log)
-- Nobody gets new access: the built-in roles keep what they had (labels were admin-only); the admin has both.
-- Additive: no existing row is changed or deleted. Safe to run again. Depends only on migration 33.
-- ═══════════════════════════════════════════════════════════════════

-- ── 1. permissions ───────────────────────────────────────────────────
insert into public.permissions(code, category, name_ar, name_en, scoped, grantable, sensitive, sort) values
  ('labels.print', 'equipment', 'طباعة ملصقات QR للمعدات', 'Print equipment QR labels', true, true, false, 16),
  ('labels.templates', 'equipment', 'إدارة قوالب الملصقات', 'Manage label templates', false, true, true, 17)
on conflict (code) do nothing;

-- ── 2. QR resolver address (admin only) ─────────────────────────────
-- its own one-row table: app_settings has a fixed list of keys that an older migration re-creates when the
-- migrations run again, so a new key there would not survive a re-run
create table if not exists public.label_settings (
  id boolean primary key default true check (id),
  -- https + host (+ port) only: no path, no query, no trailing slash — the label adds "/u/<id>"
  resolver_url text not null check (length(resolver_url) <= 200
    and resolver_url ~ '^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:[0-9]{2,5})?$'),
  updated_by uuid references public.staff(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.label_settings(id, resolver_url) values (true, 'https://talabat-maintenan.mafsm1133.workers.dev') on conflict (id) do nothing;
alter table public.label_settings enable row level security;
drop policy if exists label_settings_read on public.label_settings;
create policy label_settings_read on public.label_settings for select to authenticated using (true);
drop policy if exists label_settings_admin on public.label_settings;
create policy label_settings_admin on public.label_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.label_settings from anon, authenticated;
grant select, update (resolver_url) on public.label_settings to authenticated;     -- RLS: the admin only; one row, never deleted
grant all on public.label_settings to service_role;
create or replace function public._label_settings_touch() returns trigger language plpgsql security definer set search_path = public as $$
begin new.updated_at := now(); new.updated_by := public.current_staff_id(); return new; end $$;
drop trigger if exists trg_touch on public.label_settings;
create trigger trg_touch before update on public.label_settings for each row execute function public._label_settings_touch();
drop trigger if exists trg_audit on public.label_settings;
create trigger trg_audit after insert or update or delete on public.label_settings for each row execute function public.audit_row();

-- ── 3. label templates ───────────────────────────────────────────────
create table if not exists public.label_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  spec jsonb not null,
  is_default boolean not null default false,
  active boolean not null default true,
  created_by uuid references public.staff(id) on delete set null,
  updated_by uuid references public.staff(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists label_templates_name_key on public.label_templates(lower(trim(name))) where active;
create unique index if not exists label_templates_default_key on public.label_templates(is_default) where is_default and active;

-- A template (format version 2) must describe a printable sheet. Only genuine limits — no arbitrary minimum or maximum
-- size: positive sizes, the PDF page limit (5080 mm = 200 in), the label grid inside the page minus its margins and the
-- printer's non-printable edge, every visible element inside the label, a square QR that overlaps nothing.
-- Returns the first problem as a code (the app explains it), or null when the template is printable.
-- (QR readability needs the real code size, so the app also checks the module size before saving.)
create or replace function public._label_spec_problem(s jsonb) returns text language plpgsql immutable set search_path = pg_catalog, public as $$
declare pw numeric; ph numeric; mt numeric; mr numeric; mb numeric; ml numeric; pm numeric;
        lw numeric; lh numeric; c numeric; r numeric; gx numeric; gy numeric; pad numeric; bd numeric; rad numeric;
        cw numeric; ch numeric; e jsonb; q jsonb; ids text[] := '{}'; x numeric; y numeric; w numeric; h numeric;
begin
  if jsonb_typeof(s) <> 'object' or s->>'version' is distinct from '2' then return 'version'; end if;
  if jsonb_typeof(s->'page') <> 'object' or jsonb_typeof(s->'label') <> 'object' or jsonb_typeof(s->'elements') <> 'array' then return 'number'; end if;
  begin
    pw := (s#>>'{page,w}')::numeric; ph := (s#>>'{page,h}')::numeric; pm := (s#>>'{page,printer_margin}')::numeric;
    mt := (s#>>'{page,margin,t}')::numeric; mr := (s#>>'{page,margin,r}')::numeric; mb := (s#>>'{page,margin,b}')::numeric; ml := (s#>>'{page,margin,l}')::numeric;
    lw := (s#>>'{label,w}')::numeric; lh := (s#>>'{label,h}')::numeric; c := (s#>>'{label,cols}')::numeric; r := (s#>>'{label,rows}')::numeric;
    gx := (s#>>'{label,gap_x}')::numeric; gy := (s#>>'{label,gap_y}')::numeric; pad := (s#>>'{label,padding}')::numeric;
    bd := (s#>>'{label,border_mm}')::numeric; rad := (s#>>'{label,radius_mm}')::numeric;
  exception when others then return 'number'; end;
  if num_nulls(pw, ph, pm, mt, mr, mb, ml, lw, lh, c, r, gx, gy, pad, bd, rad) > 0 then return 'number'; end if;
  if coalesce(s#>>'{page,preset}', '') not in ('A4', 'A5', 'A6', 'Letter', 'custom') or coalesce(s#>>'{page,orientation}', '') not in ('portrait', 'landscape')
     or coalesce(s#>>'{label,style}', '') not in ('plate', 'plain') or coalesce(s->>'dir', '') not in ('ltr', 'rtl') or coalesce(s->>'lang', '') not in ('en', 'ar') then
    return 'enum';
  end if;
  if pw <= 0 or ph <= 0 or lw <= 0 or lh <= 0 then return 'size_positive'; end if;
  if pw > 5080 or ph > 5080 then return 'page_too_large'; end if;
  if c < 1 or r < 1 or c <> trunc(c) or r <> trunc(r) then return 'grid'; end if;
  if least(gx, gy, pad, bd, rad, mt, mr, mb, ml, pm) < 0 then return 'negative'; end if;
  if greatest(ml, pm) + c * lw + (c - 1) * gx + greatest(mr, pm) > pw + 0.01 then return 'fit_w'; end if;
  if greatest(mt, pm) + r * lh + (r - 1) * gy + greatest(mb, pm) > ph + 0.01 then return 'fit_h'; end if;
  cw := lw - 2 * pad; ch := lh - 2 * pad;
  if cw <= 0 or ch <= 0 then return 'padding'; end if;
  for e in select * from jsonb_array_elements(s->'elements') loop
    if coalesce(e->>'id', '') not in ('qr', 'logo', 'title', 'store_code', 'store_name', 'name', 'type', 'number', 'label', 'department') or e->>'id' = any(ids) then
      return 'element';
    end if;
    ids := ids || (e->>'id');
    if jsonb_typeof(e->'show') <> 'boolean' then return 'element'; end if;
    begin x := (e->>'x')::numeric; y := (e->>'y')::numeric; w := (e->>'w')::numeric; h := (e->>'h')::numeric;
    exception when others then return 'number:' || (e->>'id'); end;
    if num_nulls(x, y, w, h) > 0 then return 'number:' || (e->>'id'); end if;
    if coalesce(e->>'align_h', 'start') not in ('start', 'center', 'end') or coalesce(e->>'align_v', 'top') not in ('top', 'middle', 'bottom') then return 'enum'; end if;
    continue when not (e->>'show')::boolean;
    if w <= 0 or h <= 0 or x < 0 or y < 0 then return 'element_size:' || (e->>'id'); end if;
    if x + w > cw + 0.01 or y + h > ch + 0.01 then return 'element_outside:' || (e->>'id'); end if;
    if e->>'id' not in ('qr', 'logo') and coalesce((e->>'size_pt')::numeric, 0) <= 0 then return 'font:' || (e->>'id'); end if;
  end loop;
  select e2 into q from jsonb_array_elements(s->'elements') e2 where e2->>'id' = 'qr' and (e2->>'show')::boolean limit 1;
  if q is not null then
    if abs((q->>'w')::numeric - (q->>'h')::numeric) > 0.01 then return 'qr_square'; end if;
    for e in select * from jsonb_array_elements(s->'elements') loop
      continue when e->>'id' = 'qr' or not (e->>'show')::boolean;
      if (e->>'x')::numeric < (q->>'x')::numeric + (q->>'w')::numeric - 0.01 and (q->>'x')::numeric < (e->>'x')::numeric + (e->>'w')::numeric - 0.01
         and (e->>'y')::numeric < (q->>'y')::numeric + (q->>'h')::numeric - 0.01 and (q->>'y')::numeric < (e->>'y')::numeric + (e->>'h')::numeric - 0.01 then
        return 'qr_overlap:' || (e->>'id');
      end if;
    end loop;
  end if;
  return null;
end $$;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'label_templates_spec_check') then
    alter table public.label_templates add constraint label_templates_spec_check check (public._label_spec_problem(spec) is null);
  end if;
end $$;

alter table public.label_templates enable row level security;
drop policy if exists label_tpl_read on public.label_templates;
create policy label_tpl_read on public.label_templates for select to authenticated
  using (public.has_perm('labels.print') or public.has_perm('labels.templates'));
revoke all on public.label_templates from anon, authenticated;
grant select on public.label_templates to authenticated;            -- writes only through the RPCs below
grant all on public.label_templates to service_role;
drop trigger if exists trg_audit on public.label_templates;
create trigger trg_audit after insert or update or delete on public.label_templates for each row execute function public.audit_row();

-- the built-in template: the steel plates of the branches (A4, 2 × 3, logo, QR bottom-right) — added once; never rewritten
insert into public.label_templates(name, spec, is_default)
select 'لوحة معدنية (A4)', $j${
  "version": 2,
  "page": {"preset": "A4", "orientation": "portrait", "w": 210, "h": 297, "margin": {"t": 10, "r": 10, "b": 10, "l": 10}, "printer_margin": 4},
  "label": {"w": 92, "h": 69, "cols": 2, "rows": 3, "gap_x": 6, "gap_y": 6, "padding": 3, "border_mm": 0.8, "radius_mm": 3, "style": "plate"},
  "dir": "ltr", "lang": "en",
  "elements": [
    {"id": "title", "show": true, "x": 2, "y": 2, "w": 82, "h": 18, "size_pt": 28, "bold": true, "align_h": "start", "align_v": "top"},
    {"id": "logo", "show": true, "x": 2, "y": 47, "w": 34, "h": 12, "align_h": "start", "align_v": "bottom"},
    {"id": "qr", "show": true, "x": 56, "y": 33, "w": 28, "h": 28, "align_h": "start", "align_v": "top"},
    {"id": "store_code", "show": false, "x": 2, "y": 22, "w": 40, "h": 3, "size_pt": 9, "align_h": "start", "align_v": "top"},
    {"id": "store_name", "show": false, "x": 2, "y": 25, "w": 40, "h": 3, "size_pt": 9, "align_h": "start", "align_v": "top"},
    {"id": "name", "show": false, "x": 2, "y": 28, "w": 40, "h": 3, "size_pt": 9, "align_h": "start", "align_v": "top"},
    {"id": "type", "show": false, "x": 2, "y": 31, "w": 40, "h": 3, "size_pt": 9, "align_h": "start", "align_v": "top"},
    {"id": "number", "show": false, "x": 2, "y": 34, "w": 40, "h": 3, "size_pt": 9, "align_h": "start", "align_v": "top"},
    {"id": "label", "show": false, "x": 2, "y": 37, "w": 40, "h": 3, "size_pt": 9, "align_h": "start", "align_v": "top"},
    {"id": "department", "show": false, "x": 2, "y": 40, "w": 40, "h": 3, "size_pt": 9, "align_h": "start", "align_v": "top"}
  ]}$j$::jsonb, true
 where not exists (select 1 from public.label_templates);

-- default template per department (optional; otherwise the general default) — chosen by "labels.templates"
create table if not exists public.label_defaults (
  department text primary key references public.departments(code) on update cascade on delete cascade,
  template_id uuid not null references public.label_templates(id),
  updated_by uuid references public.staff(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.label_defaults enable row level security;
drop policy if exists label_defaults_read on public.label_defaults;
create policy label_defaults_read on public.label_defaults for select to authenticated
  using (public.has_perm('labels.print') or public.has_perm('labels.templates'));
revoke all on public.label_defaults from anon, authenticated;
grant select on public.label_defaults to authenticated;
grant all on public.label_defaults to service_role;
drop trigger if exists trg_audit on public.label_defaults;
create trigger trg_audit after insert or update or delete on public.label_defaults for each row execute function public.audit_row();

-- default template per equipment category or type (a node of the catalog tree, migration 31). A unit takes the default
-- of its type, else of the nearest category above it, else of its department, else the general default.
create table if not exists public.label_type_defaults (
  type_code text primary key references public.asset_types(code) on update cascade on delete cascade,
  template_id uuid not null references public.label_templates(id),
  updated_by uuid references public.staff(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.label_type_defaults enable row level security;
drop policy if exists label_type_defaults_read on public.label_type_defaults;
create policy label_type_defaults_read on public.label_type_defaults for select to authenticated
  using (public.has_perm('labels.print') or public.has_perm('labels.templates'));
revoke all on public.label_type_defaults from anon, authenticated;
grant select on public.label_type_defaults to authenticated;
grant all on public.label_type_defaults to service_role;
drop trigger if exists trg_audit on public.label_type_defaults;
create trigger trg_audit after insert or update or delete on public.label_type_defaults for each row execute function public.audit_row();

-- ── 4. RPCs ──────────────────────────────────────────────────────────
-- save (create / update) a template: "labels.templates" (the admin always), with a reason for the audit log
create or replace function public.save_label_template(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare me public.staff; v_id uuid; v_reason text := trim(coalesce(p->>'reason', '')); v_name text := trim(coalesce(p->>'name', '')); v_problem text;
        v_default boolean := coalesce((p->>'is_default')::boolean, false);
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or not public._gate(me.role::text = 'admin', 'labels.templates') then raise exception 'NOT_AUTHORIZED'; end if;
  if length(v_reason) < 3 then raise exception 'REASON_REQUIRED'; end if;
  if length(v_name) not between 1 and 80 then raise exception 'INVALID_SETTING: name'; end if;
  v_problem := public._label_spec_problem(p->'spec');
  if v_problem is not null then raise exception 'INVALID_LABEL_SPEC: %', v_problem; end if;
  perform set_config('app.change_reason', left(v_reason, 300), true);
  perform pg_advisory_xact_lock(hashtextextended('label-templates', 0));
  begin v_id := nullif(p->>'id', '')::uuid; exception when others then raise exception 'TEMPLATE_NOT_FOUND'; end;
  if exists (select 1 from public.label_templates where active and lower(trim(name)) = lower(v_name) and id is distinct from v_id) then raise exception 'TEMPLATE_NAME_TAKEN'; end if;
  if v_default then update public.label_templates set is_default = false, updated_by = me.id, updated_at = now() where is_default and id is distinct from v_id; end if;
  if v_id is null then
    insert into public.label_templates(name, spec, is_default, created_by, updated_by) values (v_name, p->'spec', v_default, me.id, me.id) returning id into v_id;
  else
    update public.label_templates set name = v_name, spec = p->'spec', is_default = v_default, updated_by = me.id, updated_at = now()
     where id = v_id and active;
    if not found then raise exception 'TEMPLATE_NOT_FOUND'; end if;
  end if;
  return v_id;
end $$;

-- archive a template (kept for the history, hidden from the list); the built-in default can be archived too once another is default
create or replace function public.archive_label_template(p jsonb) returns void language plpgsql security definer set search_path = public as $$
declare me public.staff; v_id uuid; v_reason text := trim(coalesce(p->>'reason', ''));
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or not public._gate(me.role::text = 'admin', 'labels.templates') then raise exception 'NOT_AUTHORIZED'; end if;
  if length(v_reason) < 3 then raise exception 'REASON_REQUIRED'; end if;
  begin v_id := (p->>'id')::uuid; exception when others then raise exception 'TEMPLATE_NOT_FOUND'; end;
  perform set_config('app.change_reason', left(v_reason, 300), true);
  if exists (select 1 from public.label_templates where id = v_id and active and is_default)
     or exists (select 1 from public.label_defaults where template_id = v_id)
     or exists (select 1 from public.label_type_defaults where template_id = v_id) then raise exception 'TEMPLATE_IS_DEFAULT'; end if;
  update public.label_templates set active = false, updated_by = me.id, updated_at = now() where id = v_id and active;
  if not found then raise exception 'TEMPLATE_NOT_FOUND'; end if;
end $$;

-- default template of a department or of an equipment category / type ("labels.templates"; reason required;
-- p = {department | type_code, template_id, reason}; null template = back to the next default up)
create or replace function public.set_label_default(p jsonb) returns void language plpgsql security definer set search_path = public as $$
declare me public.staff; v_reason text := trim(coalesce(p->>'reason', '')); v_tpl uuid; v_dept text := nullif(p->>'department', ''); v_type text := nullif(p->>'type_code', '');
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or not public._gate(me.role::text = 'admin', 'labels.templates') then raise exception 'NOT_AUTHORIZED'; end if;
  if length(v_reason) < 3 then raise exception 'REASON_REQUIRED'; end if;
  if (v_dept is null) = (v_type is null) then raise exception 'INVALID_SETTING: target'; end if;
  if v_dept is not null and not exists (select 1 from public.departments where code = v_dept) then raise exception 'INVALID_SETTING: department'; end if;
  if v_type is not null and not exists (select 1 from public.asset_types where code = v_type) then raise exception 'INVALID_SETTING: type'; end if;
  begin v_tpl := nullif(p->>'template_id', '')::uuid; exception when others then raise exception 'TEMPLATE_NOT_FOUND'; end;
  perform set_config('app.change_reason', left(v_reason, 300), true);
  if v_tpl is null then
    delete from public.label_defaults where department = v_dept;
    delete from public.label_type_defaults where type_code = v_type;
    return;
  end if;
  if not exists (select 1 from public.label_templates where id = v_tpl and active) then raise exception 'TEMPLATE_NOT_FOUND'; end if;
  if v_dept is not null then
    insert into public.label_defaults(department, template_id, updated_by) values (v_dept, v_tpl, me.id)
    on conflict (department) do update set template_id = excluded.template_id, updated_by = excluded.updated_by, updated_at = now();
  else
    insert into public.label_type_defaults(type_code, template_id, updated_by) values (v_type, v_tpl, me.id)
    on conflict (type_code) do update set template_id = excluded.template_id, updated_by = excluded.updated_by, updated_at = now();
  end if;
end $$;

-- what a label shows, for the units the caller may label: "labels.print" in scope for each unit (DENY wins);
-- units outside the scope are left out, never an error that reveals them. Plus the resolver address for the QR.
create or replace function public.label_data(p_store text default null, p_asset_ids uuid[] default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me public.staff; res jsonb;
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or not public._gate(me.role::text = 'admin', 'labels.print') then raise exception 'NOT_AUTHORIZED'; end if;
  if p_store is null and coalesce(cardinality(p_asset_ids), 0) = 0 then raise exception 'STORE_NOT_FOUND'; end if;
  if cardinality(p_asset_ids) > 500 then raise exception 'INVALID_SETTING: units'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'store_code', a.store_code, 'store_name', s.name, 'category', a.category,
           'type_code', a.type_code, 'number', a.number, 'label', a.label, 'name', a.name,
           'type_name_ar', t.name_ar, 'type_name_en', t.name_en, 'dept_name_ar', d.name_ar, 'dept_name_en', d.name_en)
           order by a.store_code, a.type_code, a.number), '[]')
    into res
    from public.assets a join public.stores s on s.store_code = a.store_code
    left join public.asset_types t on t.code = a.type_code
    left join public.departments d on d.code = a.category
   where a.active and (p_store is null or a.store_code = p_store) and (p_asset_ids is null or a.id = any(p_asset_ids))
     and public._gate(me.role::text = 'admin', 'labels.print', a.store_code, a.category, a.type_code, a.id);
  return jsonb_build_object(
    'resolver', coalesce((select resolver_url from public.label_settings where id), 'https://talabat-maintenan.mafsm1133.workers.dev'),
    'units', res);
end $$;

-- ── 5. grants ────────────────────────────────────────────────────────
revoke execute on function public._label_spec_problem(jsonb), public._label_settings_touch() from public, anon, authenticated;
revoke execute on function public.save_label_template(jsonb), public.archive_label_template(jsonb), public.set_label_default(jsonb), public.label_data(text, uuid[]) from public, anon;
grant execute on function public.save_label_template(jsonb), public.archive_label_template(jsonb), public.set_label_default(jsonb), public.label_data(text, uuid[]) to authenticated;
