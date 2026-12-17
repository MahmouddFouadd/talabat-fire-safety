-- ═══════════════════════════════════════════════════════════════════
-- Migration 27 — maintenance & facilities policies, all managed from Settings
--  A. Preventive-maintenance plans: interval in days / weeks / months per unit type, optional interval for
--     one unit (asset_plan_overrides), "approved" flag (existing plans start NOT approved: their values were
--     never confirmed, so they produce no due dates until the admin approves real ones), next-due basis
--     (last service | fixed schedule), effect of a change (immediately | from the next cycle).
--  B. Checklist audits may count as preventive service, per kind (scheduled / spot / fault-linked) as set in
--     Settings. Decided once, when the audit is final, and the reason is stored on the audit.
--  C. Fault closing policy: direct | maintenance manager approves | admin approves; optional photo rules
--     (repair photos after / before). Return with a reason. Every step stays in the fault log.
--  D. Maintenance manager: scope per person (sections, zones, branches; "deny" rows win), capabilities from
--     settings. Uses the same can_access_assets rule as every table and function.
--  E. Branch activation through a checked function with a reason and an impact summary.
--  F. New settings validated by the database; defaults; audit-logged like every setting.
-- Additive: no row is deleted; existing plan values are kept (only marked "not approved"). Safe to run again.
-- ═══════════════════════════════════════════════════════════════════

-- ── F. settings (keys, validation, defaults) ─────────────────────────
alter table public.app_settings drop constraint if exists app_settings_key_check;
alter table public.app_settings add constraint app_settings_key_check check (key in (
  'app_name_ar', 'app_name_en', 'login_message_ar', 'login_message_en',
  'overdue_days', 'require_remarks_on_issue', 'session_idle_minutes', 'week_deadline_dow', 'tech_store_scope',
  'audit_review_mode', 'audit_allow_drafts', 'audit_self_review', 'audit_max_photos',
  'fault_close_policy', 'fault_close_require_photo', 'fault_close_require_before_photo',
  'pm_count_scheduled_audits', 'pm_count_spot_audits', 'pm_count_fault_audits',
  'mm_can_review_audits', 'mm_can_approve_fault_close', 'mm_can_reopen_faults',
  'notify_managers_on_fault', 'notify_branch_manager_on_audit_fault'));

create or replace function public.setting_defaults() returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'app_name_ar', 'إدارة الصيانة والسلامة', 'app_name_en', 'Maintenance & Safety',
    'login_message_ar', 'سجّل دخولك باسم المستخدم وكلمة المرور', 'login_message_en', 'Sign in with your username and password',
    'overdue_days', 7, 'require_remarks_on_issue', false, 'session_idle_minutes', 480, 'week_deadline_dow', 6,
    'tech_store_scope', 'assigned',
    'audit_review_mode', 'template', 'audit_allow_drafts', true, 'audit_self_review', false, 'audit_max_photos', 4,
    'fault_close_policy', 'manager', 'fault_close_require_photo', false, 'fault_close_require_before_photo', false,
    'pm_count_scheduled_audits', false, 'pm_count_spot_audits', false, 'pm_count_fault_audits', false,
    'mm_can_review_audits', true, 'mm_can_approve_fault_close', true, 'mm_can_reopen_faults', false,
    'notify_managers_on_fault', true, 'notify_branch_manager_on_audit_fault', true)
