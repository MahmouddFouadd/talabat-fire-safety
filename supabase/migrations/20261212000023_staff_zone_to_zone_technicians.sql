-- Migration 23: refrigeration / AC technicians saved with a zone on the staff form get that zone assignment.
--
-- Until now the staff form wrote only staff.zone_id, which only the electrical (fire-safety) technicians use
-- ("all stores of his zone" setting). Refrigeration and AC technicians are scoped by zone_technicians, so a
-- technician created with a zone saw "no zone assigned" and was missing from "Zone technicians".
-- From this version the staff form writes zone_technicians itself (one or more zones). staff.zone_id alone
-- still grants nothing to refrigeration / AC technicians (unchanged rule, tested in SQL file 40).
--
-- This migration only repairs the technicians saved before: for each active refrigeration / AC technician
-- with a staff zone and no assignment there, the (zone, technician, section) row is added. A zone already at
-- its refrigeration limit is skipped with a notice (assign from Equipment → Zone technicians).
-- Additive and safe to run again. No row is deleted or changed.
do $$
declare s record; d text;
begin
  for s in select id, zone_id, role::text r from public.staff
            where active and zone_id is not null and role::text in ('refrigeration_tech', 'ac_tech') loop
    d := case when s.r = 'ac_tech' then 'ac' else 'refrigeration' end;
    continue when exists (select 1 from public.zone_technicians where zone_id = s.zone_id and staff_id = s.id and discipline = d);
    begin
      insert into public.zone_technicians (zone_id, staff_id, discipline) values (s.zone_id, s.id, d);
    exception when others then
      raise notice 'staff % not added to zone % (%): assign from Equipment → Zone technicians', s.id, s.zone_id, sqlerrm;
    end;
  end loop;
end $$;
