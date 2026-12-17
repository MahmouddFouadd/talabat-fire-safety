-- ═══════════════════════════════════════════════════════════════════
-- Migration 35 — teams as a scope + technicians on admin-defined roles in the performance figures
--
-- A team = people of one department (a person can be in several teams), with members and leads.
-- Membership gives NO permission. It is a scope dimension: a role / user scope "team = X" makes faults (tasks)
-- count only when they are assigned to an active member of X in X's department; a "team" DENY (X or "*") removes
-- them on every path (built-in roles, role / user ALLOWs) — DENY wins.
-- Who manages teams:
--   the main admin; or "team.manage" (scoped, grantable): only teams of departments in their scope, and only
--   members whose zones are in their scope; never themselves into a team they do not lead.
--   team leads: only if the admin switches on "leads manage members" (OFF by default): add / remove plain members
--   of their own team, only people whose zones are all among the lead's zones; never leads, never themselves.
--   Nobody changes roles, permissions or scopes here (those stay in Settings → Users & access, admin only).
-- Membership history is append-only: leaving fills left_at; rows are never updated otherwise or deleted.
-- Every change goes through RPCs with a reason and lands in audit_logs.
-- Additive: no existing row is changed or deleted. Safe to run again.
-- ═══════════════════════════════════════════════════════════════════

-- ── 1. permission ────────────────────────────────────────────────────
insert into public.permissions(code, category, name_ar, name_en, scoped, grantable, sensitive, sort) values
  ('team.manage', 'team', 'إدارة الفرق والأعضاء', 'Manage teams and members', true, true, true, 71)
on conflict (code) do nothing;