$$;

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
    when 'require_remarks_on_issue', 'audit_allow_drafts', 'audit_self_review',
         'fault_close_require_photo', 'fault_close_require_before_photo',
         'pm_count_scheduled_audits', 'pm_count_spot_audits', 'pm_count_fault_audits',
         'mm_can_review_audits', 'mm_can_approve_fault_close', 'mm_can_reopen_faults',
         'notify_managers_on_fault', 'notify_branch_manager_on_audit_fault' then
      if t <> 'boolean' then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'tech_store_scope' then
      if v #>> '{}' not in ('assigned', 'zone') then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'audit_review_mode' then
      if t <> 'string' or v #>> '{}' not in ('template', 'always', 'never') then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'audit_max_photos' then
      if t <> 'number' or (v #>> '{}')::numeric not in (1, 2, 3, 4, 5, 6, 7, 8, 9, 10) then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'fault_close_policy' then
      if t <> 'string' or v #>> '{}' not in ('direct', 'manager', 'admin') then raise exception 'INVALID_SETTING: %', new.key; end if;
    else null;
  end case;
  return new;
end $$;

insert into public.app_settings(key, value)
select k, public.setting_defaults()->k from unnest(array['fault_close_policy', 'fault_close_require_photo', 'fault_close_require_before_photo',
  'pm_count_scheduled_audits', 'pm_count_spot_audits', 'pm_count_fault_audits', 'mm_can_review_audits', 'mm_can_approve_fault_close',
  'mm_can_reopen_faults', 'notify_managers_on_fault', 'notify_branch_manager_on_audit_fault']) k
on conflict (key) do nothing;

-- ── A. plans ─────────────────────────────────────────────────────────
alter table public.maintenance_plans drop constraint if exists maintenance_plans_type_code_check;
alter table public.maintenance_plans add constraint maintenance_plans_type_code_check check (type_code ~ '^[A-Z]{2,10}$');
alter table public.maintenance_plans add column if not exists interval_value int;
alter table public.maintenance_plans add column if not exists interval_unit text not null default 'day';
alter table public.maintenance_plans add column if not exists approved boolean not null default false;
alter table public.maintenance_plans add column if not exists approved_by uuid references public.staff(id) on delete set null;
alter table public.maintenance_plans add column if not exists approved_at timestamptz;
alter table public.maintenance_plans add column if not exists due_basis text not null default 'last_service';
alter table public.maintenance_plans add column if not exists change_effect text not null default 'immediate';
alter table public.maintenance_plans add column if not exists anchor_date date;
alter table public.maintenance_plans add column if not exists prev_interval_value int;
alter table public.maintenance_plans add column if not exists prev_interval_unit text;
alter table public.maintenance_plans add column if not exists changed_at timestamptz;
update public.maintenance_plans set interval_value = interval_days where interval_value is null;   -- keep today's numbers; approved stays false
alter table public.maintenance_plans alter column interval_value set not null;
do $$ begin
  alter table public.maintenance_plans add constraint mp_unit_chk check (interval_unit in ('day', 'week', 'month'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.maintenance_plans add constraint mp_value_chk check (
    (interval_unit = 'day' and interval_value between 1 and 730) or (interval_unit = 'week' and interval_value between 1 and 104)
    or (interval_unit = 'month' and interval_value between 1 and 36));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.maintenance_plans add constraint mp_basis_chk check (due_basis in ('last_service', 'schedule') and change_effect in ('immediate', 'next_cycle'));
exception when duplicate_object then null; end $$;
alter table public.maintenance_plans drop constraint if exists maintenance_plans_interval_days_check;

-- approximate length in days (only for old screens and sorting; dates are always computed with real calendar units)
create or replace function public._interval_days(v int, u text) returns int language sql immutable as $$
  select case u when 'week' then v * 7 when 'month' then v * 30 else v end
$$;

-- stamp who changed a plan; a change of interval keeps the previous one (for "from the next cycle") and
-- needs a fresh approval unless the same save approves it
create or replace function public._plan_stamp() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.interval_days is distinct from old.interval_days and new.interval_value is not distinct from old.interval_value then
    new.interval_value := new.interval_days; new.interval_unit := 'day';           -- an old screen wrote days only
  end if;
  new.interval_value := coalesce(new.interval_value, new.interval_days);
  new.interval_days := public._interval_days(new.interval_value, new.interval_unit);
  if tg_op = 'UPDATE' and (new.interval_value, new.interval_unit) is distinct from (old.interval_value, old.interval_unit) then
    new.prev_interval_value := old.interval_value; new.prev_interval_unit := old.interval_unit; new.changed_at := now();
    -- a new interval needs a new approval, unless this same save approves it (save_maintenance_plan sets approved_at)
    if new.approved_at is not distinct from old.approved_at then new.approved := false; end if;
  end if;
  if new.approved and (tg_op = 'INSERT' or not old.approved or new.approved_at is distinct from old.approved_at) then
    new.approved_by := public.current_staff_id(); new.approved_at := coalesce(new.approved_at, now());
  end if;
  if not new.approved then new.approved_by := null; new.approved_at := null; end if;
  if new.due_basis = 'schedule' and new.anchor_date is null then new.anchor_date := public.cairo_today(); end if;
  new.updated_by := public.current_staff_id(); new.updated_at := now();
  return new;
end $$;

-- one unit with its own interval instead of its type's
create table if not exists public.asset_plan_overrides (
  asset_id       uuid primary key references public.assets(id),
  interval_value int not null,
  interval_unit  text not null check (interval_unit in ('day', 'week', 'month')),
  active         boolean not null default true,
  reason         text check (reason is null or length(reason) <= 500),
  updated_by     uuid references public.staff(id) on delete set null,
  updated_at     timestamptz not null default now(),
  check ((interval_unit = 'day' and interval_value between 1 and 730) or (interval_unit = 'week' and interval_value between 1 and 104)
         or (interval_unit = 'month' and interval_value between 1 and 36))
);
alter table public.asset_plan_overrides enable row level security;
drop policy if exists apo_read on public.asset_plan_overrides;
create policy apo_read on public.asset_plan_overrides for select to authenticated using (public.can_access_asset_id(asset_id));
drop policy if exists apo_admin on public.asset_plan_overrides;
create policy apo_admin on public.asset_plan_overrides for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update on public.asset_plan_overrides to authenticated;    -- RLS: admin only writes; no delete (switch off)
revoke delete on public.asset_plan_overrides from authenticated;
grant all on public.asset_plan_overrides to service_role;
create or replace function public._apo_stamp() returns trigger language plpgsql security definer set search_path = public as $$
begin new.updated_by := public.current_staff_id(); new.updated_at := now(); return new; end $$;
drop trigger if exists trg_apo_stamp on public.asset_plan_overrides;
create trigger trg_apo_stamp before insert or update on public.asset_plan_overrides for each row execute function public._apo_stamp();
drop trigger if exists trg_audit on public.asset_plan_overrides;
create trigger trg_audit after insert or update or delete on public.asset_plan_overrides for each row execute function public.audit_row();

-- calendar arithmetic
create or replace function public._add_interval(d date, v int, u text, k int default 1) returns date language sql immutable as $$
  select case u when 'month' then (d + make_interval(months => v * k))::date when 'week' then d + 7 * v * k else d + v * k end
$$;
-- first schedule date strictly after p_after (anchor, anchor + 1 interval, …); p_after null → the anchor itself
create or replace function public._next_slot(p_anchor date, v int, u text, p_after date) returns date language plpgsql immutable as $$
declare k int; d date;
begin
  if p_after is null or p_after < p_anchor then return p_anchor; end if;
  if u = 'month' then
    k := greatest(0, ((extract(year from p_after) - extract(year from p_anchor)) * 12 + extract(month from p_after) - extract(month from p_anchor))::int / v - 1);
  else
    k := greatest(0, (p_after - p_anchor) / public._interval_days(v, u) - 1);
  end if;
  loop
    d := public._add_interval(p_anchor, v, u, k);
    exit when d > p_after;
    k := k + 1;
  end loop;
  return d;
end $$;

-- ── B. audits counting as preventive service ─────────────────────────
alter table public.checklist_audits add column if not exists pm_counted boolean not null default false;
alter table public.checklist_audits add column if not exists pm_reason text;

create or replace function public._audit_pm_decide() returns trigger language plpgsql security definer set search_path = public as $$
declare k text;
begin
  -- decided once, when the audit becomes final; never again (no double update of the due date)
  if new.status in ('approved', 'closed') and old.status is distinct from new.status and new.pm_reason is null then
    k := case new.kind when 'scheduled' then 'pm_count_scheduled_audits' when 'fault_linked' then 'pm_count_fault_audits' else 'pm_count_spot_audits' end;
    if (public.setting(k) #>> '{}')::boolean then
      new.pm_counted := true;
      new.pm_reason := 'counted: ' || new.kind || ' audits count as preventive service (' || k || ' = true) at ' || to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI');
    else
      new.pm_counted := false;
      new.pm_reason := 'not counted: ' || new.kind || ' audits do not count as preventive service (' || k || ' = false)';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_audit_pm on public.checklist_audits;
create trigger trg_audit_pm before update on public.checklist_audits for each row execute function public._audit_pm_decide();

-- ── A/B. due list: effective plan per unit, approved plans only ──────
drop function if exists public.maintenance_due(text);
create function public.maintenance_due(p_category text default null) returns table (
  asset_id uuid, store_code text, store_name text, zone_id uuid, category text, type_code text, label text,
  last_service timestamptz, interval_days int, due_date date, days_overdue int, status text,
  interval_value int, interval_unit text, plan_source text, due_basis text)
language sql stable security definer set search_path = public as $$
  with u as (
    select a.id, a.store_code, a.category, a.type_code, a.label, s.name sname, s.zone_id szone,
           greatest(
             case when a.category = 'ac' then (select max(m.performed_at) from public.asset_maintenance m where m.asset_id = a.id and m.kind = 'periodic')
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
$$;

-- admin saves a type plan (approval is explicit)
create or replace function public.save_maintenance_plan(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if coalesce(p->>'type_code', '') !~ '^[A-Z]{2,10}$' then raise exception 'INVALID_SETTING: type_code'; end if;
  insert into public.maintenance_plans(type_code, interval_days, interval_value, interval_unit, active, approved, due_basis, change_effect, anchor_date)
  values (p->>'type_code', 1, (p->>'interval_value')::int, coalesce(p->>'interval_unit', 'day'), coalesce((p->>'active')::boolean, true),
          coalesce((p->>'approved')::boolean, false), coalesce(p->>'due_basis', 'last_service'), coalesce(p->>'change_effect', 'immediate'),
          nullif(p->>'anchor_date', '')::date)
  on conflict (type_code) do update set interval_value = excluded.interval_value, interval_unit = excluded.interval_unit, active = excluded.active,
    approved = excluded.approved, approved_at = case when excluded.approved then clock_timestamp() end, due_basis = excluded.due_basis, change_effect = excluded.change_effect,
    anchor_date = coalesce(excluded.anchor_date, public.maintenance_plans.anchor_date);
exception when check_violation then raise exception 'INVALID_SETTING: plan';
end $$;

-- ── C. fault closing policy ──────────────────────────────────────────
alter table public.asset_faults drop constraint if exists asset_faults_status_check;
alter table public.asset_faults add constraint asset_faults_status_check check (status in ('open', 'in_progress', 'pending_close', 'resolved'));
alter table public.asset_faults add column if not exists close_requested_by uuid references public.staff(id) on delete set null;
alter table public.asset_faults add column if not exists close_requested_at timestamptz;
alter table public.asset_faults add column if not exists approved_by uuid references public.staff(id) on delete set null;
alter table public.asset_faults add column if not exists approver_name text;
alter table public.asset_faults add column if not exists approved_at timestamptz;

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('fault_new', 'fault_status', 'fault_close_request', 'audit_review', 'audit_returned', 'audit_approved'));

-- ── D. maintenance manager scope ─────────────────────────────────────
create table if not exists public.manager_scopes (
  id         bigserial primary key,
  staff_id   uuid not null references public.staff(id),
  kind       text not null check (kind in ('discipline', 'zone', 'store')),
  value      text not null check (length(value) between 1 and 60),
  effect     text not null default 'allow' check (effect in ('allow', 'deny')),
  created_by uuid references public.staff(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (staff_id, kind, value)
);
alter table public.manager_scopes enable row level security;
drop policy if exists ms_read on public.manager_scopes;
create policy ms_read on public.manager_scopes for select to authenticated using (public.is_admin() or staff_id = public.current_staff_id());
drop policy if exists ms_admin on public.manager_scopes;
create policy ms_admin on public.manager_scopes for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.manager_scopes to authenticated;   -- RLS: admin only writes
grant all on public.manager_scopes to service_role;
grant usage, select on all sequences in schema public to service_role, authenticated;
drop trigger if exists trg_audit on public.manager_scopes;
create trigger trg_audit after insert or update or delete on public.manager_scopes for each row execute function public.audit_row();
create or replace function public._ms_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.staff where id = new.staff_id and role::text = 'maintenance_manager') then raise exception 'ROLE_MISMATCH'; end if;
  if new.kind = 'discipline' and new.value not in ('refrigeration', 'ac') then raise exception 'INVALID_SETTING: discipline'; end if;
  if new.kind = 'zone' and new.value <> '*' and not exists (select 1 from public.zones where id::text = new.value) then raise exception 'INVALID_SETTING: zone'; end if;
  if new.kind = 'store' and not exists (select 1 from public.stores where store_code = new.value) then raise exception 'STORE_NOT_FOUND'; end if;
  new.created_by := coalesce(new.created_by, public.current_staff_id());
  return new;
end $$;
drop trigger if exists trg_ms_guard on public.manager_scopes;
create trigger trg_ms_guard before insert or update on public.manager_scopes for each row execute function public._ms_guard();

-- does this manager's scope cover this branch and section? allow rows grant, any matching deny row wins
create or replace function public._mm_allows(p_staff uuid, p_store text, p_category text) returns boolean
language sql stable security definer set search_path = public as $$
  with st as (select zone_id from public.stores where store_code = p_store), sc as (select * from public.manager_scopes where staff_id = p_staff)
  select exists (select 1 from sc where kind = 'discipline' and effect = 'allow' and value = p_category)
     and not exists (select 1 from sc where kind = 'discipline' and effect = 'deny' and value = p_category)
     and exists (select 1 from sc where effect = 'allow' and ((kind = 'store' and value = p_store) or (kind = 'zone' and (value = '*' or value = (select zone_id::text from st)))))
     and not exists (select 1 from sc where effect = 'deny' and ((kind = 'store' and value = p_store) or (kind = 'zone' and value = (select zone_id::text from st))))
$$;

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
                          where s.store_code = p_store and zt.staff_id = me.id and zt.discipline = 'ac'))
         or (me.role::text = 'maintenance_manager' and public._mm_allows(me.id, p_store, p_category)) )
  )
$$;

create or replace function public.is_manager() returns boolean language sql stable security definer set search_path = public as $$
  select public.my_role() = 'maintenance_manager'
$$;

-- the technicians a manager follows: refrigeration / AC technicians with a zone in the manager's scope and section
create or replace function public.my_team() returns table (staff_id uuid, full_name text, role text, active boolean, zones text[])
language sql stable security definer set search_path = public as $$
  select s.id, s.full_name, s.role::text, s.active, array_agg(distinct z.code order by z.code)
    from public.staff s join public.zone_technicians zt on zt.staff_id = s.id join public.zones z on z.id = zt.zone_id
   where s.role::text in ('refrigeration_tech', 'ac_tech')
     and (public.is_admin() or (public.is_manager() and exists (
          select 1 from public.stores st where st.zone_id = zt.zone_id and public.can_access_assets(st.store_code, zt.discipline))))
   group by s.id, s.full_name, s.role, s.active
$$;

-- who works a fault: technicians of its section in the zone, admins, managers in scope
create or replace function public._can_work_fault(f public.asset_faults) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.assets a
     where a.id = f.asset_id
       and ((a.category = 'refrigeration' and public.my_role() = 'refrigeration_tech')
         or (a.category = 'ac' and public.my_role() = 'ac_tech')
         or public.my_role() = 'maintenance_manager')
       and (public.can_access_assets(f.store_code, a.category) or public.can_access_asset_id(f.asset_id)))
$$;

-- may this person approve the closing of this fault under the current policy?
create or replace function public._can_approve_close(f public.asset_faults) returns boolean
language sql stable security definer set search_path = public as $$
  select case public.setting('fault_close_policy') #>> '{}'
           when 'admin' then public.is_admin()
           else public.is_admin() or (public.is_manager() and (public.setting('mm_can_approve_fault_close') #>> '{}')::boolean
                                      and public.can_access_asset_id(f.asset_id))
         end
$$;

-- the closing conditions set in Settings (photos of the repair)
create or replace function public._fault_close_check(f public.asset_faults) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if (public.setting('fault_close_require_photo') #>> '{}')::boolean and not exists (
       select 1 from public.asset_maintenance m join public.asset_photos p on p.record_kind = 'maintenance' and p.record_id = m.id and p.slot in ('main', 'after')
        where m.fault_id = f.id) then raise exception 'REPAIR_PHOTO_REQUIRED'; end if;
  if (public.setting('fault_close_require_before_photo') #>> '{}')::boolean and not exists (
       select 1 from public.asset_maintenance m join public.asset_photos p on p.record_kind = 'maintenance' and p.record_id = m.id and p.slot = 'before'
        where m.fault_id = f.id) then raise exception 'BEFORE_PHOTO_REQUIRED'; end if;
end $$;

create or replace function public._close_approvers(f public.asset_faults) returns uuid[]
language sql stable security definer set search_path = public as $$
  select array_agg(distinct s.id) from public.staff s
   where s.active and (s.role = 'admin'
      or (public.setting('fault_close_policy') #>> '{}' = 'manager' and s.role::text = 'maintenance_manager'
          and (public.setting('mm_can_approve_fault_close') #>> '{}')::boolean
          and public._mm_allows(s.id, f.store_code, public.fault_category(f.asset_id))))
$$;

create or replace function public.update_fault(p_fault uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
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
    if not (public.is_admin() or (public.is_manager() and (public.setting('mm_can_reopen_faults') #>> '{}')::boolean)) then raise exception 'INVALID_TRANSITION'; end if;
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
    select array_agg(distinct x) into recips from (select f.reported_by x union select id from public.staff where role = 'admin' and active) q;
    perform public._notify(recips, 'fault_status', 'تحديث عطل ' || f.asset_label || ' — ' || coalesce(st.name, f.store_code),
      concat_ws(E'\n', 'الحالة: ' || case v_to when 'open' then 'مفتوح' when 'in_progress' then 'جاري الإصلاح' else 'اتحل' end,
                'بواسطة: ' || me.full_name, v_note), f);
  end if;
end $$;

-- approve or return a closing request
create or replace function public.review_fault_close(p_fault uuid, p_decision text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.staff; f public.asset_faults; v_note text := nullif(trim(coalesce(p_note, '')), ''); st public.stores; recips uuid[];
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null then raise exception 'NOT_AUTHORIZED'; end if;
  if p_decision not in ('approve', 'return') then raise exception 'INVALID_TRANSITION'; end if;
  select * into f from public.asset_faults where id = p_fault for update;
  if f.id is null or not public.can_access_asset_id(f.asset_id) then raise exception 'FAULT_NOT_FOUND'; end if;
  if not public._can_approve_close(f) then raise exception 'NOT_AUTHORIZED'; end if;
  if f.status <> 'pending_close' then raise exception 'INVALID_TRANSITION'; end if;
  if f.close_requested_by = me.id then raise exception 'SELF_REVIEW'; end if;
  if p_decision = 'return' and v_note is null then raise exception 'RETURN_REASON_REQUIRED'; end if;
  if length(coalesce(v_note, '')) > 2000 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  if p_decision = 'approve' then
    perform public._fault_close_check(f);
    update public.asset_faults set status = 'resolved', resolved_at = now(), resolved_by = coalesce(close_requested_by, me.id),
      approved_by = me.id, approver_name = me.full_name, approved_at = now() where id = f.id returning * into f;
  else
    update public.asset_faults set status = 'in_progress' where id = f.id returning * into f;
  end if;
  insert into public.asset_fault_events(fault_id, kind, from_status, to_status, note, actor_id, actor_name, actor_role)
  values (f.id, 'status', 'pending_close', f.status, coalesce(v_note, case when p_decision = 'approve' then 'اعتماد الإغلاق' end), me.id, me.full_name, me.role::text);
  select * into st from public.stores where store_code = f.store_code;
  select array_agg(distinct x) into recips from (select f.close_requested_by x union select f.reported_by union select id from public.staff where role = 'admin' and active) q;
  perform public._notify(recips, 'fault_status',
    case when p_decision = 'approve' then 'اتعتمد إغلاق العطل — ' else 'طلب الإغلاق اترجّع — ' end || f.asset_label || ' · ' || coalesce(st.name, f.store_code),
    concat_ws(E'\n', 'الكود: ' || f.fault_code, 'بواسطة: ' || me.full_name, v_note), f);
  return jsonb_build_object('id', f.id, 'status', f.status);
end $$;

-- repairs may carry "before" photos as well as the result photos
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
end $$;

-- ── D. managers review audits (capability from Settings), never their own ──
create or replace function public.review_checklist_audit(p_id uuid, p_decision text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.staff; r public.checklist_audits; v_note text := nullif(trim(coalesce(p_note, '')), ''); v_from text;
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or not (me.role::text = 'admin' or (me.role::text = 'maintenance_manager' and (public.setting('mm_can_review_audits') #>> '{}')::boolean)) then
    raise exception 'NOT_AUTHORIZED';
  end if;
  if p_decision not in ('approve', 'return') then raise exception 'INVALID_TRANSITION'; end if;
  select * into r from public.checklist_audits where id = p_id for update;
  if r.id is null or not public.can_access_asset_id(r.asset_id) then raise exception 'AUDIT_NOT_FOUND'; end if;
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

-- notifications that follow events: managers in scope get new faults and audits to review;
-- the branch manager hears of faults found in audits (both switchable in Settings)
create or replace function public._notify_on_fault_event() returns trigger language plpgsql security definer set search_path = public as $$
declare f public.asset_faults; recips uuid[]; st public.stores;
begin
  if new.kind <> 'reported' or not (public.setting('notify_managers_on_fault') #>> '{}')::boolean then return new; end if;
  select * into f from public.asset_faults where id = new.fault_id;
  select * into st from public.stores where store_code = f.store_code;
  select array_agg(s.id) into recips from public.staff s
   where s.active and s.role::text = 'maintenance_manager' and public._mm_allows(s.id, f.store_code, public.fault_category(f.asset_id));
  if recips is not null then
    perform public._notify(recips, 'fault_new', 'عطل جديد — ' || coalesce(st.name, f.store_code) || ' · ' || f.asset_label,
      concat_ws(E'\n', 'الكود: ' || f.fault_code, 'المشكلة: ' || f.description, 'المُبلّغ: ' || f.reporter_name), f);
  end if;
  return new;
end $$;
drop trigger if exists trg_notify_fault_event on public.asset_fault_events;
create trigger trg_notify_fault_event after insert on public.asset_fault_events for each row execute function public._notify_on_fault_event();

create or replace function public._notify_on_audit_event() returns trigger language plpgsql security definer set search_path = public as $$
declare a public.checklist_audits; recips uuid[];
begin
  if new.action <> 'submitted' or not (public.setting('mm_can_review_audits') #>> '{}')::boolean then return new; end if;
  select * into a from public.checklist_audits where id = new.audit_id;
  select array_agg(s.id) into recips from public.staff s
   where s.active and s.role::text = 'maintenance_manager' and s.id is distinct from a.performed_by
     and public._mm_allows(s.id, a.store_code, a.category);
  if recips is not null then
    perform public._notify_audit(recips, 'audit_review', 'فحص محتاج مراجعة — ' || a.store_code || ' · ' || a.asset_label,
      concat_ws(E'\n', 'الفحص: ' || a.audit_code || ' (' || a.template_name_ar || ')', 'الفني: ' || a.performer_name), a);
  end if;
  return new;
end $$;
drop trigger if exists trg_notify_audit_event on public.checklist_audit_events;
create trigger trg_notify_audit_event after insert on public.checklist_audit_events for each row execute function public._notify_on_audit_event();

-- the branch manager is told about faults found in audits only when Settings say so
create or replace function public._bm_audit_fault_filter() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'fault_new' and new.fault_id is not null
     and not (public.setting('notify_branch_manager_on_audit_fault') #>> '{}')::boolean
     and exists (select 1 from public.asset_faults f where f.id = new.fault_id and f.source_audit_id is not null)
     and exists (select 1 from public.staff s where s.id = new.recipient_id and s.role::text = 'branch_manager') then
    return null;
  end if;
  return new;
end $$;
drop trigger if exists trg_bm_audit_fault_filter on public.notifications;
create trigger trg_bm_audit_fault_filter before insert on public.notifications for each row execute function public._bm_audit_fault_filter();

-- ── performance: a resolution belongs to the technician who did the repair, also when someone else approved it ──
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
  -- first resolution of each fault per technician in the period: the technician asked to close (approval flow)
  -- or closed it directly
  res_ev as (
    select actor_id, fault_id, min(at) as at, min(reported_at) as reported_at from ev
     where kind = 'status' and to_status in ('resolved', 'pending_close') and at >= t0 and at < t1 group by actor_id, fault_id),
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
end $$;

-- ── E. branch activation: impact first, reason required, audit-logged ──
create or replace function public.store_impact(p_store text) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not public.is_admin() then null else jsonb_build_object(
    'store_code', s.store_code, 'name', s.name, 'active', s.active,
    'assets', (select count(*) from public.assets a where a.store_code = s.store_code),
    'assets_active', (select count(*) from public.assets a where a.store_code = s.store_code and a.active),
    'faults', (select count(*) from public.asset_faults f where f.store_code = s.store_code),
    'faults_open', (select count(*) from public.asset_faults f where f.store_code = s.store_code and f.status <> 'resolved'),
    'maintenance', (select count(*) from public.asset_maintenance m where m.store_code = s.store_code),
    'audits', (select count(*) from public.asset_audits x where x.store_code = s.store_code)
              + (select count(*) from public.checklist_audits c where c.store_code = s.store_code),
    'inspections', (select count(*) from public.inspections i where i.store_code = s.store_code)) end
  from public.stores s where s.store_code = p_store
$$;

create or replace function public.admin_set_store_active(p_store text, p_active boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_reason text := nullif(trim(coalesce(p_reason, '')), ''); s public.stores; imp jsonb;
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if v_reason is null then raise exception 'REASON_REQUIRED'; end if;
  if length(v_reason) > 500 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  select * into s from public.stores where store_code = p_store for update;
  if s.store_code is null then raise exception 'STORE_NOT_FOUND'; end if;
  imp := public.store_impact(p_store);
  if s.active = p_active then return imp || jsonb_build_object('changed', false); end if;
  update public.stores set active = p_active where store_code = p_store;   -- only the flag: units, history and links are untouched
  insert into public.audit_logs(actor_auth, actor_staff, action, entity, entity_id, detail)
  values (auth.uid(), public.current_staff_id(), case when p_active then 'store_activated' else 'store_deactivated' end, 'stores', p_store,
          jsonb_build_object('reason', v_reason, 'impact', imp));
  return public.store_impact(p_store) || jsonb_build_object('changed', true);
end $$;

-- ── grants ───────────────────────────────────────────────────────────
revoke execute on all functions in schema public from public, anon;
grant execute on function public.public_settings(), public.login_email(text) to anon, authenticated;
grant execute on function public.maintenance_due(text), public.save_maintenance_plan(jsonb), public.review_fault_close(uuid, text, text),
  public.update_fault(uuid, text, text), public.add_repair(jsonb), public.review_checklist_audit(uuid, text, text), public.my_team(),
  public.is_manager(), public.store_impact(text), public.admin_set_store_active(text, boolean, text), public.tech_performance(date, date, text),
  public.can_access_assets(text, text), public.setting_defaults() to authenticated;
revoke execute on function public._interval_days(int, text), public._add_interval(date, int, text, int), public._next_slot(date, int, text, date),
  public._audit_pm_decide(), public._mm_allows(uuid, text, text), public._can_work_fault(public.asset_faults), public._can_approve_close(public.asset_faults),
  public._fault_close_check(public.asset_faults), public._close_approvers(public.asset_faults), public._notify_on_fault_event(),
  public._notify_on_audit_event(), public._bm_audit_fault_filter(), public._ms_guard(), public._apo_stamp(), public._plan_stamp() from authenticated;
