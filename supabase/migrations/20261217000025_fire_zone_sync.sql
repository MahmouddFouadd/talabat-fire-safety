-- ═══════════════════════════════════════════════════════════════════
-- Migration 25 — keep fire-safety zone access working from the Users screen
--
-- Background: production received a hand-applied migration 20261212212748 (fire_safety_multi_zone_assignments,
-- now committed to the repo unchanged). It moved the "all stores of my zone" access of fire-safety technicians
-- from staff.zone_id to the new table fire_staff_zones. The app's Users screen still saves only staff.zone_id,
-- so since then a technician created or moved to a zone from the app got NO zone access.
-- It also dropped "a technician always sees their own past inspections" from the inspections read policy.
--
-- This migration (additive, safe to run again, no row deleted):
--  1. Trigger on staff: when a fire-safety technician's zone is set or changed in the app, the matching
--     fire_staff_zones row is added (or re-activated); the previous zone row is switched off (kept for history).
--     Extra zones given in fire_staff_zones (multi-zone) are not touched.
--  2. One-time backfill: every active fire-safety technician with a zone and no active row for it gets one.
--  3. inspections read policy: own inspections are visible again (as before the hand-applied change).
-- ═══════════════════════════════════════════════════════════════════

create or replace function public._fire_zone_sync() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.role::text <> 'technician' then return new; end if;
  if tg_op = 'UPDATE' and old.zone_id is not null and old.zone_id is distinct from new.zone_id then
    update public.fire_staff_zones set active = false where staff_id = new.id and zone_id = old.zone_id;
  end if;
  if new.zone_id is not null and (tg_op = 'INSERT' or old.zone_id is distinct from new.zone_id or old.role is distinct from new.role) then
    insert into public.fire_staff_zones(staff_id, zone_id, assigned_by) values (new.id, new.zone_id, public.current_staff_id())
    on conflict (staff_id, zone_id) do update set active = true;
  end if;
  return new;
end $$;
drop trigger if exists trg_fire_zone_sync on public.staff;
create trigger trg_fire_zone_sync after insert or update of zone_id, role on public.staff
  for each row execute function public._fire_zone_sync();
revoke execute on function public._fire_zone_sync() from public, anon, authenticated;

insert into public.fire_staff_zones(staff_id, zone_id, assigned_by)
select s.id, s.zone_id, null from public.staff s
 where s.active and s.role::text = 'technician' and s.zone_id is not null
   and not exists (select 1 from public.fire_staff_zones f where f.staff_id = s.id and f.zone_id = s.zone_id and f.active)
on conflict (staff_id, zone_id) do update set active = true;

drop policy if exists ins_read on public.inspections;
create policy ins_read on public.inspections for select to authenticated
  using (public.is_admin() or tech_id = public.current_staff_id() or public.can_access_store(store_code));

-- changes to fire-safety zone assignments are recorded in the audit log like every other assignment
do $$ begin
  execute 'drop trigger if exists trg_audit on public.fire_staff_zones';
  execute 'create trigger trg_audit after insert or update or delete on public.fire_staff_zones for each row execute function public.audit_row()';
end $$;
