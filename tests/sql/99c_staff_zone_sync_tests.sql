-- A refrigeration / AC technician's staff zone becomes a zone assignment (migration 23). Everything is rolled back.
\set ON_ERROR_STOP 1
reset role; reset request.jwt.claim.sub; reset request.jwt.claim.role;
create or replace function pg_temp.expect(ok boolean, msg text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'TEST FAILED: %', msg; end if; raise notice 'ok - %', msg; end $$;
create or replace function pg_temp.must_fail(stmt text, expected text, msg text) returns void language plpgsql as $$
begin
  begin execute stmt;
  exception when others then
    if sqlstate = expected or sqlerrm like expected || '%' then raise notice 'ok - % (%)', msg, sqlerrm; return; end if;
    raise exception 'TEST FAILED: % — unexpected error % %', msg, sqlstate, sqlerrm;
  end;
  raise exception 'TEST FAILED: % — statement succeeded', msg;
end $$;
create or replace function pg_temp.zt(p_staff text, p_zone text, p_disc text) returns boolean language sql as $$
  select exists (select 1 from public.zone_technicians t join public.staff s on s.id = t.staff_id join public.zones z on z.id = t.zone_id
                  where s.legacy_code = p_staff and z.code = p_zone and t.discipline = p_disc) $$;

begin;
set request.jwt.claim.role = 'service_role';
insert into public.zones(code, name_ar, name_en, max_refrigeration_techs) values
  ('ZS-2', 'زون 2', 'Zone S2', null), ('ZS-4', 'زون 4', 'Zone S4', null), ('ZS-F', 'زون مليانة', 'Full zone', 1);

-- backfill: a technician saved with a zone before migration 23 had no assignment
insert into public.staff(legacy_code, full_name, role, zone_id) values
  ('ZS-OLD', 'Old fridge tech', 'refrigeration_tech', (select id from public.zones where code = 'ZS-2')),
  ('ZS-OLDF', 'Old fridge tech, full zone', 'refrigeration_tech', (select id from public.zones where code = 'ZS-F')),
  ('ZS-IN', 'Fridge tech in full zone', 'refrigeration_tech', null);
insert into public.zone_technicians(zone_id, staff_id, discipline)
  select z.id, s.id, 'refrigeration' from public.zones z, public.staff s where z.code = 'ZS-F' and s.legacy_code = 'ZS-IN';
select pg_temp.expect(not pg_temp.zt('ZS-OLD', 'ZS-2', 'refrigeration'), 'before: the old technician is not in his zone');
\i supabase/migrations/20261212000023_staff_zone_to_zone_technicians.sql
select pg_temp.expect(pg_temp.zt('ZS-OLD', 'ZS-2', 'refrigeration'), 'backfill: the old technician is now assigned to his zone');
select pg_temp.expect(not pg_temp.zt('ZS-OLDF', 'ZS-F', 'refrigeration') and pg_temp.zt('ZS-IN', 'ZS-F', 'refrigeration'),
  'backfill skips a zone at its limit and keeps the technician already there');
\i supabase/migrations/20261212000023_staff_zone_to_zone_technicians.sql
select pg_temp.expect((select count(*) from public.zone_technicians t join public.staff s on s.id = t.staff_id where s.legacy_code = 'ZS-OLD') = 1,
  'running the migration again adds nothing twice');

-- the repair is one-time: a staff zone set later still grants nothing by itself (the staff form writes the assignment)
insert into public.staff(legacy_code, full_name, role, zone_id) values ('ZS-RF', 'New fridge tech', 'refrigeration_tech', (select id from public.zones where code = 'ZS-4'));
select pg_temp.expect(not pg_temp.zt('ZS-RF', 'ZS-4', 'refrigeration'), 'staff.zone_id alone still grants no zone (unchanged rule)');
-- inactive and electrical technicians are never added
insert into public.staff(legacy_code, full_name, role, zone_id, active) values ('ZS-OFF', 'Inactive', 'refrigeration_tech', (select id from public.zones where code = 'ZS-2'), false);
insert into public.staff(legacy_code, full_name, role, zone_id) values ('ZS-EL', 'Electrical', 'technician', (select id from public.zones where code = 'ZS-2'));
\i supabase/migrations/20261212000023_staff_zone_to_zone_technicians.sql
select pg_temp.expect(not pg_temp.zt('ZS-OFF', 'ZS-2', 'refrigeration'), 'an inactive technician is not assigned');
select pg_temp.expect((select count(*) from public.zone_technicians t join public.staff s on s.id = t.staff_id where s.legacy_code = 'ZS-EL') = 0,
  'electrical technicians keep using the staff zone only');
select pg_temp.expect(pg_temp.zt('ZS-RF', 'ZS-4', 'refrigeration'), 'running the repair again picks up a technician still without his staff zone');
-- an AC technician goes to the AC list
insert into public.staff(legacy_code, full_name, role, zone_id) values ('ZS-AC', 'AC tech', 'ac_tech', (select id from public.zones where code = 'ZS-4'));
\i supabase/migrations/20261212000023_staff_zone_to_zone_technicians.sql
select pg_temp.expect(pg_temp.zt('ZS-AC', 'ZS-4', 'ac') and not pg_temp.zt('ZS-AC', 'ZS-4', 'refrigeration'), 'AC technician repaired into the zone''s AC technicians');
rollback;
