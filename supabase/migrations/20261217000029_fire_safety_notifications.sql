-- ═══════════════════════════════════════════════════════════════════
-- Migration 29 — in-app notifications for the fire-safety module
-- Before: only refrigeration / AC faults and checklist audits produced notifications. Fire-safety issues
-- (found in the weekly inspection or changed by an admin) produced none, and fire technicians had no inbox.
-- Now:
--   • a new fire-safety issue → every active admin + the fire technicians who cover the branch
--   • an issue status change / assignment → the admins, the technician who found it, the assignee and the
--     branch's fire technicians
--   • the person who made the change is never notified of their own action
-- Additive: one nullable column, one wider check constraint, two triggers. No row is changed. Safe to run again.
-- ═══════════════════════════════════════════════════════════════════
alter table public.notifications add column if not exists issue_id uuid references public.issues(id) on delete set null;
create index if not exists notifications_issue_idx on public.notifications(issue_id) where issue_id is not null;

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('fault_new', 'fault_status', 'fault_close_request', 'audit_review', 'audit_returned', 'audit_approved',
                  'issue_new', 'issue_status'));

-- fire technicians who cover a branch — the same rule as can_access_store(), for any technician
create or replace function public._fire_store_techs(p_store text) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct t.id), '{}')
    from public.stores s join public.staff t on t.active and t.role::text = 'technician'
   where s.store_code = p_store
     and (s.assigned_tech_id = t.id
          or (coalesce((select value #>> '{}' from public.app_settings where key = 'tech_store_scope'), 'assigned') = 'zone'
              and exists (select 1 from public.fire_staff_zones fz where fz.staff_id = t.id and fz.zone_id = s.zone_id and fz.active)))
$$;

create or replace function public._notify_issue(p_recipients uuid[], p_kind text, p_title text, p_body text, i public.issues) returns void
language sql security definer set search_path = public as $$
  insert into public.notifications(recipient_id, kind, title, body, issue_id, store_code)
  select distinct r, p_kind, p_title, p_body, i.id, i.store_code from unnest(p_recipients) r
   where r is not null and r is distinct from public.current_staff_id()
     and exists (select 1 from public.staff s where s.id = r and s.active)
$$;

create or replace function public._issue_label(i public.issues) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select name_ar from public.equipment_types where code = i.equipment), i.equipment)
         || ' · ' || case i.priority::text when 'critical' then 'حرجة' when 'high' then 'عالية' when 'medium' then 'متوسطة' else 'منخفضة' end
$$;

-- a new issue (normally created by submit_inspection)
create or replace function public._notify_on_issue_new() returns trigger language plpgsql security definer set search_path = public as $$
declare st public.stores; recips uuid[];
begin
  select * into st from public.stores where store_code = new.store_code;
  select array_agg(distinct x) into recips from (
    select id x from public.staff where role::text = 'admin' and active
    union select unnest(public._fire_store_techs(new.store_code))
    union select new.assigned_to) q;
  perform public._notify_issue(recips, 'issue_new', 'ملاحظة حريق جديدة — ' || coalesce(st.name, new.store_code) || ' · ' || public._issue_label(new),
    concat_ws(E'\n', 'الكود: ' || new.issue_code, 'الفرع: ' || coalesce(st.name, new.store_code) || ' (' || new.store_code || ')',
              'الملاحظة: ' || new.description,
              'من: ' || coalesce((select full_name from public.staff where id = new.created_by), '—'),
              'الوقت: ' || to_char(new.created_at at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI')), new);
  return new;
end $$;
drop trigger if exists trg_notify_issue_new on public.issues;
create trigger trg_notify_issue_new after insert on public.issues for each row execute function public._notify_on_issue_new();

-- a status change or assignment (update_issue writes one issue_events row per change)
create or replace function public._notify_on_issue_event() returns trigger language plpgsql security definer set search_path = public as $$
declare i public.issues; st public.stores; recips uuid[];
begin
  select * into i from public.issues where id = new.issue_id;
  if i.id is null then return new; end if;
  select * into st from public.stores where store_code = i.store_code;
  select array_agg(distinct x) into recips from (
    select id x from public.staff where role::text = 'admin' and active
    union select i.created_by union select i.assigned_to
    union select unnest(public._fire_store_techs(i.store_code))) q;
  perform public._notify_issue(recips, 'issue_status', 'تحديث ملاحظة ' || i.issue_code || ' — ' || coalesce(st.name, i.store_code),
    concat_ws(E'\n', 'الحالة: ' || case new.to_status::text when 'open' then 'مفتوحة' when 'assigned' then 'متعيّنة'
                                     when 'in_progress' then 'جاري التنفيذ' when 'resolved' then 'اتحلت' else 'اتقفلت' end,
              case when i.assigned_to is not null then 'المسؤول: ' || (select full_name from public.staff where id = i.assigned_to) end,
              'بواسطة: ' || coalesce((select full_name from public.staff where id = new.actor_id), '—'),
              new.note), i);
  return new;
end $$;
drop trigger if exists trg_notify_issue_event on public.issue_events;
create trigger trg_notify_issue_event after insert on public.issue_events for each row execute function public._notify_on_issue_event();

revoke execute on function public._fire_store_techs(text), public._notify_issue(uuid[], text, text, text, public.issues),
  public._issue_label(public.issues), public._notify_on_issue_new(), public._notify_on_issue_event() from public, anon, authenticated;
