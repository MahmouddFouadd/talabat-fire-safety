-- ═══════════════════════════════════════════════════════════════════
-- Migration 33 — admin-controlled roles, permissions and scopes (maintenance side: equipment, faults, maintenance,
-- audits, photos, reports, team)
--
-- The code defines capabilities (permissions) and enforces them in the database; the admin puts them in roles and
-- gives roles / individual ALLOW or DENY to users, each with a scope (departments, equipment types, zones,
-- branches, units, "assigned to me only", "my own records only") — Settings → Users & access.
--
-- Decision for a user and a target (branch, department, type, unit):
--   main admin (role admin)                               → allowed (the last admin stays protected by staff_guard)
--   any DENY: user DENY, DENY in one of their active roles, or outside the user's limits → denied
--   current built-in access (unchanged) OR an active role / user ALLOW whose scope covers the target → allowed
--   anything else (missing)                               → denied
-- A role / user ALLOW for a scoped permission covers nothing until its scope names departments and a place (zones,
-- branches or "all zones"). Nobody gets new access from this migration: there are no roles, members or ALLOWs
-- until the admin adds them (the one example role is inactive and has no members and no place).
-- Writes to the access tables go only through admin RPCs that need a reason; every change lands in audit_logs.
--
-- Fire safety (weekly inspections, issues) keeps its built-in rules for now.
-- See docs/ACCESS_CONTROL_DESIGN_AR.md. Additive; no existing row is changed or deleted. Safe to run again.
-- Rollback: docs/ACCESS_CONTROL_DESIGN_AR.md § rollback (re-run migration 31's functions/policies, drop the new tables).
-- ═══════════════════════════════════════════════════════════════════

-- the "custom" role value (no built-in access). Added in this migration (it was migration 32 in an earlier draft of
-- PR #46, never applied anywhere): PostgreSQL 12+ allows ADD VALUE in a transaction as long as the value is not used in
-- the same transaction — nothing below uses it as an enum literal (roles are compared as text).
alter type public.app_role add value if not exists 'custom';

-- ── catalog of capabilities ──────────────────────────────────────────
create table if not exists public.permissions (
  code      text primary key check (code ~ '^[a-z]+(\.[a-z_]+)+$'),
  category  text not null check (category ~ '^[a-z_]+$'),
  name_ar   text not null, name_en text not null,
  scoped    boolean not null default true,    -- the role / user scope applies
  grantable boolean not null default true,    -- false: listed, enforced for the main admin only, not grantable yet
  sensitive boolean not null default false,   -- shown with a warning in the editor
  sort      int not null default 100
);
insert into public.permissions(code, category, name_ar, name_en, scoped, grantable, sensitive, sort) values
  ('equipment.view', 'equipment', 'عرض المعدات', 'View equipment', true, true, false, 10),
  ('equipment.history', 'equipment', 'عرض تاريخ المعدة', 'View equipment history', true, true, false, 11),
  ('equipment.register', 'equipment', 'تسجيل معدات', 'Register equipment', true, true, false, 12),
  ('equipment.edit', 'equipment', 'تعديل بيانات المعدات', 'Edit equipment details', true, true, false, 13),
  ('equipment.activate', 'equipment', 'تفعيل وإيقاف المعدات', 'Activate / deactivate equipment', true, true, false, 14),
  ('equipment.catalog', 'equipment', 'إدارة دليل المعدات (الأنواع)', 'Manage the equipment catalog (types)', false, true, true, 15),
  ('faults.view', 'faults', 'عرض الأعطال', 'View faults', true, true, false, 20),
  ('faults.report', 'faults', 'الإبلاغ عن عطل', 'Report faults', true, true, false, 21),
  ('faults.receive', 'faults', 'استلام الأعطال (إشعار + قابل للتعيين)', 'Receive faults (notified, assignable)', true, true, false, 22),
  ('faults.assign', 'faults', 'تعيين وإعادة تعيين الأعطال', 'Assign / reassign faults', true, true, false, 23),
  ('faults.update', 'faults', 'قبول وتحديث حالة العطل', 'Accept and update faults', true, true, false, 24),
  ('faults.repair', 'faults', 'تسجيل التشخيص والإصلاح', 'Record diagnosis and repairs', true, true, false, 25),
  ('faults.close', 'faults', 'اعتماد إغلاق الأعطال', 'Approve fault closing', true, true, true, 26),
  ('faults.reopen', 'faults', 'إعادة فتح الأعطال', 'Reopen faults', true, true, false, 27),
  ('maintenance.view', 'maintenance', 'عرض مواعيد الصيانة المستحقة', 'View maintenance due', true, true, false, 30),
  ('maintenance.perform', 'maintenance', 'تنفيذ وتسجيل الصيانة الدورية', 'Perform and record periodic maintenance', true, true, false, 31),
  ('maintenance.plans', 'maintenance', 'إنشاء وتعديل خطط الصيانة', 'Create and edit maintenance plans', true, true, true, 32),
  ('audits.view', 'audits', 'عرض الفحوصات وتاريخها', 'View inspections and history', true, true, false, 40),
  ('audits.perform', 'audits', 'تنفيذ الفحوصات', 'Perform inspections', true, true, false, 41),
  ('audits.approve', 'audits', 'اعتماد نتائج الفحوصات', 'Approve inspection results', true, true, false, 42),
  ('audits.templates', 'audits', 'إعداد قوالب وأسئلة الفحص', 'Configure inspection templates', false, true, true, 43),
  ('photos.view', 'photos', 'عرض الصور والمرفقات', 'View photos and attachments', true, true, false, 50),
  ('photos.upload', 'photos', 'رفع الصور (قبل/بعد الإصلاح)', 'Upload photos (before / after)', true, true, false, 51),
  ('reports.performance', 'reports', 'أداء الفنيين', 'Technician performance', false, true, false, 60),
  ('reports.export', 'reports', 'تصدير ما يظهر له (CSV)', 'Export what they can see (CSV)', false, true, false, 61),
  ('reports.dashboard', 'reports', 'لوحة الصيانة الشاملة', 'Maintenance overview dashboard', true, false, false, 62),
  ('team.view', 'team', 'عرض الفنيين وفرقهم', 'View technicians and their teams', true, true, false, 70),
  ('admin.roles', 'admin', 'إدارة الأدوار والصلاحيات', 'Manage roles and permissions', false, false, true, 80),
  ('admin.users', 'admin', 'إدارة المستخدمين', 'Manage users', false, false, true, 81),
  ('admin.departments', 'admin', 'إدارة الأقسام', 'Manage departments', false, false, true, 82),
  ('admin.places', 'admin', 'إدارة الفروع والمناطق', 'Manage branches and zones', false, false, true, 83),
  ('admin.settings', 'admin', 'إدارة الإعدادات العامة', 'Manage global settings', false, false, true, 84),
  ('admin.audit', 'admin', 'عرض سجل التدقيق', 'View audit logs', false, false, true, 85)
on conflict (code) do nothing;

-- ── roles, their permissions and scope ───────────────────────────────
create table if not exists public.access_roles (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  name_ar     text not null check (length(trim(name_ar)) between 1 and 80),
  name_en     text not null check (length(trim(name_en)) between 1 and 80),
  description text check (description is null or length(description) <= 500),
  system_role text unique check (system_role is null or system_role in ('admin', 'technician', 'branch_manager', 'refrigeration_tech', 'ac_tech', 'maintenance_manager')),
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create table if not exists public.role_permissions (
  role_id    uuid not null references public.access_roles(id) on delete cascade,
  permission text not null references public.permissions(code) on update cascade,
  effect     text not null default 'allow' check (effect in ('allow', 'deny')),
  primary key (role_id, permission)
);
create table if not exists public.role_scopes (
  id      bigserial primary key,
  role_id uuid not null references public.access_roles(id) on delete cascade,
  kind    text not null check (kind in ('dept', 'type', 'zone', 'store', 'asset', 'mode')),
  value   text not null check (length(value) between 1 and 60),
  effect  text not null default 'allow' check (effect in ('allow', 'deny')),
  unique (role_id, kind, value)
);
-- ── users: roles, individual ALLOW / DENY, scopes ────────────────────
create table if not exists public.staff_roles (
  staff_id   uuid not null references public.staff(id) on delete cascade,
  role_id    uuid not null references public.access_roles(id) on delete cascade,
  created_by uuid references public.staff(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (staff_id, role_id)
);
create table if not exists public.staff_permissions (
  staff_id   uuid not null references public.staff(id) on delete cascade,
  permission text not null references public.permissions(code) on update cascade,
  effect     text not null check (effect in ('allow', 'deny')),
  note       text check (note is null or length(note) <= 300),
  created_by uuid references public.staff(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (staff_id, permission)
);
-- permission null: a limit on the user (narrows everything they can do, built-in access included)
-- permission set:  the scope of that user's individual ALLOW
create table if not exists public.staff_scopes (
  id         bigserial primary key,
  staff_id   uuid not null references public.staff(id) on delete cascade,
  permission text references public.permissions(code) on update cascade,
  kind       text not null check (kind in ('dept', 'type', 'zone', 'store', 'asset', 'mode')),
  value      text not null check (length(value) between 1 and 60),
  effect     text not null default 'allow' check (effect in ('allow', 'deny')),
  constraint staff_scopes_uniq unique nulls not distinct (staff_id, permission, kind, value)
);
create index if not exists staff_roles_role_idx on public.staff_roles(role_id);
create index if not exists role_scopes_role_idx on public.role_scopes(role_id);
create index if not exists staff_scopes_staff_idx on public.staff_scopes(staff_id);

drop trigger if exists trg_touch on public.access_roles;
create trigger trg_touch before update on public.access_roles for each row execute function public.touch_updated_at();
do $$ declare t text; begin
  foreach t in array array['access_roles', 'role_permissions', 'role_scopes', 'staff_roles', 'staff_permissions', 'staff_scopes'] loop
    execute format('drop trigger if exists trg_audit on public.%I', t);
    execute format('create trigger trg_audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t);
  end loop;
end $$;

-- built-in roles, listed so their members can be seen; their access is the built-in one (not editable here)
insert into public.access_roles(code, name_ar, name_en, system_role, description) values
  ('admin', 'مدير النظام', 'Administrator', 'admin', 'كل الصلاحيات. آخر مدير نظام محمي.'),
  ('technician', 'فني السلامة من الحريق', 'Fire-safety technician', 'technician', 'الفحص الأسبوعي لفروعه أو منطقته.'),
  ('branch_manager', 'مدير فرع', 'Branch manager', 'branch_manager', 'يبلّغ عن أعطال أي قسم في فرعه ويتابعها.'),
  ('refrigeration_tech', 'فني تبريد', 'Refrigeration technician', 'refrigeration_tech', 'أعطال وصيانة وجرد التبريد في مناطقه.'),
  ('ac_tech', 'فني تكييف', 'AC technician', 'ac_tech', 'أعطال وصيانة وجرد التكييف في مناطقه.'),
  ('maintenance_manager', 'مدير صيانة', 'Maintenance manager', 'maintenance_manager', 'يتابع ويعتمد في نطاقه (الأقسام والمناطق المحددة له).')
on conflict (code) do nothing;
-- one example, inactive, no members, no place → gives nobody anything until the admin completes and activates it
do $$ declare v uuid; begin
  if not exists (select 1 from public.access_roles where code = 'electrical_technician') then
    insert into public.access_roles(code, name_ar, name_en, description, active)
    values ('electrical_technician', 'فني كهرباء (نموذج)', 'Electrical technician (example)',
            'نموذج: يستلم أعطال الكهرباء المعيّنة له ويسجل الإصلاح. حدد المناطق وفعّله قبل الاستخدام.', false)
    returning id into v;
    insert into public.role_permissions(role_id, permission) values
      (v, 'equipment.view'), (v, 'equipment.history'), (v, 'faults.view'), (v, 'faults.receive'), (v, 'faults.update'),
      (v, 'faults.repair'), (v, 'photos.view'), (v, 'photos.upload'), (v, 'maintenance.view'), (v, 'maintenance.perform');
    insert into public.role_scopes(role_id, kind, value) values (v, 'dept', 'electrical'), (v, 'mode', 'assigned_only');
  end if;
end $$;

-- faults can be assigned to one person
alter table public.asset_faults add column if not exists assigned_to uuid references public.staff(id) on delete set null;
alter table public.asset_faults add column if not exists assigned_at timestamptz;
alter table public.asset_faults add column if not exists assigned_by uuid references public.staff(id) on delete set null;
create index if not exists asset_faults_assigned_idx on public.asset_faults(assigned_to) where assigned_to is not null;
alter table public.asset_fault_events drop constraint if exists asset_fault_events_kind_check;
alter table public.asset_fault_events add constraint asset_fault_events_kind_check check (kind in ('reported', 'status', 'note', 'assigned'));
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('fault_new', 'fault_status', 'fault_close_request', 'audit_review', 'audit_returned', 'audit_approved', 'issue_new', 'issue_status', 'fault_assigned'));

-- ── the decision ─────────────────────────────────────────────────────
-- is type p_type the scope value p_value or one of its children (catalog groups)?
create or replace function public._type_under(p_type text, p_value text)
returns boolean language sql stable security definer set search_path = public as $$
  with recursive up(code, parent) as (
    select code, parent_code from public.asset_types where code = p_type
    union all select t.code, t.parent_code from public.asset_types t join up on t.code = up.parent)
  select p_type = p_value or exists (select 1 from up where code = p_value)
$$;

-- does one DENY scope entry hit the target? "*" (every department / every zone) hits always — also when the check has
-- no department / zone of its own (fail closed: a wildcard DENY never lets anything through). Used by every DENY path.
create or replace function public._scope_deny_hit(p_kind text, p_value text, p_store text, p_dept text, p_type text, p_asset uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(case p_kind
    when 'dept' then p_value = '*' or p_value = p_dept
    when 'zone' then p_value = '*' or p_value = (select zone_id::text from public.stores where store_code = p_store)
    when 'store' then p_value = p_store
    when 'type' then p_type is not null and public._type_under(p_type, p_value)
    when 'asset' then p_value = p_asset::text
    else false end, false)
$$;

-- does a scope cover the target?
--   p_src 'role' (owner = role), 'grant' (owner = user, scope of their ALLOW of p_perm), 'limit' (owner = user, their limits)
--   strict: departments and a place must be listed (roles, ALLOWs); not strict: only the listed dimensions narrow (limits)
--   p_task: the target is a task (fault); modes assigned_only / own_only apply to tasks only
create or replace function public._scope_ok(p_src text, p_owner uuid, p_perm text, p_strict boolean, p_store text, p_dept text,
  p_type text, p_asset uuid, p_task boolean, p_assignee uuid, p_rec_owner uuid, p_me uuid)
returns boolean language sql stable security definer set search_path = public as $$
  with s as (
    select kind, value, effect from public.role_scopes where p_src = 'role' and role_id = p_owner
    union all
    select kind, value, effect from public.staff_scopes
     where p_src in ('grant', 'limit') and staff_id = p_owner and permission is not distinct from (case when p_src = 'grant' then p_perm end)),
  a as (select kind, value from s where effect = 'allow'),
  z as (select (select zone_id::text from public.stores where store_code = p_store) as zone)
  select not exists (select 1 from s where s.effect = 'deny' and public._scope_deny_hit(s.kind, s.value, p_store, p_dept, p_type, p_asset))
     and (p_dept is null or case when exists (select 1 from a where kind = 'dept')
            then exists (select 1 from a where kind = 'dept' and value in ('*', p_dept)) else not p_strict end)
     and (p_store is null or case when exists (select 1 from a where kind in ('zone', 'store'))
            then exists (select 1 from a, z where (a.kind = 'zone' and a.value in ('*', z.zone)) or (a.kind = 'store' and a.value = p_store))
            else not p_strict end)
     and (p_type is null or not exists (select 1 from a where kind = 'type')
          or exists (select 1 from a where kind = 'type' and public._type_under(p_type, value)))
     and (p_asset is null or not exists (select 1 from a where kind = 'asset') or exists (select 1 from a where kind = 'asset' and value = p_asset::text))
     and (not coalesce(p_task, false) or not exists (select 1 from a where kind = 'mode')
          or (p_assignee = p_me and exists (select 1 from a where kind = 'mode' and value = 'assigned_only'))
          or (p_rec_owner = p_me and exists (select 1 from a where kind = 'mode' and value = 'own_only')))
$$;

-- an active role of the user, or the user's own ALLOW, grants p_perm for the target
create or replace function public._dyn_allowed(p_staff uuid, p_perm text, p_store text, p_dept text, p_type text, p_asset uuid,
  p_task boolean, p_assignee uuid, p_rec_owner uuid)
returns boolean language sql stable security definer set search_path = public as $$
  with pm as (select scoped from public.permissions where code = p_perm and grantable)
  select exists (select 1 from pm) and exists (select 1 from public.staff where id = p_staff and active) and (
    exists (select 1 from public.staff_roles sr
              join public.access_roles r on r.id = sr.role_id and r.active and r.system_role is null
              join public.role_permissions rp on rp.role_id = r.id and rp.permission = p_perm and rp.effect = 'allow'
             where sr.staff_id = p_staff
               and (not (select scoped from pm)
                    or public._scope_ok('role', r.id, p_perm, true, p_store, p_dept, p_type, p_asset, p_task, p_assignee, p_rec_owner, p_staff)))
    or exists (select 1 from public.staff_permissions sp where sp.staff_id = p_staff and sp.permission = p_perm and sp.effect = 'allow'
               and (not (select scoped from pm)
                    or public._scope_ok('grant', p_staff, p_perm, true, p_store, p_dept, p_type, p_asset, p_task, p_assignee, p_rec_owner, p_staff))))
$$;

-- a DENY applies: the user's DENY, a permission or scope DENY in one of their active roles, or the target is outside the user's limits
create or replace function public._denied(p_staff uuid, p_perm text, p_store text, p_dept text, p_type text, p_asset uuid,
  p_task boolean, p_assignee uuid, p_rec_owner uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.staff_permissions where staff_id = p_staff and permission = p_perm and effect = 'deny')
      or exists (select 1 from public.staff_roles sr join public.access_roles r on r.id = sr.role_id and r.active and r.system_role is null
                   join public.role_permissions rp on rp.role_id = r.id and rp.permission = p_perm and rp.effect = 'deny'
                  where sr.staff_id = p_staff)
      -- a scope DENY in any active role of the user: evaluated on its own, so it also restricts built-in access and
      -- ALLOWs from other roles / the user (DENY wins on every path)
      or (coalesce((select scoped from public.permissions where code = p_perm), true)
          and exists (select 1 from public.staff_roles sr join public.access_roles r on r.id = sr.role_id and r.active and r.system_role is null
                        join public.role_scopes rs on rs.role_id = r.id and rs.effect = 'deny'
                       where sr.staff_id = p_staff and public._scope_deny_hit(rs.kind, rs.value, p_store, p_dept, p_type, p_asset)))
      or (coalesce((select scoped from public.permissions where code = p_perm), true)
          and exists (select 1 from public.staff_scopes where staff_id = p_staff and permission is null)
          and not public._scope_ok('limit', p_staff, null, false, p_store, p_dept, p_type, p_asset, p_task, p_assignee, p_rec_owner, p_staff))
$$;

-- the gate every check goes through: main admin, or (built-in access OR dynamic ALLOW) and no DENY
create or replace function public._gate(p_legacy boolean, p_perm text, p_store text default null, p_dept text default null,
  p_type text default null, p_asset uuid default null, p_task boolean default false, p_assignee uuid default null, p_rec_owner uuid default null)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare v_me uuid; v_role text; a public.assets;
begin
  select id, role::text into v_me, v_role from public.staff where auth_user_id = auth.uid() and active limit 1;
  if v_me is null then return false; end if;
  if v_role = 'admin' then return true; end if;
  -- nothing configured for this user: exactly the built-in access
  if not exists (select 1 from public.staff_roles where staff_id = v_me) and not exists (select 1 from public.staff_permissions where staff_id = v_me)
     and not exists (select 1 from public.staff_scopes where staff_id = v_me) then
    return coalesce(p_legacy, false);
  end if;
  if p_asset is not null and (p_store is null or p_dept is null or p_type is null) then
    select * into a from public.assets where id = p_asset;
    p_store := coalesce(p_store, a.store_code); p_dept := coalesce(p_dept, a.category); p_type := coalesce(p_type, a.type_code);
  end if;
  if p_dept is null and p_type is not null then select department into p_dept from public.asset_types where code = p_type; end if;
  if not coalesce(p_legacy, false) and not public._dyn_allowed(v_me, p_perm, p_store, p_dept, p_type, p_asset, p_task, p_assignee, p_rec_owner) then
    return false;
  end if;
  return not public._denied(v_me, p_perm, p_store, p_dept, p_type, p_asset, p_task, p_assignee, p_rec_owner);
end $$;

-- does the signed-in user have p_perm from a role / ALLOW (the main admin: always)? used by the app to show screens
create or replace function public.has_perm(p_perm text, p_store text default null, p_dept text default null, p_type text default null, p_asset uuid default null)
returns boolean language sql stable security definer set search_path = public as $$
  select public._gate(false, p_perm, p_store, p_dept, p_type, p_asset)
$$;

-- active users (not the main admin) who hold p_perm for the target through roles / ALLOWs — notifications
create or replace function public._perm_holders(p_perm text, p_store text, p_dept text, p_type text, p_asset uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  select s.id from public.staff s
   where s.active and s.role::text <> 'admin'
     and (exists (select 1 from public.staff_roles where staff_id = s.id) or exists (select 1 from public.staff_permissions where staff_id = s.id and effect = 'allow'))
     and public._dyn_allowed(s.id, p_perm, p_store, p_dept, p_type, p_asset, true, null, null)
     and not public._denied(s.id, p_perm, p_store, p_dept, p_type, p_asset, true, null, null)
$$;

-- what the built-in roles can do (for the preview screen; the checks themselves are the existing functions)
create or replace function public._legacy_perms(p_role text)
returns text[] language sql stable security definer set search_path = public as $$
  select case p_role
    when 'admin' then (select array_agg(code order by sort) from public.permissions)
    when 'branch_manager' then array['equipment.view', 'equipment.history', 'faults.view', 'faults.report', 'audits.view', 'photos.view', 'photos.upload']
    when 'refrigeration_tech' then array['equipment.view', 'equipment.history', 'faults.view', 'faults.receive', 'faults.update', 'faults.repair',
      'maintenance.view', 'audits.view', 'audits.perform', 'photos.view', 'photos.upload']
    when 'ac_tech' then array['equipment.view', 'equipment.history', 'faults.view', 'faults.receive', 'faults.update', 'faults.repair',
      'maintenance.view', 'maintenance.perform', 'audits.view', 'audits.perform', 'photos.view', 'photos.upload']
    when 'maintenance_manager' then array['equipment.view', 'equipment.history', 'faults.view', 'faults.update', 'faults.assign', 'faults.close',
      'faults.reopen', 'maintenance.view', 'audits.view', 'audits.approve', 'photos.view', 'photos.upload', 'reports.performance', 'team.view']
    else array[]::text[] end
$$;


-- ── built-in checks kept as they are, under a new name ──────────────

CREATE OR REPLACE FUNCTION public._legacy_can_access_assets(p_store text, p_category text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
                          where s.store_code = p_store and zt.staff_id = me.id and zt.discipline = 'ac'))
         or (me.role::text = 'maintenance_manager' and public._mm_allows(me.id, p_store, p_category)) )
  )
$function$;

CREATE OR REPLACE FUNCTION public._legacy_can_work_fault(f asset_faults)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select public.is_admin() or exists (
    select 1 from public.assets a
     where a.id = f.asset_id
       and ((a.category = 'refrigeration' and public.my_role() = 'refrigeration_tech')
         or (a.category = 'ac' and public.my_role() = 'ac_tech')
         or public.my_role() = 'maintenance_manager')
       and (public._legacy_can_access_assets(f.store_code, a.category) or public._legacy_can_access_assets(a.store_code, a.category)))
$function$;

CREATE OR REPLACE FUNCTION public._legacy_can_approve_close(f asset_faults)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case public.setting('fault_close_policy') #>> '{}'
           when 'admin' then public.is_admin()
           else public.is_admin() or (public.is_manager() and (public.setting('mm_can_approve_fault_close') #>> '{}')::boolean
                                      and exists (select 1 from public.assets a where a.id = f.asset_id and public._legacy_can_access_assets(a.store_code, a.category)))
         end
$function$;

CREATE OR REPLACE FUNCTION public._legacy_close_approvers(f asset_faults)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select array_agg(distinct s.id) from public.staff s
   where s.active and (s.role = 'admin'
      or (public.setting('fault_close_policy') #>> '{}' = 'manager' and s.role::text = 'maintenance_manager'
          and (public.setting('mm_can_approve_fault_close') #>> '{}')::boolean
          and public._mm_allows(s.id, f.store_code, public.fault_category(f.asset_id))))
$function$;


-- ── maintenance-manager scopes: a DENY on "all zones" (*) applies to every zone ──

CREATE OR REPLACE FUNCTION public._mm_allows(p_staff uuid, p_store text, p_category text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with st as (select zone_id from public.stores where store_code = p_store), sc as (select * from public.manager_scopes where staff_id = p_staff)
  select exists (select 1 from sc where kind = 'discipline' and effect = 'allow' and value = p_category)
     and not exists (select 1 from sc where kind = 'discipline' and effect = 'deny' and value = p_category)
     and exists (select 1 from sc where effect = 'allow' and ((kind = 'store' and value = p_store) or (kind = 'zone' and (value = '*' or value = (select zone_id::text from st)))))
     and not exists (select 1 from sc where effect = 'deny' and ((kind = 'store' and value = p_store) or (kind = 'zone' and (value = '*' or value = (select zone_id::text from st)))))
$function$;


-- ── the shared checks, now through the gate ──────────────────────────
-- equipment of a department in a branch (lists, branch pages): built-in access or equipment.view
create or replace function public.can_access_assets(p_store text, p_category text)
returns boolean language sql stable security definer set search_path = public as $$
  select public._gate(public._legacy_can_access_assets(p_store, p_category), 'equipment.view', p_store, p_category)
$$;
-- one unit (its type and the unit itself are in the scope too)
create or replace function public.can_access_asset_row(p_store text, p_category text, p_type text, p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public._gate(public._legacy_can_access_assets(p_store, p_category), 'equipment.view', p_store, p_category, p_type, p_id)
$$;
-- one unit, for a given permission
create or replace function public._asset_gate(p_asset uuid, p_perm text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public._gate(public._legacy_can_access_assets(a.store_code, a.category), p_perm, a.store_code, a.category, a.type_code, a.id)
                     from public.assets a where a.id = p_asset), false)
$$;
create or replace function public.can_access_asset_id(p_asset uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public._asset_gate(p_asset, 'equipment.view')
$$;
-- a fault: built-in access or faults.view (modes "assigned to me" / "my own" apply)
create or replace function public.can_view_fault(p_store text, p_asset uuid, p_type text, p_assigned uuid, p_reporter uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public._gate(public._legacy_can_access_assets(p_store, public.fault_category(p_asset))
                            or exists (select 1 from public.assets a where a.id = p_asset and public._legacy_can_access_assets(a.store_code, a.category)),
            'faults.view', p_store, null, p_type, p_asset, true, p_assigned, p_reporter)
$$;
create or replace function public._can_work_fault(f public.asset_faults)
returns boolean language sql stable security definer set search_path = public as $$
  select public._gate(public._legacy_can_work_fault(f), 'faults.update', f.store_code, null, f.type_code, f.asset_id, true, f.assigned_to, f.reported_by)
$$;
-- closing approval: policy "admin" stays admin-only
create or replace function public._can_approve_close(f public.asset_faults)
returns boolean language sql stable security definer set search_path = public as $$
  select case when public.setting('fault_close_policy') #>> '{}' = 'admin' then public.is_admin()
              else public._gate(public._legacy_can_approve_close(f), 'faults.close', f.store_code, null, f.type_code, f.asset_id) end
$$;
create or replace function public._close_approvers(f public.asset_faults)
returns uuid[] language sql stable security definer set search_path = public as $$
  select nullif(array(select distinct x from (
    select unnest(public._legacy_close_approvers(f)) x
    union select h from public._perm_holders('faults.close', f.store_code, public.fault_category(f.asset_id), f.type_code, f.asset_id) h
     where coalesce(public.setting('fault_close_policy') #>> '{}', 'manager') <> 'admin') q where x is not null), '{}')
$$;

-- a checklist audit: built-in access (to its unit) or audits.view
create or replace function public._audit_visible(p_store text, p_category text, p_type text, p_asset uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public._gate(exists (select 1 from public.assets a where a.id = p_asset and public._legacy_can_access_assets(a.store_code, a.category)),
                      'audits.view', p_store, p_category, p_type, p_asset)
$$;

-- ── row-level security on the maintenance tables ─────────────────────
drop policy if exists assets_read on public.assets;
create policy assets_read on public.assets for select to authenticated using (public.can_access_asset_row(store_code, category, type_code, id));
drop policy if exists assets_admin_ins on public.assets;
create policy assets_admin_ins on public.assets for insert to authenticated
  with check (public.is_admin() or public.has_perm('equipment.register', store_code, category, type_code));
drop policy if exists assets_admin_upd on public.assets;
create policy assets_admin_upd on public.assets for update to authenticated
  using (public.is_admin() or public.has_perm('equipment.edit', store_code, category, type_code, id) or public.has_perm('equipment.activate', store_code, category, type_code, id))
  with check (public.is_admin() or public.has_perm('equipment.edit', store_code, category, type_code, id) or public.has_perm('equipment.activate', store_code, category, type_code, id));
-- equipment.activate changes only "active"; equipment.edit changes everything else
create or replace function public._asset_perm_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.current_staff_id() is null or public.is_admin() then return new; end if;
  if new.active is distinct from old.active and not public.has_perm('equipment.activate', old.store_code, old.category, old.type_code, old.id) then
    raise exception 'NOT_AUTHORIZED';
  end if;
  if (to_jsonb(new) - 'active' - 'updated_at') is distinct from (to_jsonb(old) - 'active' - 'updated_at')
     and not public.has_perm('equipment.edit', old.store_code, old.category, old.type_code, old.id) then
    raise exception 'NOT_AUTHORIZED';
  end if;
  return new;
end $$;
drop trigger if exists trg_asset_perm_guard on public.assets;
create trigger trg_asset_perm_guard before update on public.assets for each row execute function public._asset_perm_guard();

drop policy if exists atype_admin on public.asset_types;
create policy atype_admin on public.asset_types for all to authenticated
  using (public.is_admin() or public.has_perm('equipment.catalog')) with check (public.is_admin() or public.has_perm('equipment.catalog'));

drop policy if exists af_read on public.asset_faults;
create policy af_read on public.asset_faults for select to authenticated
  using (public.can_view_fault(store_code, asset_id, type_code, assigned_to, reported_by));
drop policy if exists afe_read on public.asset_fault_events;
create policy afe_read on public.asset_fault_events for select to authenticated
  using (exists (select 1 from public.asset_faults f where f.id = asset_fault_events.fault_id
                 and public.can_view_fault(f.store_code, f.asset_id, f.type_code, f.assigned_to, f.reported_by)));
drop policy if exists ca_read on public.checklist_audits;
create policy ca_read on public.checklist_audits for select to authenticated
  using (performed_by = public.current_staff_id() or public._audit_visible(store_code, category, type_code, asset_id));
drop policy if exists ap_read on public.asset_photos;
create policy ap_read on public.asset_photos for select to authenticated
  using (public._asset_gate(asset_id, 'photos.view')
         or (record_kind = 'checklist' and exists (select 1 from public.checklist_audits a where a.id = asset_photos.record_id and a.performed_by = public.current_staff_id())));


-- ── existing RPCs: each built-in role check becomes "built-in OR role/ALLOW, and no DENY" ──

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
  if me.id is null or not public._gate(me.role::text in ('branch_manager', 'admin'), 'faults.report') then raise exception 'NOT_AUTHORIZED'; end if;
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
  if not public._gate(me.role::text in ('branch_manager', 'admin') and public._legacy_can_access_assets(a.store_code, a.category), 'faults.report', a.store_code, a.category, a.type_code, a.id) then raise exception 'NOT_AUTHORIZED'; end if;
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
    union select id from public.staff where role = 'admin' and active
    union select h from public._perm_holders('faults.receive', a.store_code, a.category, a.type_code, a.id) h) q;
  perform public._notify(recips, 'fault_new', 'عطل ' || public._dept_name(a.category) || ' جديد — ' || st.name || ' · ' || a.label,
    concat_ws(E'\n', 'الفرع: ' || st.name || ' (' || st.store_code || ')', 'الزون: ' || coalesce(z.code, '—'), 'المعدة: ' || a.label,
              'المشكلة: ' || v_desc, 'المُبلّغ: ' || me.full_name, 'الوقت: ' || to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI')), f);
  return jsonb_build_object('id', f.id, 'code', f.fault_code, 'replayed', false, 'notified', coalesce(array_length(recips, 1), 0));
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
  if me.id is null or not public._gate(me.role::text in ('refrigeration_tech', 'ac_tech', 'admin'), 'faults.repair') then raise exception 'NOT_AUTHORIZED'; end if;
  begin v_client := (p->>'client_id')::uuid; exception when others then raise exception 'CLIENT_ID_REQUIRED'; end;
  if v_client is null then raise exception 'CLIENT_ID_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('maint-client:' || v_client::text, 0));
  select * into m from public.asset_maintenance where client_id = v_client;
  if m.id is not null then return jsonb_build_object('id', m.id, 'replayed', true); end if;

  begin select * into f from public.asset_faults where id = nullif(p->>'fault_id', '')::uuid; exception when others then raise exception 'FAULT_NOT_FOUND'; end;
  begin select * into a from public.assets where id = coalesce(f.asset_id, (p->>'asset_id')::uuid); exception when others then raise exception 'ASSET_NOT_FOUND'; end;
  if a.id is null or not public._is_unit_dept(a.category) then raise exception 'ASSET_NOT_FOUND'; end if;
  if not public._gate(me.role::text in ('refrigeration_tech', 'ac_tech', 'admin')
                       and not ((me.role::text = 'refrigeration_tech' and a.category <> 'refrigeration') or (me.role::text = 'ac_tech' and a.category <> 'ac'))
                       and public._legacy_can_access_assets(a.store_code, a.category),
                     'faults.repair', a.store_code, a.category, a.type_code, a.id, f.id is not null, f.assigned_to, f.reported_by) then raise exception 'NOT_AUTHORIZED'; end if;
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
  if me.id is null or not public._gate(me.role::text in ('ac_tech', 'admin'), 'maintenance.perform') then raise exception 'NOT_AUTHORIZED'; end if;
  begin v_client := (p->>'client_id')::uuid; exception when others then raise exception 'CLIENT_ID_REQUIRED'; end;
  if v_client is null then raise exception 'CLIENT_ID_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('maint-client:' || v_client::text, 0));
  select * into m from public.asset_maintenance where client_id = v_client;
  if m.id is not null then
    if m.performed_by is distinct from me.id then raise exception 'NOT_AUTHORIZED'; end if;
    return jsonb_build_object('id', m.id, 'replayed', true);
  end if;
  begin select * into a from public.assets where id = (p->>'asset_id')::uuid; exception when others then raise exception 'ASSET_NOT_FOUND'; end;
  if a.id is null or not a.active or a.category = 'refrigeration' or not public._is_unit_dept(a.category) or (me.role::text = 'ac_tech' and a.category <> 'ac' and not public.has_perm('maintenance.perform', a.store_code, a.category, a.type_code, a.id)) then raise exception 'ASSET_NOT_FOUND'; end if;
  if not public._gate(me.role::text in ('ac_tech', 'admin') and public._legacy_can_access_assets(a.store_code, a.category), 'maintenance.perform', a.store_code, a.category, a.type_code, a.id) then raise exception 'NOT_AUTHORIZED'; end if;
  if length(coalesce(v_notes, '')) > 2000 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  ph := public._photo_count(p->'photos', 1, 4, 'PHOTO_REQUIRED');
  insert into public.asset_maintenance(client_id, asset_id, store_code, kind, notes, performed_by, performer_name)
  values (v_client, a.id, a.store_code, 'periodic', v_notes, me.id, me.full_name) returning * into m;
  perform public._attach_photos(ph, a, 'maintenance', m.id, 'main', me.id);
  return jsonb_build_object('id', m.id, 'replayed', false);
end $function$;

CREATE OR REPLACE FUNCTION public.submit_asset_audit(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me public.staff; a public.assets; st public.stores; r public.asset_audits; v_client uuid;
  v_cond text := p->>'condition';
  v_temp text := trim(coalesce(p->>'temp_reading', '')); v_dig text := trim(coalesce(p->>'digital_reading', ''));
  v_clean text := trim(coalesce(p->>'cleaning_notes', '')); v_notes text := nullif(trim(coalesce(p->>'notes', '')), '');
  ph_temp jsonb; ph_dig jsonb; ph_clean jsonb;
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or not public._gate(me.role::text in ('refrigeration_tech', 'admin'), 'audits.perform') then raise exception 'NOT_AUTHORIZED'; end if;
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
  if not public._gate(me.role::text in ('refrigeration_tech', 'admin') and a.category = 'refrigeration' and public._legacy_can_access_assets(a.store_code, a.category), 'audits.perform', a.store_code, a.category, a.type_code, a.id) then raise exception 'NOT_AUTHORIZED'; end if;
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
  if me.id is null or not public._gate(me.role::text in ('admin', 'refrigeration_tech', 'ac_tech'), 'audits.perform') then raise exception 'NOT_AUTHORIZED'; end if;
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
  if not public._gate(public._can_audit_category(me.role::text, a.category) and public._legacy_can_access_assets(a.store_code, a.category), 'audits.perform', a.store_code, a.category, a.type_code, a.id) then raise exception 'NOT_AUTHORIZED'; end if;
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
        union select id from public.staff where role = 'admin' and active
        union select h from public._perm_holders('faults.receive', a.store_code, a.category, a.type_code, a.id) h) q;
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

CREATE OR REPLACE FUNCTION public.review_checklist_audit(p_id uuid, p_decision text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.staff; r public.checklist_audits; v_note text := nullif(trim(coalesce(p_note, '')), ''); v_from text;
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or not public._gate(me.role::text = 'maintenance_manager' and (public.setting('mm_can_review_audits') #>> '{}')::boolean, 'audits.approve') then
    raise exception 'NOT_AUTHORIZED';
  end if;
  if p_decision not in ('approve', 'return') then raise exception 'INVALID_TRANSITION'; end if;
  select * into r from public.checklist_audits where id = p_id for update;
  if r.id is null or not public.can_access_asset_id(r.asset_id) then raise exception 'AUDIT_NOT_FOUND'; end if;
  if not public._gate(me.role::text = 'maintenance_manager' and (public.setting('mm_can_review_audits') #>> '{}')::boolean, 'audits.approve', r.store_code, r.category, r.type_code, r.asset_id) then raise exception 'NOT_AUTHORIZED'; end if;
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
end $function$;

CREATE OR REPLACE FUNCTION public.update_fault(p_fault uuid, p_status text, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.staff; f public.asset_faults; v_note text := nullif(trim(coalesce(p_note, '')), ''); recips uuid[]; st public.stores;
        v_policy text := public.setting('fault_close_policy') #>> '{}'; v_to text := p_status;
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
  if f.status = 'resolved' then   -- reopen: admin, or a manager in scope when Settings allow it
    if p_status <> 'open' then raise exception 'INVALID_TRANSITION'; end if;
    if not public._gate(public.is_manager() and (public.setting('mm_can_reopen_faults') #>> '{}')::boolean, 'faults.reopen', f.store_code, null, f.type_code, f.asset_id) then raise exception 'INVALID_TRANSITION'; end if;
    if v_note is null then raise exception 'NOTE_REQUIRED'; end if;
  end if;
  if f.status = 'pending_close' and p_status = 'resolved' then raise exception 'CLOSE_PENDING'; end if;   -- decided with review_fault_close
  if p_status = 'resolved' then
    if v_note is null then raise exception 'RESOLUTION_NOTES_REQUIRED'; end if;
    perform public._fault_close_check(f);
    if v_policy <> 'direct' then v_to := 'pending_close'; end if;   -- the technician asks; an approver decides
  end if;

  update public.asset_faults set status = v_to,
    resolved_at = case when v_to = 'resolved' then now() else null end,
    resolved_by = case when v_to = 'resolved' then me.id else null end,
    resolution_notes = case when v_to in ('resolved', 'pending_close') then v_note else resolution_notes end,
    close_requested_by = case when v_to = 'pending_close' then me.id else close_requested_by end,
    close_requested_at = case when v_to = 'pending_close' then now() else close_requested_at end,
    approved_by = case when v_to = 'open' then null else approved_by end,
    approver_name = case when v_to = 'open' then null else approver_name end,
    approved_at = case when v_to = 'open' then null else approved_at end
   where id = f.id returning * into f;
  insert into public.asset_fault_events(fault_id, kind, from_status, to_status, note, actor_id, actor_name, actor_role)
  values (f.id, 'status', case when p_status = f.status then null else (select e.to_status from public.asset_fault_events e where e.fault_id = f.id and e.kind in ('status', 'reported') order by e.id desc limit 1) end,
          v_to, v_note, me.id, me.full_name, me.role::text);

  select * into st from public.stores where store_code = f.store_code;
  if v_to = 'pending_close' then
    perform public._notify(public._close_approvers(f), 'fault_close_request', 'طلب إغلاق عطل — ' || f.asset_label || ' · ' || coalesce(st.name, f.store_code),
      concat_ws(E'\n', 'الكود: ' || f.fault_code, 'الفني: ' || me.full_name, 'اللي اتعمل: ' || v_note), f);
  else
    select array_agg(distinct x) into recips from (select f.reported_by x union select f.assigned_to where f.assigned_to is not null and f.assigned_to <> me.id
                                                      union select id from public.staff where role = 'admin' and active) q;
    perform public._notify(recips, 'fault_status', 'تحديث عطل ' || f.asset_label || ' — ' || coalesce(st.name, f.store_code),
      concat_ws(E'\n', 'الحالة: ' || case v_to when 'open' then 'مفتوح' when 'in_progress' then 'جاري الإصلاح' else 'اتحل' end,
                'بواسطة: ' || me.full_name, v_note), f);
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.save_maintenance_plan(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_perm('maintenance.plans', null, null, nullif(p->>'type_code', '')) then raise exception 'NOT_AUTHORIZED'; end if;
  if not exists (select 1 from public.asset_types where code = coalesce(p->>'type_code', '') and kind = 'type') then raise exception 'INVALID_SETTING: type_code'; end if;
  insert into public.maintenance_plans(type_code, interval_days, interval_value, interval_unit, active, approved, due_basis, change_effect, anchor_date)
  values (p->>'type_code', 1, (p->>'interval_value')::int, coalesce(p->>'interval_unit', 'day'), coalesce((p->>'active')::boolean, true),
          coalesce((p->>'approved')::boolean, false), coalesce(p->>'due_basis', 'last_service'), coalesce(p->>'change_effect', 'immediate'),
          nullif(p->>'anchor_date', '')::date)
  on conflict (type_code) do update set interval_value = excluded.interval_value, interval_unit = excluded.interval_unit, active = excluded.active,
    approved = excluded.approved, approved_at = case when excluded.approved then clock_timestamp() end, due_basis = excluded.due_basis, change_effect = excluded.change_effect,
    anchor_date = coalesce(excluded.anchor_date, public.maintenance_plans.anchor_date);
exception when check_violation then raise exception 'INVALID_SETTING: plan';
end $function$;

CREATE OR REPLACE FUNCTION public.delete_maintenance_plan(p_type text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_perm('maintenance.plans', null, null, p_type) then raise exception 'NOT_AUTHORIZED'; end if;
  delete from public.maintenance_plans where type_code = p_type;
  return found;     -- the row (old values) is kept in audit_logs by its audit trigger
end $function$;

CREATE OR REPLACE FUNCTION public.save_audit_template(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare tpl public.audit_templates; v_id uuid; it jsonb; i int := 0; keep uuid[] := '{}'; v_item uuid; v_types text[]; v_choices text[];
begin
  if not public.has_perm('audits.templates') then raise exception 'NOT_AUTHORIZED'; end if;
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
end $function$;

CREATE OR REPLACE FUNCTION public.delete_audit_template(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_perm('audits.templates') then raise exception 'NOT_AUTHORIZED'; end if;
  if exists (select 1 from public.checklist_audits where template_id = p_id) then raise exception 'HAS_HISTORY'; end if;
  delete from public.audit_templates where id = p_id;
  if not found then raise exception 'TEMPLATE_NOT_FOUND'; end if;
end $function$;

CREATE OR REPLACE FUNCTION public.asset_history(p_asset uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.assets; res jsonb; gaps numeric; rep int;
begin
  select * into a from public.assets where id = p_asset;
  if a.id is null then raise exception 'ASSET_NOT_FOUND'; end if;
  if not public._gate(public._legacy_can_access_assets(a.store_code, a.category), 'equipment.history', a.store_code, a.category, a.type_code, a.id) then raise exception 'NOT_AUTHORIZED'; end if;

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
       and public._gate(public._legacy_can_access_assets(a.store_code, a.category), 'maintenance.view', a.store_code, a.category, a.type_code, a.id)),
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

CREATE OR REPLACE FUNCTION public.tech_performance(p_from date, p_to date, p_category text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t0 timestamptz; t1 timestamptz; w_last date; w_first date; res jsonb;
begin
  -- admins: everyone; maintenance managers: only technicians and work inside their own scope
  if not public._gate(public.is_manager(), 'reports.performance') then raise exception 'NOT_AUTHORIZED'; end if;
  if p_category is not null and p_category not in ('refrigeration', 'ac') then raise exception 'INVALID_CATEGORY'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'INVALID_RANGE'; end if;
  t0 := (p_from::timestamp at time zone 'Africa/Cairo'); t1 := ((p_to + 1)::timestamp at time zone 'Africa/Cairo');
  w_last := public.week_start_of(p_to); w_first := w_last - 49;

  with techs as (
    select s.id, s.full_name, s.active, s.role::text as role, case when s.role::text = 'ac_tech' then 'ac' else 'refrigeration' end as cat
      from public.staff s
     where s.role::text in ('refrigeration_tech', 'ac_tech')
       and (public.is_admin() or s.id in (select t.staff_id from public.my_team() t))
       and (p_category is null or (case when s.role::text = 'ac_tech' then 'ac' else 'refrigeration' end) = p_category)),
  fc as (select f.id, f.reported_at, f.status, f.zone_id, a.category as cat from public.asset_faults f join public.assets a on a.id = f.asset_id
          where public.is_admin() or public.can_access_assets(f.store_code, a.category)),
  ev as (select e.fault_id, e.kind, e.to_status, e.actor_id, e.at, fc.reported_at from public.asset_fault_events e join fc on fc.id = e.fault_id),
  -- first resolution of each fault per technician in the period: the technician asked to close (approval flow)
  -- or closed it directly
  res_ev as (
    select actor_id, fault_id, min(at) as at, min(reported_at) as reported_at from ev
     where kind = 'status' and to_status in ('resolved', 'pending_close') and at >= t0 and at < t1 group by actor_id, fault_id),
  svc as (
    select performed_by as staff_id, performed_at as at, 'refrigeration' as cat from public.asset_audits x
     where public.is_admin() or public.can_access_assets(x.store_code, 'refrigeration')
    union all
    select performed_by, performed_at, 'ac' from public.asset_maintenance m join public.assets a on a.id = m.asset_id
     where m.kind = 'periodic' and (public.is_admin() or public.can_access_assets(m.store_code, 'ac'))),
  zones_of as (
    select zt.staff_id, zt.discipline, array_agg(z.code order by z.sort, z.code) as codes, array_agg(z.id) as ids
      from public.zone_technicians zt join public.zones z on z.id = zt.zone_id
     where public.is_admin() or exists (select 1 from public.stores st where st.zone_id = zt.zone_id and public.can_access_assets(st.store_code, zt.discipline))
     group by zt.staff_id, zt.discipline),
  rows as (
    select t.id, t.full_name, t.active, t.role, t.cat,
           coalesce(zo.codes, '{}') as zones,
           (select count(*) from res_ev r where r.actor_id = t.id) as resolved,
           (select round(avg(extract(epoch from r.at - r.reported_at) / 3600)::numeric, 1) from res_ev r where r.actor_id = t.id) as avg_hours,
           (select count(distinct fault_id) from ev where actor_id = t.id and kind = 'status' and to_status = 'in_progress' and at >= t0 and at < t1) as started,
           (select count(*) from ev where actor_id = t.id and kind = 'note' and at >= t0 and at < t1) as notes,
           (select count(*) from public.asset_maintenance m join public.assets a on a.id = m.asset_id where m.performed_by = t.id and m.kind = 'corrective' and m.performed_at >= t0 and m.performed_at < t1
              and (public.is_admin() or public.can_access_assets(m.store_code, a.category))) as repairs,
           (select count(*) from svc where svc.staff_id = t.id and svc.cat = t.cat and svc.at >= t0 and svc.at < t1) as service,
           (select count(*) from fc where fc.status <> 'resolved' and fc.cat = t.cat and fc.zone_id = any(coalesce(zo.ids, '{}'))) as open_now,
           (select floor(extract(epoch from now() - min(fc.reported_at)) / 86400)::int from fc
             where fc.status <> 'resolved' and fc.cat = t.cat and fc.zone_id = any(coalesce(zo.ids, '{}'))) as oldest_open_days,
           (select jsonb_agg(jsonb_build_object('week_start', w.ws,
                     'resolved', (select count(distinct e.fault_id) from ev e where e.actor_id = t.id and e.kind = 'status' and e.to_status in ('resolved', 'pending_close')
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
end $function$;

CREATE OR REPLACE FUNCTION public.my_team()
 RETURNS TABLE(staff_id uuid, full_name text, role text, active boolean, zones text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select s.id, s.full_name, s.role::text, s.active, array_agg(distinct z.code order by z.code)
    from public.staff s join public.zone_technicians zt on zt.staff_id = s.id join public.zones z on z.id = zt.zone_id
   where s.role::text in ('refrigeration_tech', 'ac_tech')
     and (public.is_admin() or (public.is_manager() and public._mm_tech_ok(public.current_staff_id(), s.id) and exists (
          select 1 from public.stores st where st.zone_id = zt.zone_id and public.can_access_assets(st.store_code, zt.discipline)))
       or (not public.is_admin() and exists (select 1 from public.stores st where st.zone_id = zt.zone_id and public.has_perm('team.view', st.store_code, zt.discipline))))
   group by s.id, s.full_name, s.role, s.active
$function$;

CREATE OR REPLACE FUNCTION public.can_upload_asset_photo(p_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.assets; v_id uuid;
begin
  if p_name !~ '^[A-Za-z0-9_-]{1,30}/[0-9a-f-]{36}/[A-Za-z0-9_.-]{1,80}$' then return false; end if;
  begin v_id := split_part(p_name, '/', 2)::uuid; exception when others then return false; end;
  select * into a from public.assets where id = v_id;
  return a.id is not null and a.active and a.store_code = split_part(p_name, '/', 1)
     and public._gate(public._legacy_can_access_assets(a.store_code, a.category) and public.my_role() <> 'technician', 'photos.upload', a.store_code, a.category, a.type_code, a.id);
end $function$;

CREATE OR REPLACE FUNCTION public.can_view_asset_photo(p_name text, p_owner text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from public.asset_photos p where p.path = p_name and public._asset_gate(p.asset_id, 'photos.view'))
      or (p_owner = auth.uid()::text and not exists (select 1 from public.asset_photos p where p.path = p_name))
$function$;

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
    to_jsonb(coalesce(new, old))->>'id',
    to_jsonb(coalesce(new, old))->>'staff_id',
    to_jsonb(coalesce(new, old))->>'role_id');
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
  -- access changes carry the admin's reason
  if nullif(current_setting('app.change_reason', true), '') is not null then
    v_detail := coalesce(v_detail, '{}'::jsonb) || jsonb_build_object('reason', current_setting('app.change_reason', true));
  end if;
  insert into public.audit_logs(actor_auth, actor_staff, action, entity, entity_id, detail)
  values (auth.uid(), public.current_staff_id(), lower(tg_op), tg_table_name, v_id, v_detail);
  return coalesce(new, old);
end $function$;


-- ── fault assignment ─────────────────────────────────────────────────
-- can this user receive (be assigned) the fault? built-in technician of the section in the branch's zone,
-- or faults.receive from a role / ALLOW; never with a DENY
create or replace function public._can_receive_fault(p_staff uuid, f public.asset_faults, p_cat text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.staff s where s.id = p_staff and s.active)
     and ( exists (select 1 from public.staff s join public.stores st on st.store_code = f.store_code
                     join public.zone_technicians zt on zt.zone_id = st.zone_id and zt.staff_id = s.id and zt.discipline = p_cat
                    where s.id = p_staff and ((s.role::text = 'refrigeration_tech' and p_cat = 'refrigeration') or (s.role::text = 'ac_tech' and p_cat = 'ac')))
        or public._dyn_allowed(p_staff, 'faults.receive', f.store_code, p_cat, f.type_code, f.asset_id, true, p_staff, f.reported_by))
     and not public._denied(p_staff, 'faults.receive', f.store_code, p_cat, f.type_code, f.asset_id, true, p_staff, f.reported_by)
$$;

create or replace function public._can_assign_fault(f public.asset_faults, p_cat text)
returns boolean language sql stable security definer set search_path = public as $$
  select public._gate(public.is_manager() and public._mm_allows(public.current_staff_id(), f.store_code, p_cat), 'faults.assign',
                      f.store_code, p_cat, f.type_code, f.asset_id)
$$;

create or replace function public.eligible_assignees(p_fault uuid)
returns table(staff_id uuid, full_name text, role text) language plpgsql stable security definer set search_path = public as $$
declare f public.asset_faults; v_cat text;
begin
  select * into f from public.asset_faults where id = p_fault;
  if f.id is null or not public.can_view_fault(f.store_code, f.asset_id, f.type_code, f.assigned_to, f.reported_by) then raise exception 'FAULT_NOT_FOUND'; end if;
  v_cat := public.fault_category(f.asset_id);
  if not public._can_assign_fault(f, v_cat) then raise exception 'NOT_AUTHORIZED'; end if;
  return query select s.id, s.full_name, s.role::text from public.staff s
    where s.active and s.role::text <> 'admin' and public._can_receive_fault(s.id, f, v_cat) order by s.full_name;
end $$;

-- assign / reassign (p_staff) or unassign (null); history event + notification to the new assignee
create or replace function public.assign_fault(p_fault uuid, p_staff uuid, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me public.staff; f public.asset_faults; t public.staff; st public.stores; v_cat text; v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null then raise exception 'NOT_AUTHORIZED'; end if;
  select * into f from public.asset_faults where id = p_fault for update;
  if f.id is null or not public.can_view_fault(f.store_code, f.asset_id, f.type_code, f.assigned_to, f.reported_by) then raise exception 'FAULT_NOT_FOUND'; end if;
  v_cat := public.fault_category(f.asset_id);
  if not public._can_assign_fault(f, v_cat) then raise exception 'NOT_AUTHORIZED'; end if;
  if f.status = 'resolved' then raise exception 'INVALID_TRANSITION'; end if;
  if length(coalesce(v_note, '')) > 500 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  if p_staff is not null then
    select * into t from public.staff where id = p_staff and active;
    if t.id is null or t.role::text = 'admin' or not public._can_receive_fault(t.id, f, v_cat) then raise exception 'ASSIGNEE_NOT_ELIGIBLE'; end if;
  end if;
  if f.assigned_to is not distinct from p_staff then return jsonb_build_object('id', f.id, 'changed', false); end if;
  update public.asset_faults set assigned_to = p_staff, assigned_at = case when p_staff is null then null else now() end, assigned_by = me.id
   where id = f.id;
  insert into public.asset_fault_events(fault_id, kind, note, actor_id, actor_name, actor_role)
  values (f.id, 'assigned', concat_ws(' — ', case when t.id is null then 'إلغاء التعيين' else 'تعيين: ' || t.full_name end, v_note),
          me.id, me.full_name, me.role::text);
  if t.id is not null and t.id <> me.id then
    select * into st from public.stores where store_code = f.store_code;
    perform public._notify(array[t.id], 'fault_assigned', 'عطل متعيّن لك — ' || coalesce(st.name, f.store_code) || ' · ' || f.asset_label,
      concat_ws(E'\n', 'الكود: ' || f.fault_code, 'المشكلة: ' || f.description, 'من: ' || me.full_name, v_note), f);
  end if;
  return jsonb_build_object('id', f.id, 'changed', true);
end $$;

-- ── admin: roles and user access (reason required, all audited) ─────
create or replace function public._scope_value_ok(p_kind text, p_value text)
returns boolean language sql stable security definer set search_path = public as $$
  select case p_kind
    when 'dept' then p_value = '*' or exists (select 1 from public.departments where code = p_value)
    when 'type' then exists (select 1 from public.asset_types where code = p_value)
    when 'zone' then p_value = '*' or exists (select 1 from public.zones where id::text = p_value)
    when 'store' then exists (select 1 from public.stores where store_code = p_value)
    when 'asset' then p_value ~ '^[0-9a-f-]{36}$' and exists (select 1 from public.assets where id::text = p_value)
    when 'mode' then p_value in ('assigned_only', 'own_only')
    else false end
$$;

create or replace function public._access_reason(p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v text := trim(coalesce(p->>'reason', ''));
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if length(v) < 3 then raise exception 'REASON_REQUIRED'; end if;
  perform set_config('app.change_reason', left(v, 300), true);
end $$;

-- permissions [{code, effect}] and scopes [{kind, value, effect}] are valid; p_strict: an ALLOW of a scoped
-- permission needs departments and a place
create or replace function public._check_access_entries(p_perms jsonb, p_scopes jsonb, p_strict boolean)
returns void language plpgsql stable security definer set search_path = public as $$
declare e jsonb;
begin
  if jsonb_typeof(p_perms) <> 'array' or jsonb_typeof(p_scopes) <> 'array' then raise exception 'INVALID_PERMISSION'; end if;
  for e in select * from jsonb_array_elements(p_perms) loop
    if not exists (select 1 from public.permissions where code = e->>'code' and grantable) or coalesce(e->>'effect', 'allow') not in ('allow', 'deny') then
      raise exception 'INVALID_PERMISSION: %', e->>'code';
    end if;
  end loop;
  if (select count(*) from jsonb_array_elements(p_perms)) <> (select count(distinct x->>'code') from jsonb_array_elements(p_perms) x) then
    raise exception 'INVALID_PERMISSION: duplicate';
  end if;
  for e in select * from jsonb_array_elements(p_scopes) loop
    if not public._scope_value_ok(e->>'kind', e->>'value') or coalesce(e->>'effect', 'allow') not in ('allow', 'deny')
       or (e->>'kind' = 'mode' and coalesce(e->>'effect', 'allow') = 'deny') then
      raise exception 'INVALID_SCOPE: % %', e->>'kind', e->>'value';
    end if;
  end loop;
  if (select count(*) from jsonb_array_elements(p_scopes)) <> (select count(distinct (x->>'kind', x->>'value')) from jsonb_array_elements(p_scopes) x) then
    raise exception 'INVALID_SCOPE: duplicate';
  end if;
  if p_strict and exists (select 1 from jsonb_array_elements(p_perms) x join public.permissions pm on pm.code = x->>'code'
                           where pm.scoped and coalesce(x->>'effect', 'allow') = 'allow')
     and not (exists (select 1 from jsonb_array_elements(p_scopes) x where x->>'kind' = 'dept' and coalesce(x->>'effect', 'allow') = 'allow')
          and exists (select 1 from jsonb_array_elements(p_scopes) x where x->>'kind' in ('zone', 'store') and coalesce(x->>'effect', 'allow') = 'allow')) then
    raise exception 'SCOPE_REQUIRED';
  end if;
end $$;

-- create / edit a role: {id?, code, name_ar, name_en, description, active, permissions, scopes, reason}
create or replace function public.save_access_role(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.access_roles; v_code text := lower(trim(coalesce(p->>'code', '')));
        v_perms jsonb := coalesce(p->'permissions', '[]'::jsonb); v_scopes jsonb := coalesce(p->'scopes', '[]'::jsonb);
begin
  perform public._access_reason(p);
  if nullif(p->>'id', '') is not null then
    begin select * into r from public.access_roles where id = (p->>'id')::uuid for update; exception when others then raise exception 'ROLE_NOT_FOUND'; end;
    if r.id is null then raise exception 'ROLE_NOT_FOUND'; end if;
    if r.system_role is not null then raise exception 'ROLE_SYSTEM'; end if;
    if v_code <> '' and v_code <> r.code then raise exception 'ROLE_CODE_FIXED'; end if;
    -- editing replaces the permission and scope lists, so both must be sent: a missing list (a half-loaded editor,
    -- a "rename only" call) is refused instead of wiping the role
    if not (p ? 'permissions' and p ? 'scopes') then raise exception 'ACCESS_LISTS_REQUIRED'; end if;
  elsif v_code !~ '^[a-z][a-z0-9_]{1,39}$' then raise exception 'INVALID_ROLE_CODE';
  elsif exists (select 1 from public.access_roles where code = v_code) then raise exception 'ROLE_CODE_TAKEN';
  end if;
  if length(trim(coalesce(p->>'name_ar', ''))) not between 1 and 80 or length(trim(coalesce(p->>'name_en', ''))) not between 1 and 80 then
    raise exception 'ROLE_NAME_REQUIRED';
  end if;
  perform public._check_access_entries(v_perms, v_scopes, coalesce((p->>'active')::boolean, r.active, true));
  if r.id is null then
    insert into public.access_roles(code, name_ar, name_en, description, active)
    values (v_code, trim(p->>'name_ar'), trim(p->>'name_en'), nullif(trim(coalesce(p->>'description', '')), ''), coalesce((p->>'active')::boolean, true))
    returning * into r;
  else
    update public.access_roles set name_ar = trim(p->>'name_ar'), name_en = trim(p->>'name_en'),
           description = nullif(trim(coalesce(p->>'description', '')), ''), active = coalesce((p->>'active')::boolean, active)
     where id = r.id returning * into r;
  end if;
  delete from public.role_permissions rp where rp.role_id = r.id
     and not exists (select 1 from jsonb_array_elements(v_perms) x where x->>'code' = rp.permission and coalesce(x->>'effect', 'allow') = rp.effect);
  insert into public.role_permissions(role_id, permission, effect)
  select r.id, x->>'code', coalesce(x->>'effect', 'allow') from jsonb_array_elements(v_perms) x on conflict do nothing;
  delete from public.role_scopes rs where rs.role_id = r.id
     and not exists (select 1 from jsonb_array_elements(v_scopes) x where x->>'kind' = rs.kind and x->>'value' = rs.value and coalesce(x->>'effect', 'allow') = rs.effect);
  insert into public.role_scopes(role_id, kind, value, effect)
  select r.id, x->>'kind', x->>'value', coalesce(x->>'effect', 'allow') from jsonb_array_elements(v_scopes) x on conflict do nothing;
  return jsonb_build_object('id', r.id, 'code', r.code);
end $$;

-- a user's roles, individual ALLOW / DENY and scopes:
-- {staff_id, roles: [role id], permissions: [{code, effect, note}], scopes: [{permission | null, kind, value, effect}], reason}
create or replace function public.set_staff_access(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; me uuid := public.current_staff_id(); v_roles jsonb := coalesce(p->'roles', '[]'::jsonb);
        v_perms jsonb := coalesce(p->'permissions', '[]'::jsonb); v_scopes jsonb := coalesce(p->'scopes', '[]'::jsonb); e jsonb; c text;
begin
  perform public._access_reason(p);
  begin select * into s from public.staff where id = (p->>'staff_id')::uuid for update; exception when others then raise exception 'STAFF_NOT_FOUND'; end;
  if s.id is null then raise exception 'STAFF_NOT_FOUND'; end if;
  if s.role::text = 'admin' then raise exception 'TARGET_IS_ADMIN'; end if;
  if jsonb_typeof(v_roles) <> 'array' or jsonb_typeof(v_scopes) <> 'array' then raise exception 'INVALID_PERMISSION'; end if;
  for e in select * from jsonb_array_elements(v_roles) loop
    if not exists (select 1 from public.access_roles where id::text = e #>> '{}' and system_role is null) then raise exception 'ROLE_NOT_FOUND'; end if;
  end loop;
  perform public._check_access_entries(v_perms, '[]'::jsonb, false);
  for e in select * from jsonb_array_elements(v_perms) loop
    if length(coalesce(e->>'note', '')) > 300 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  end loop;
  for e in select * from jsonb_array_elements(v_scopes) loop
    if nullif(e->>'permission', '') is not null and not exists (select 1 from jsonb_array_elements(v_perms) y
        where y->>'code' = e->>'permission' and coalesce(y->>'effect', 'allow') = 'allow') then
      raise exception 'INVALID_SCOPE: % %', e->>'kind', e->>'value';
    end if;
    if not public._scope_value_ok(e->>'kind', e->>'value') or coalesce(e->>'effect', 'allow') not in ('allow', 'deny')
       or (e->>'kind' = 'mode' and coalesce(e->>'effect', 'allow') = 'deny') then
      raise exception 'INVALID_SCOPE: % %', e->>'kind', e->>'value';
    end if;
  end loop;
  -- each individual ALLOW of a scoped permission needs its own departments and place
  for c in select y->>'code' from jsonb_array_elements(v_perms) y join public.permissions pm on pm.code = y->>'code'
            where pm.scoped and coalesce(y->>'effect', 'allow') = 'allow' loop
    perform public._check_access_entries(jsonb_build_array(jsonb_build_object('code', c)),
      coalesce((select jsonb_agg(jsonb_build_object('kind', x->>'kind', 'value', x->>'value', 'effect', coalesce(x->>'effect', 'allow')))
                  from jsonb_array_elements(v_scopes) x where x->>'permission' = c), '[]'::jsonb), true);
  end loop;

  delete from public.staff_roles sr where sr.staff_id = s.id and not exists (select 1 from jsonb_array_elements(v_roles) x where x #>> '{}' = sr.role_id::text);
  insert into public.staff_roles(staff_id, role_id, created_by) select s.id, (x #>> '{}')::uuid, me from jsonb_array_elements(v_roles) x on conflict do nothing;
  delete from public.staff_permissions sp where sp.staff_id = s.id
     and not exists (select 1 from jsonb_array_elements(v_perms) x where x->>'code' = sp.permission and coalesce(x->>'effect', 'allow') = sp.effect
                       and coalesce(nullif(trim(x->>'note'), ''), '') = coalesce(sp.note, ''));
  insert into public.staff_permissions(staff_id, permission, effect, note, created_by)
  select s.id, x->>'code', coalesce(x->>'effect', 'allow'), nullif(trim(coalesce(x->>'note', '')), ''), me from jsonb_array_elements(v_perms) x on conflict do nothing;
  delete from public.staff_scopes ss where ss.staff_id = s.id
     and not exists (select 1 from jsonb_array_elements(v_scopes) x where nullif(x->>'permission', '') is not distinct from ss.permission
                       and x->>'kind' = ss.kind and x->>'value' = ss.value and coalesce(x->>'effect', 'allow') = ss.effect);
  insert into public.staff_scopes(staff_id, permission, kind, value, effect)
  select s.id, nullif(x->>'permission', ''), x->>'kind', x->>'value', coalesce(x->>'effect', 'allow') from jsonb_array_elements(v_scopes) x
  on conflict on constraint staff_scopes_uniq do nothing;
  return jsonb_build_object('staff_id', s.id);
end $$;

-- everything that decides a user's access, permission by permission (admin, or the user themselves)
create or replace function public.access_preview(p_staff uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.staff;
begin
  if not (public.is_admin() or p_staff = public.current_staff_id()) then raise exception 'NOT_AUTHORIZED'; end if;
  select * into s from public.staff where id = p_staff;
  if s.id is null then raise exception 'STAFF_NOT_FOUND'; end if;
  return jsonb_build_object(
    'staff', jsonb_build_object('id', s.id, 'full_name', s.full_name, 'role', s.role, 'active', s.active),
    'roles', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'code', r.code, 'name_ar', r.name_ar, 'name_en', r.name_en, 'active', r.active) order by r.name_ar), '[]'::jsonb)
                from public.staff_roles sr join public.access_roles r on r.id = sr.role_id where sr.staff_id = s.id),
    'limits', (select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'value', value, 'effect', effect) order by kind, value), '[]'::jsonb)
                 from public.staff_scopes where staff_id = s.id and permission is null),
    'permissions', (select jsonb_agg(jsonb_build_object(
        'code', pm.code, 'category', pm.category, 'name_ar', pm.name_ar, 'name_en', pm.name_en, 'scoped', pm.scoped, 'grantable', pm.grantable,
        'builtin', pm.code = any(public._legacy_perms(s.role::text)),
        'user', (select jsonb_build_object('effect', sp.effect, 'note', sp.note) from public.staff_permissions sp where sp.staff_id = s.id and sp.permission = pm.code),
        'user_scope', (select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'value', value, 'effect', effect)), '[]'::jsonb)
                         from public.staff_scopes where staff_id = s.id and permission = pm.code),
        'roles', (select coalesce(jsonb_agg(jsonb_build_object('name_ar', r.name_ar, 'name_en', r.name_en, 'active', r.active, 'effect', rp.effect,
                     'scope', (select coalesce(jsonb_agg(jsonb_build_object('kind', rs.kind, 'value', rs.value, 'effect', rs.effect)), '[]'::jsonb)
                                 from public.role_scopes rs where rs.role_id = r.id))), '[]'::jsonb)
                    from public.staff_roles sr join public.access_roles r on r.id = sr.role_id
                    join public.role_permissions rp on rp.role_id = r.id and rp.permission = pm.code where sr.staff_id = s.id),
        'effective', case when not s.active then 'inactive' when s.role::text = 'admin' then 'allow'
                          when public._denied(s.id, pm.code, null, null, null, null, false, null, null) then 'deny'
                          when pm.code = any(public._legacy_perms(s.role::text))
                            or public._dyn_allowed(s.id, pm.code, null, null, null, null, false, null, null) then 'allow'
                          else 'none' end) order by pm.sort) from public.permissions pm));
end $$;

-- one permission for one user on one target, with the reason (admin only)
create or replace function public.access_check(p_staff uuid, p_perm text, p_store text default null, p_dept text default null, p_type text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.staff; v_role text;
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  select * into s from public.staff where id = p_staff;
  if s.id is null then raise exception 'STAFF_NOT_FOUND'; end if;
  if not exists (select 1 from public.permissions where code = p_perm) then raise exception 'INVALID_PERMISSION'; end if;
  if p_dept is null and p_type is not null then select department into p_dept from public.asset_types where code = p_type; end if;
  if not s.active then return jsonb_build_object('allowed', false, 'reason', 'inactive'); end if;
  if s.role::text = 'admin' then return jsonb_build_object('allowed', true, 'reason', 'admin'); end if;
  if exists (select 1 from public.staff_permissions where staff_id = s.id and permission = p_perm and effect = 'deny') then
    return jsonb_build_object('allowed', false, 'reason', 'user_deny');
  end if;
  select r.name_ar into v_role from public.staff_roles sr join public.access_roles r on r.id = sr.role_id and r.active and r.system_role is null
    join public.role_permissions rp on rp.role_id = r.id and rp.permission = p_perm and rp.effect = 'deny' where sr.staff_id = s.id limit 1;
  if v_role is not null then return jsonb_build_object('allowed', false, 'reason', 'role_deny', 'role', v_role); end if;
  select r.name_ar into v_role from public.staff_roles sr join public.access_roles r on r.id = sr.role_id and r.active and r.system_role is null
    join public.role_scopes rs on rs.role_id = r.id and rs.effect = 'deny'
   where sr.staff_id = s.id and (select scoped from public.permissions where code = p_perm)
     and public._scope_deny_hit(rs.kind, rs.value, p_store, p_dept, p_type, null) limit 1;
  if v_role is not null then return jsonb_build_object('allowed', false, 'reason', 'role_deny', 'role', v_role); end if;
  if public._denied(s.id, p_perm, p_store, p_dept, p_type, null, false, null, null) then
    return jsonb_build_object('allowed', false, 'reason', 'outside_limits');
  end if;
  select r.name_ar into v_role from public.staff_roles sr join public.access_roles r on r.id = sr.role_id and r.active and r.system_role is null
    join public.role_permissions rp on rp.role_id = r.id and rp.permission = p_perm and rp.effect = 'allow'
   where sr.staff_id = s.id and (not (select scoped from public.permissions where code = p_perm)
         or public._scope_ok('role', r.id, p_perm, true, p_store, p_dept, p_type, null, false, null, null, s.id)) limit 1;
  if v_role is not null then return jsonb_build_object('allowed', true, 'reason', 'role', 'role', v_role); end if;
  if public._dyn_allowed(s.id, p_perm, p_store, p_dept, p_type, null, false, null, null) then
    return jsonb_build_object('allowed', true, 'reason', 'user_allow');
  end if;
  if p_perm = any(public._legacy_perms(s.role::text)) then
    return jsonb_build_object('allowed', null, 'reason', 'builtin', 'role', s.role);    -- depends on the built-in branch / zone rules
  end if;
  return jsonb_build_object('allowed', false, 'reason', 'missing');
end $$;

-- the signed-in user's permissions (the app shows screens from it; the database still checks every action)
create or replace function public.my_access()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('role', s.role,
    'perms', coalesce((select jsonb_agg(pm.code order by pm.sort) from public.permissions pm
                        where s.role::text = 'admin'
                           or ((pm.code = any(public._legacy_perms(s.role::text))
                                or public._dyn_allowed(s.id, pm.code, null, null, null, null, false, null, null))
                               and not public._denied(s.id, pm.code, null, null, null, null, false, null, null))), '[]'::jsonb),
    'dynamic', exists (select 1 from public.staff_roles where staff_id = s.id) or exists (select 1 from public.staff_permissions where staff_id = s.id))
  from public.staff s where s.id = public.current_staff_id()
$$;

-- history of access changes (admin): roles, permissions, scopes, users' roles / overrides, role and active changes of users
create or replace function public.access_history(p_staff uuid default null, p_role uuid default null, p_limit int default 200)
returns table(id bigint, at timestamptz, actor text, action text, entity text, entity_id text, detail jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  return query
  select l.id, l.at, coalesce(st.full_name, 'system'), l.action, l.entity, l.entity_id, l.detail
    from public.audit_logs l left join public.staff st on st.id = l.actor_staff
   where (l.entity in ('access_roles', 'role_permissions', 'role_scopes', 'staff_roles', 'staff_permissions', 'staff_scopes')
          or (l.entity = 'staff' and (l.action <> 'update' or l.detail ?| array['role', 'active'])))
     and (p_staff is null or l.entity_id = p_staff::text or l.detail->>'staff_id' = p_staff::text)
     and (p_role is null or l.entity_id = p_role::text or l.detail->>'role_id' = p_role::text)
   order by l.id desc limit least(greatest(coalesce(p_limit, 200), 1), 1000);
end $$;

-- ── access to the new tables (writes only through the functions above) ──
alter table public.permissions enable row level security;
alter table public.access_roles enable row level security;
alter table public.role_permissions enable row level security;
alter table public.role_scopes enable row level security;
alter table public.staff_roles enable row level security;
alter table public.staff_permissions enable row level security;
alter table public.staff_scopes enable row level security;
grant select on public.permissions, public.access_roles, public.role_permissions, public.role_scopes,
  public.staff_roles, public.staff_permissions, public.staff_scopes to authenticated;
drop policy if exists perm_read on public.permissions;
create policy perm_read on public.permissions for select to authenticated using (public.current_staff_id() is not null);
drop policy if exists arole_read on public.access_roles;
create policy arole_read on public.access_roles for select to authenticated using (public.current_staff_id() is not null);
drop policy if exists rperm_read on public.role_permissions;
create policy rperm_read on public.role_permissions for select to authenticated
  using (public.is_admin() or exists (select 1 from public.staff_roles sr where sr.role_id = role_permissions.role_id and sr.staff_id = public.current_staff_id()));
drop policy if exists rscope_read on public.role_scopes;
create policy rscope_read on public.role_scopes for select to authenticated
  using (public.is_admin() or exists (select 1 from public.staff_roles sr where sr.role_id = role_scopes.role_id and sr.staff_id = public.current_staff_id()));
drop policy if exists sroles_read on public.staff_roles;
create policy sroles_read on public.staff_roles for select to authenticated using (public.is_admin() or staff_id = public.current_staff_id());
drop policy if exists sperm_read on public.staff_permissions;
create policy sperm_read on public.staff_permissions for select to authenticated using (public.is_admin() or staff_id = public.current_staff_id());
drop policy if exists sscope_read on public.staff_scopes;
create policy sscope_read on public.staff_scopes for select to authenticated using (public.is_admin() or staff_id = public.current_staff_id());

-- ── grants ───────────────────────────────────────────────────────────
revoke execute on function public._type_under(text, text), public._scope_deny_hit(text, text, text, text, text, uuid), public._scope_ok(text, uuid, text, boolean, text, text, text, uuid, boolean, uuid, uuid, uuid),
  public._dyn_allowed(uuid, text, text, text, text, uuid, boolean, uuid, uuid), public._denied(uuid, text, text, text, text, uuid, boolean, uuid, uuid),
  public._gate(boolean, text, text, text, text, uuid, boolean, uuid, uuid), public._perm_holders(text, text, text, text, uuid), public._legacy_perms(text),
  public._legacy_can_access_assets(text, text), public._legacy_can_work_fault(public.asset_faults), public._legacy_can_approve_close(public.asset_faults),
  public._legacy_close_approvers(public.asset_faults), public._can_receive_fault(uuid, public.asset_faults, text), public._can_assign_fault(public.asset_faults, text),
  public._scope_value_ok(text, text), public._access_reason(jsonb), public._check_access_entries(jsonb, jsonb, boolean), public._asset_perm_guard()
  from public, anon, authenticated;
revoke execute on function public.has_perm(text, text, text, text, uuid), public.can_access_asset_row(text, text, text, uuid), public._asset_gate(uuid, text),
  public.can_view_fault(text, uuid, text, uuid, uuid), public._audit_visible(text, text, text, uuid), public.eligible_assignees(uuid),
  public.assign_fault(uuid, uuid, text), public.save_access_role(jsonb), public.set_staff_access(jsonb), public.access_preview(uuid),
  public.access_check(uuid, text, text, text, text), public.my_access(), public.access_history(uuid, uuid, int)
  from public, anon;
grant execute on function public.has_perm(text, text, text, text, uuid), public.can_access_asset_row(text, text, text, uuid), public._asset_gate(uuid, text),
  public.can_view_fault(text, uuid, text, uuid, uuid), public._audit_visible(text, text, text, uuid), public.eligible_assignees(uuid),
  public.assign_fault(uuid, uuid, text), public.save_access_role(jsonb), public.set_staff_access(jsonb), public.access_preview(uuid),
  public.access_check(uuid, text, text, text, text), public.my_access(), public.access_history(uuid, uuid, int)
  to authenticated;
