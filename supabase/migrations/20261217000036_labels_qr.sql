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

-- a template must describe a printable sheet: sizes in mm, labels fit on the page, the QR stays readable
create or replace function public._label_spec_ok(s jsonb) returns boolean language plpgsql immutable as $$
declare pw numeric; ph numeric; lw numeric; lh numeric; c int; r int; g numeric; m numeric; q numeric; ln text;
begin
  if jsonb_typeof(s) <> 'object' then return false; end if;
  if coalesce(s->>'page', '') not in ('A4', 'A5', 'custom') then return false; end if;
  if coalesce(s->>'style', '') not in ('plate', 'plain') or coalesce(s->>'dir', '') not in ('ltr', 'rtl') or coalesce(s->>'lang', '') not in ('en', 'ar') then return false; end if;
  if jsonb_typeof(s->'logo') <> 'boolean' or jsonb_typeof(s->'border') <> 'boolean' then return false; end if;
  foreach ln in array array['page_w', 'page_h', 'label_w', 'label_h', 'cols', 'rows', 'gap', 'margin', 'qr', 'title_pt', 'sub_pt'] loop
    if jsonb_typeof(s->ln) <> 'number' then return false; end if;
  end loop;
  pw := (s->>'page_w')::numeric; ph := (s->>'page_h')::numeric; lw := (s->>'label_w')::numeric; lh := (s->>'label_h')::numeric;
  c := (s->>'cols')::numeric; r := (s->>'rows')::numeric; g := (s->>'gap')::numeric; m := (s->>'margin')::numeric; q := (s->>'qr')::numeric;
  if (s->>'cols')::numeric <> c or (s->>'rows')::numeric <> r then return false; end if;   -- whole numbers
  if pw not between 20 and 500 or ph not between 20 and 500 or lw not between 10 and 400 or lh not between 10 and 400 then return false; end if;
  if c not between 1 and 20 or r not between 1 and 20 or g not between 0 and 30 or m not between 0 and 50 then return false; end if;
  if q < 12 or q > least(lw, lh) then return false; end if;                                -- smaller than 12 mm does not scan reliably
  if (s->>'title_pt')::numeric not between 6 and 72 or (s->>'sub_pt')::numeric not between 5 and 48 then return false; end if;
  if 2 * m + c * lw + (c - 1) * g > pw + 0.01 or 2 * m + r * lh + (r - 1) * g > ph + 0.01 then return false; end if;
  if s->>'page' = 'A4' and (pw, ph) not in ((210::numeric, 297::numeric), (297::numeric, 210::numeric)) then return false; end if;
  if s->>'page' = 'A5' and (pw, ph) not in ((148::numeric, 210::numeric), (210::numeric, 148::numeric)) then return false; end if;
  if jsonb_typeof(s->'lines') <> 'array' or jsonb_array_length(s->'lines') not between 1 and 4 then return false; end if;
  if exists (select 1 from jsonb_array_elements(s->'lines') e where jsonb_typeof(e) <> 'string'
               or e #>> '{}' not in ('store_code', 'store_name', 'name', 'type', 'number', 'label')) then return false; end if;
  return true;
end $$;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'label_templates_spec_check') then
    alter table public.label_templates add constraint label_templates_spec_check check (public._label_spec_ok(spec));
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

-- the built-in template: the steel plates of the branches (A4, 2 × 3, logo, QR bottom-right) — added once
insert into public.label_templates(name, spec, is_default)
select 'لوحة معدنية (A4)', jsonb_build_object('page', 'A4', 'page_w', 210, 'page_h', 297, 'label_w', 92, 'label_h', 69, 'cols', 2, 'rows', 3,
         'gap', 6, 'margin', 10, 'qr', 24, 'title_pt', 30, 'sub_pt', 15, 'logo', true, 'border', true, 'style', 'plate', 'dir', 'ltr', 'lang', 'en',
         'lines', jsonb_build_array('store_code', 'name')), true
 where not exists (select 1 from public.label_templates);

-- ── 4. RPCs ──────────────────────────────────────────────────────────
-- save (create / update) a template: "labels.templates" (the admin always), with a reason for the audit log
create or replace function public.save_label_template(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare me public.staff; v_id uuid; v_reason text := trim(coalesce(p->>'reason', '')); v_name text := trim(coalesce(p->>'name', ''));
        v_default boolean := coalesce((p->>'is_default')::boolean, false);
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or not public._gate(me.role::text = 'admin', 'labels.templates') then raise exception 'NOT_AUTHORIZED'; end if;
  if length(v_reason) < 3 then raise exception 'REASON_REQUIRED'; end if;
  if length(v_name) not between 1 and 80 then raise exception 'INVALID_SETTING: name'; end if;
  if not public._label_spec_ok(p->'spec') then raise exception 'INVALID_LABEL_SPEC'; end if;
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
  if exists (select 1 from public.label_templates where id = v_id and active and is_default) then raise exception 'TEMPLATE_IS_DEFAULT'; end if;
  update public.label_templates set active = false, updated_by = me.id, updated_at = now() where id = v_id and active;
  if not found then raise exception 'TEMPLATE_NOT_FOUND'; end if;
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
           'type_name_ar', t.name_ar, 'type_name_en', t.name_en) order by a.store_code, a.type_code, a.number), '[]')
    into res
    from public.assets a join public.stores s on s.store_code = a.store_code
    left join public.asset_types t on t.code = a.type_code
   where a.active and (p_store is null or a.store_code = p_store) and (p_asset_ids is null or a.id = any(p_asset_ids))
     and public._gate(me.role::text = 'admin', 'labels.print', a.store_code, a.category, a.type_code, a.id);
  return jsonb_build_object(
    'resolver', coalesce((select resolver_url from public.label_settings where id), 'https://talabat-maintenan.mafsm1133.workers.dev'),
    'units', res);
end $$;

-- ── 5. grants ────────────────────────────────────────────────────────
revoke execute on function public._label_spec_ok(jsonb), public._label_settings_touch() from public, anon, authenticated;
revoke execute on function public.save_label_template(jsonb), public.archive_label_template(jsonb), public.label_data(text, uuid[]) from public, anon;
grant execute on function public.save_label_template(jsonb), public.archive_label_template(jsonb), public.label_data(text, uuid[]) to authenticated;