-- ── 2. tables ────────────────────────────────────────────────────────
create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  department text not null references public.departments(code),
  active boolean not null default true,
  created_by uuid references public.staff(id) on delete set null,
  updated_by uuid references public.staff(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists teams_name_key on public.teams(department, lower(trim(name))) where active;

create table if not exists public.team_members (
  id bigint generated always as identity primary key,
  team_id uuid not null references public.teams(id),
  staff_id uuid not null references public.staff(id),
  role text not null default 'member' check (role in ('member', 'lead')),
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  added_by uuid references public.staff(id) on delete set null,
  removed_by uuid references public.staff(id) on delete set null,
  reason text not null check (length(trim(reason)) between 3 and 300),
  remove_reason text check (remove_reason is null or length(trim(remove_reason)) between 3 and 300),
  check (left_at is null or left_at >= joined_at)
);
create unique index if not exists team_members_active_key on public.team_members(team_id, staff_id) where left_at is null;
create index if not exists team_members_staff_idx on public.team_members(staff_id) where left_at is null;

-- history: a row can only be closed once (left_at, removed_by, remove_reason); never changed otherwise, never deleted
create or replace function public._team_member_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'HISTORY_IS_APPEND_ONLY'; end if;
  if old.left_at is not null
     or (new.id, new.team_id, new.staff_id, new.role, new.joined_at, new.added_by, new.reason)
        is distinct from (old.id, old.team_id, old.staff_id, old.role, old.joined_at, old.added_by, old.reason)
     or new.left_at is null then
    raise exception 'HISTORY_IS_APPEND_ONLY';
  end if;
  return new;
end $$;
drop trigger if exists trg_team_member_guard on public.team_members;
create trigger trg_team_member_guard before update or delete on public.team_members for each row execute function public._team_member_guard();

-- one-row settings: team leads manage members — OFF until the admin switches it on
create table if not exists public.team_settings (
  id boolean primary key default true check (id),
  leads_manage_members boolean not null default false,
  updated_by uuid references public.staff(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.team_settings(id) values (true) on conflict (id) do nothing;
create or replace function public._team_settings_touch() returns trigger language plpgsql security definer set search_path = public as $$
begin new.updated_at := now(); new.updated_by := public.current_staff_id(); return new; end $$;
drop trigger if exists trg_touch on public.team_settings;
create trigger trg_touch before update on public.team_settings for each row execute function public._team_settings_touch();

drop trigger if exists trg_audit on public.teams;
create trigger trg_audit after insert or update or delete on public.teams for each row execute function public.audit_row();
drop trigger if exists trg_audit on public.team_members;
create trigger trg_audit after insert or update or delete on public.team_members for each row execute function public.audit_row();
drop trigger if exists trg_audit on public.team_settings;
create trigger trg_audit after insert or update or delete on public.team_settings for each row execute function public.audit_row();

-- ── 3. scope kind "team" (value: a team id, or "*" = any team of the department) ───────────
alter table public.role_scopes drop constraint if exists role_scopes_kind_check;
alter table public.role_scopes add constraint role_scopes_kind_check check (kind in ('dept', 'type', 'zone', 'store', 'asset', 'mode', 'team'));
alter table public.staff_scopes drop constraint if exists staff_scopes_kind_check;
alter table public.staff_scopes add constraint staff_scopes_kind_check check (kind in ('dept', 'type', 'zone', 'store', 'asset', 'mode', 'team'));

-- is the task's assignee an active member of team p_value ("*" = of any active team) of the task's department
create or replace function public._team_hit(p_value text, p_dept text, p_assignee uuid) returns boolean language sql stable as $$
  select p_assignee is not null and exists (
    select 1 from public.team_members m join public.teams t on t.id = m.team_id and t.active
     where m.staff_id = p_assignee and m.left_at is null and (p_value = '*' or t.id::text = p_value)
       and (p_dept is null or t.department = p_dept))
$$;

-- the zones a person works in: their staff zone and their zone-technician zones
create or replace function public._staff_zones(p_staff uuid) returns uuid[] language sql stable as $$
  select coalesce(array_agg(distinct z), '{}') from (
    select zone_id z from public.staff where id = p_staff and zone_id is not null
    union select zone_id from public.zone_technicians where staff_id = p_staff) x
$$;

-- may the caller manage team T (and, when given, add / remove person P in it)?
--   admin → yes; "team.manage" → T's department in their scope and every zone of P in their scope (P without a zone: no)
--   lead of T, only with the setting on, plain members only, P's zones all among the lead's zones; never themselves
create or replace function public._team_can(p_team public.teams, p_person uuid, p_role text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare me public.staff; zs uuid[];
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null then return false; end if;
  if me.role::text = 'admin' then return true; end if;
  if p_person = me.id and not exists (select 1 from public.team_members where team_id = p_team.id and staff_id = me.id and left_at is null and role = 'lead') then
    return false;                                   -- never into (or out of) a team one does not lead
  end if;
  zs := case when p_person is null then '{}' else public._staff_zones(p_person) end;
  if public._gate(false, 'team.manage', null, p_team.department)
     and (p_person is null or (cardinality(zs) > 0 and not exists (
           select 1 from unnest(zs) z where not exists (
             select 1 from public.stores st where st.zone_id = z and public._gate(false, 'team.manage', st.store_code, p_team.department))))) then
    return true;
  end if;
  -- team lead (setting on): plain members of their own team, never themselves, never leads
  return p_person is not null and p_person <> me.id and coalesce(p_role, 'member') = 'member'
     and (select leads_manage_members from public.team_settings where id)
     and exists (select 1 from public.team_members where team_id = p_team.id and staff_id = me.id and left_at is null and role = 'lead')
     and not exists (select 1 from public.team_members where team_id = p_team.id and staff_id = p_person and left_at is null and role = 'lead')
     and cardinality(zs) > 0 and zs <@ public._staff_zones(me.id)
     and not public._denied(me.id, 'team.manage', null, p_team.department, null, null, false, null, null);
end $$;

-- ── 4. RLS: read for the admin, team managers in scope, and the team's own members; no direct writes ──
-- (membership looked up outside RLS, so the members policy does not read itself)
create or replace function public._my_team_ids() returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(team_id), '{}') from public.team_members where staff_id = public.current_staff_id() and left_at is null
$$;
alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.team_settings enable row level security;
drop policy if exists teams_read on public.teams;
create policy teams_read on public.teams for select to authenticated using (
  public.is_admin() or public.has_perm('team.manage', null, department)
  or id = any(public._my_team_ids()));
drop policy if exists team_members_read on public.team_members;
create policy team_members_read on public.team_members for select to authenticated using (
  exists (select 1 from public.teams t where t.id = team_members.team_id and (public.is_admin() or public.has_perm('team.manage', null, t.department)
    or t.id = any(public._my_team_ids()))));
drop policy if exists team_settings_read on public.team_settings;
create policy team_settings_read on public.team_settings for select to authenticated using (true);
drop policy if exists team_settings_admin on public.team_settings;
create policy team_settings_admin on public.team_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.teams, public.team_members, public.team_settings from anon, authenticated;
grant select on public.teams, public.team_members, public.team_settings to authenticated;
grant update (leads_manage_members) on public.team_settings to authenticated;              -- RLS: the admin only
grant all on public.teams, public.team_members, public.team_settings to service_role;

-- ── 5. RPCs (reason required; audit log) ─────────────────────────────
create or replace function public._team_reason(p jsonb) returns text language plpgsql as $$
declare v text := trim(coalesce(p->>'reason', ''));
begin
  if length(v) < 3 then raise exception 'REASON_REQUIRED'; end if;
  perform set_config('app.change_reason', left(v, 300), true);
  return left(v, 300);
end $$;

create or replace function public.save_team(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.current_staff_id(); t public.teams; v_id uuid; v_name text := trim(coalesce(p->>'name', '')); v_dept text := p->>'department';
begin
  perform public._team_reason(p);
  if me is null then raise exception 'NOT_AUTHORIZED'; end if;
  if length(v_name) not between 1 and 80 then raise exception 'INVALID_SETTING: name'; end if;
  if not exists (select 1 from public.departments where code = v_dept and source in ('assets', 'none')) then raise exception 'INVALID_SETTING: department'; end if;
  begin v_id := nullif(p->>'id', '')::uuid; exception when others then raise exception 'TEAM_NOT_FOUND'; end;
  if v_id is not null then
    select * into t from public.teams where id = v_id;
    if t.id is null then raise exception 'TEAM_NOT_FOUND'; end if;
    -- the current department and the new one must both be in the caller's scope
    if not public._team_can(t, null, null) then raise exception 'NOT_AUTHORIZED'; end if;
  end if;
  t.department := v_dept;
  if not public._team_can(t, null, null) or (not public.is_admin() and not public._gate(false, 'team.manage', null, v_dept)) then raise exception 'NOT_AUTHORIZED'; end if;
  if exists (select 1 from public.teams where active and department = v_dept and lower(trim(name)) = lower(v_name) and id is distinct from v_id) then raise exception 'TEAM_NAME_TAKEN'; end if;
  if v_id is null then
    insert into public.teams(name, department, active, created_by, updated_by) values (v_name, v_dept, coalesce((p->>'active')::boolean, true), me, me) returning id into v_id;
  else
    update public.teams set name = v_name, department = v_dept, active = coalesce((p->>'active')::boolean, active), updated_by = me, updated_at = now() where id = v_id;
  end if;
  return v_id;
end $$;

create or replace function public.add_team_member(p jsonb) returns bigint language plpgsql security definer set search_path = public as $$
declare me uuid := public.current_staff_id(); t public.teams; v_staff uuid; v_role text := coalesce(p->>'role', 'member'); v_reason text; v_id bigint;
begin
  v_reason := public._team_reason(p);
  begin select * into t from public.teams where id = (p->>'team_id')::uuid and active; exception when others then raise exception 'TEAM_NOT_FOUND'; end;
  if t.id is null then raise exception 'TEAM_NOT_FOUND'; end if;
  begin v_staff := (p->>'staff_id')::uuid; exception when others then raise exception 'STAFF_NOT_FOUND'; end;
  if not exists (select 1 from public.staff where id = v_staff and active) then raise exception 'STAFF_NOT_FOUND'; end if;
  if v_role not in ('member', 'lead') then raise exception 'INVALID_SETTING: role'; end if;
  if me is null or not public._team_can(t, v_staff, v_role) then raise exception 'NOT_AUTHORIZED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('team:' || t.id::text, 0));
  if exists (select 1 from public.team_members where team_id = t.id and staff_id = v_staff and left_at is null) then raise exception 'ALREADY_MEMBER'; end if;
  insert into public.team_members(team_id, staff_id, role, added_by, reason) values (t.id, v_staff, v_role, me, v_reason) returning id into v_id;
  return v_id;
end $$;

create or replace function public.remove_team_member(p jsonb) returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.current_staff_id(); t public.teams; m public.team_members; v_reason text;
begin
  v_reason := public._team_reason(p);
  begin select * into t from public.teams where id = (p->>'team_id')::uuid; exception when others then raise exception 'TEAM_NOT_FOUND'; end;
  if t.id is null then raise exception 'TEAM_NOT_FOUND'; end if;
  begin select * into m from public.team_members where team_id = t.id and staff_id = (p->>'staff_id')::uuid and left_at is null; exception when others then raise exception 'STAFF_NOT_FOUND'; end;
  if m.id is null then raise exception 'NOT_MEMBER'; end if;
  if me is null or not public._team_can(t, m.staff_id, m.role) then raise exception 'NOT_AUTHORIZED'; end if;
  update public.team_members set left_at = now(), removed_by = me, remove_reason = v_reason where id = m.id;
end $$;

-- ── 6. the scope checks learn "team" (DENY on every path; ALLOW narrows tasks) ──
CREATE OR REPLACE FUNCTION public._scope_value_ok(p_kind text, p_value text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case p_kind
    when 'dept' then p_value = '*' or exists (select 1 from public.departments where code = p_value)
    when 'type' then exists (select 1 from public.asset_types where code = p_value)
    when 'zone' then p_value = '*' or exists (select 1 from public.zones where id::text = p_value)
    when 'store' then exists (select 1 from public.stores where store_code = p_value)
    when 'asset' then p_value ~ '^[0-9a-f-]{36}$' and exists (select 1 from public.assets where id::text = p_value)
    when 'mode' then p_value in ('assigned_only', 'own_only')
    when 'team' then p_value = '*' or exists (select 1 from public.teams where id::text = p_value)
    else false end
$function$;
CREATE OR REPLACE FUNCTION public._scope_ok(p_src text, p_owner uuid, p_perm text, p_strict boolean, p_store text, p_dept text, p_type text, p_asset uuid, p_task boolean, p_assignee uuid, p_rec_owner uuid, p_me uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with s as (
    select kind, value, effect from public.role_scopes where p_src = 'role' and role_id = p_owner
    union all
    select kind, value, effect from public.staff_scopes
     where p_src in ('grant', 'limit') and staff_id = p_owner and permission is not distinct from (case when p_src = 'grant' then p_perm end)),
  a as (select kind, value from s where effect = 'allow'),
  z as (select (select zone_id::text from public.stores where store_code = p_store) as zone)
  select not exists (select 1 from s where s.effect = 'deny' and (public._scope_deny_hit(s.kind, s.value, p_store, p_dept, p_type, p_asset)
                                                   or (s.kind = 'team' and coalesce(p_task, false) and public._team_hit(s.value, p_dept, p_assignee))))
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
     -- team: a task counts only when assigned to an active member of an allowed team of the task's department
     and (not coalesce(p_task, false) or not exists (select 1 from a where kind = 'team')
          or exists (select 1 from a where kind = 'team' and public._team_hit(a.value, p_dept, p_assignee)))
$function$;
CREATE OR REPLACE FUNCTION public._denied(p_staff uuid, p_perm text, p_store text, p_dept text, p_type text, p_asset uuid, p_task boolean, p_assignee uuid, p_rec_owner uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from public.staff_permissions where staff_id = p_staff and permission = p_perm and effect = 'deny')
      or exists (select 1 from public.staff_roles sr join public.access_roles r on r.id = sr.role_id and r.active and r.system_role is null
                   join public.role_permissions rp on rp.role_id = r.id and rp.permission = p_perm and rp.effect = 'deny'
                  where sr.staff_id = p_staff)
      -- a scope DENY in any active role of the user: evaluated on its own, so it also restricts built-in access and
      -- ALLOWs from other roles / the user (DENY wins on every path)
      or (coalesce((select scoped from public.permissions where code = p_perm), true)
          and exists (select 1 from public.staff_roles sr join public.access_roles r on r.id = sr.role_id and r.active and r.system_role is null
                        join public.role_scopes rs on rs.role_id = r.id and rs.effect = 'deny'
                       where sr.staff_id = p_staff and (public._scope_deny_hit(rs.kind, rs.value, p_store, p_dept, p_type, p_asset)
                                                     or (rs.kind = 'team' and coalesce(p_task, false) and public._team_hit(rs.value, p_dept, p_assignee)))))
      or (coalesce((select scoped from public.permissions where code = p_perm), true)
          and exists (select 1 from public.staff_scopes where staff_id = p_staff and permission is null)
          and not public._scope_ok('limit', p_staff, null, false, p_store, p_dept, p_type, p_asset, p_task, p_assignee, p_rec_owner, p_staff))
$function$;

-- ── 7. technicians in performance and "my team": built-in technicians of a department, and zone technicians on admin-defined roles ──
CREATE OR REPLACE FUNCTION public.my_team()
 RETURNS TABLE(staff_id uuid, full_name text, role text, active boolean, zones text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select s.id, s.full_name, s.role::text, s.active, array_agg(distinct z.code order by z.code)
    from public.staff s join public.zone_technicians zt on zt.staff_id = s.id join public.zones z on z.id = zt.zone_id
   where (s.role::text in (select d.builtin_role from public.departments d where d.builtin_role is not null) or s.role::text = 'custom')
     and (public.is_admin() or (public.is_manager() and public._mm_tech_ok(public.current_staff_id(), s.id) and exists (
          select 1 from public.stores st where st.zone_id = zt.zone_id and public.can_access_assets(st.store_code, zt.discipline)))
       or (not public.is_admin() and exists (select 1 from public.stores st where st.zone_id = zt.zone_id and public.has_perm('team.view', st.store_code, zt.discipline))))
   group by s.id, s.full_name, s.role, s.active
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
  if p_category is not null and not exists (select 1 from public.departments where code = p_category and source = 'assets') then raise exception 'INVALID_CATEGORY'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'INVALID_RANGE'; end if;
  t0 := (p_from::timestamp at time zone 'Africa/Cairo'); t1 := ((p_to + 1)::timestamp at time zone 'Africa/Cairo');
  w_last := public.week_start_of(p_to); w_first := w_last - 49;

  with techs as (
    -- built-in technicians: the department of their role; technicians on admin-defined roles: each department they are a zone technician of
    select s.id, s.full_name, s.active, s.role::text as role, d.code as cat
      from public.staff s join public.departments d on d.builtin_role = s.role::text
     where (public.is_admin() or s.id in (select t.staff_id from public.my_team() t))
       and (p_category is null or d.code = p_category)
    union
    select s.id, s.full_name, s.active, s.role::text, zt.discipline
      from public.staff s join public.zone_technicians zt on zt.staff_id = s.id
     where s.role::text = 'custom'
       and (public.is_admin() or s.id in (select t.staff_id from public.my_team() t))
       and (p_category is null or zt.discipline = p_category)),
  fc as (select f.id, f.reported_at, f.status, f.zone_id, a.category as cat from public.asset_faults f join public.assets a on a.id = f.asset_id
          where public.is_admin() or public.can_access_assets(f.store_code, a.category)),
  ev as (select e.fault_id, e.kind, e.to_status, e.actor_id, e.at, fc.reported_at from public.asset_fault_events e join fc on fc.id = e.fault_id),
  -- first resolution of each fault per technician in the period: the technician asked to close (approval flow)
  -- or closed it directly
  res_ev as (
    select actor_id, fault_id, min(at) as at, min(reported_at) as reported_at from ev
     where kind = 'status' and to_status in ('resolved', 'pending_close') and at >= t0 and at < t1 group by actor_id, fault_id),
  svc as (
    select x.performed_by as staff_id, x.performed_at as at, a.category as cat from public.asset_audits x join public.assets a on a.id = x.asset_id
     where public.is_admin() or public.can_access_assets(x.store_code, a.category)
    union all
    select performed_by, performed_at, a.category from public.asset_maintenance m join public.assets a on a.id = m.asset_id
     where m.kind = 'periodic' and (public.is_admin() or public.can_access_assets(m.store_code, a.category))),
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

-- ── 8. grants ────────────────────────────────────────────────────────
revoke execute on function public._team_hit(text, text, uuid), public._staff_zones(uuid), public._team_can(public.teams, uuid, text),
  public._team_member_guard(), public._team_settings_touch(), public._team_reason(jsonb) from public, anon, authenticated;
-- used by the read policies (returns only the caller's own teams)
revoke execute on function public._my_team_ids() from public, anon;
grant execute on function public._my_team_ids() to authenticated;
revoke execute on function public.save_team(jsonb), public.add_team_member(jsonb), public.remove_team_member(jsonb) from public, anon;
grant execute on function public.save_team(jsonb), public.add_team_member(jsonb), public.remove_team_member(jsonb) to authenticated;
