-- ═══════════════════════════════════════════════════════════════════
-- Refrigeration technicians per zone: no fixed limit in the code.
--  • zones.max_refrigeration_techs: optional maximum set by the admin per zone (NULL = no limit)
--  • zones that exist when this migration is first applied keep today's rule (2) until the admin changes it;
--    zones created later have no limit
--  • the maximum cannot be set below the number of technicians already assigned to the zone
-- Additive and safe to run more than once: the "existing zones = 2" step runs only when the column is created,
-- so a value the admin changed is never reset. Rollback: drop the column and restore zone_tech_guard from 013.
-- ═══════════════════════════════════════════════════════════════════
do $$ begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'zones' and column_name = 'max_refrigeration_techs') then
    alter table public.zones add column max_refrigeration_techs int
      constraint zones_max_rf_chk check (max_refrigeration_techs is null or max_refrigeration_techs between 1 and 50);
    update public.zones set max_refrigeration_techs = 2;
  end if;
end $$;

-- assignment guard: same role checks as before, the limit now comes from the zone
create or replace function public.zone_tech_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text; n int; lim int;
begin
  select role::text into r from public.staff where id = new.staff_id and active;
  if r is null then raise exception 'STAFF_NOT_FOUND'; end if;
  if (new.discipline = 'refrigeration' and r <> 'refrigeration_tech') or (new.discipline = 'ac' and r <> 'ac_tech') then
    raise exception 'ROLE_MISMATCH';
  end if;
  if new.discipline = 'refrigeration' then
    perform pg_advisory_xact_lock(hashtextextended('zone-tech:' || new.zone_id::text, 0));
    select max_refrigeration_techs into lim from public.zones where id = new.zone_id;
    if lim is not null then
      select count(*) into n from public.zone_technicians
       where zone_id = new.zone_id and discipline = 'refrigeration' and staff_id <> new.staff_id;
      if n >= lim then raise exception 'ZONE_TECH_LIMIT'; end if;
    end if;
  end if;
  new.assigned_by := coalesce(new.assigned_by, public.current_staff_id());
  return new;
end $$;

-- the maximum cannot drop below the technicians already in the zone (remove one first)
create or replace function public.zone_limit_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if new.max_refrigeration_techs is not null
     and new.max_refrigeration_techs is distinct from old.max_refrigeration_techs then
    perform pg_advisory_xact_lock(hashtextextended('zone-tech:' || new.id::text, 0));
    select count(*) into n from public.zone_technicians where zone_id = new.id and discipline = 'refrigeration';
    if n > new.max_refrigeration_techs then raise exception 'ZONE_LIMIT_BELOW_CURRENT'; end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_zone_limit_guard on public.zones;
create trigger trg_zone_limit_guard before update of max_refrigeration_techs on public.zones
  for each row execute function public.zone_limit_guard();
revoke execute on function public.zone_limit_guard() from public, anon, authenticated;
