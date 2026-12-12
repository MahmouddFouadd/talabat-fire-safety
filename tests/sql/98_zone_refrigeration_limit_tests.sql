-- Refrigeration technicians per zone (migration 20): no fixed limit; optional per-zone maximum set by the admin.
\set ON_ERROR_STOP 1
reset role; reset request.jwt.claim.sub; reset request.jwt.claim.role;
create or replace function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claim.role','authenticated', false); end $$;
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

-- ── zones that exist when the migration is first applied keep today's rule (2); re-running never resets it ──
begin;
alter table public.zones drop column max_refrigeration_techs cascade;
insert into public.zones(code, name_ar, name_en) values ('ZL-OLD', 'زون قديمة', 'Old zone');
\i supabase/migrations/20261212000020_zone_refrigeration_limit_setting.sql
select pg_temp.expect((select bool_and(max_refrigeration_techs = 2) from public.zones), 'every zone that existed before the migration gets a maximum of 2');
update public.zones set max_refrigeration_techs = 5 where code = 'ZL-OLD';
update public.zones set max_refrigeration_techs = null where code <> 'ZL-OLD';
\i supabase/migrations/20261212000020_zone_refrigeration_limit_setting.sql
select pg_temp.expect((select max_refrigeration_techs from public.zones where code = 'ZL-OLD') = 5, 'running the migration again keeps the maximum the admin set');
select pg_temp.expect((select bool_and(max_refrigeration_techs is null) from public.zones where code <> 'ZL-OLD'), 'running the migration again keeps "no limit" the admin set');
rollback;

-- ── fixtures (all inside one transaction, rolled back at the end) ──
begin;
insert into public.zones(code, name_ar, name_en) values ('ZL-N', 'زون جديدة', 'New zone'), ('ZL-L', 'زون بحد', 'Limited zone'), ('ZL-E', 'زون فاضية', 'Empty zone');
insert into auth.users values
  ('00000000-0000-0000-0000-0000000009f1', 'lf1@fs.local'), ('00000000-0000-0000-0000-0000000009f2', 'lf2@fs.local'),
  ('00000000-0000-0000-0000-0000000009f3', 'lf3@fs.local'), ('00000000-0000-0000-0000-0000000009f4', 'lf4@fs.local') on conflict do nothing;
set request.jwt.claim.role = 'service_role';
insert into public.staff(legacy_code, full_name, username, role, auth_user_id) values
  ('LF1', 'Fridge L1', 'lf1', 'refrigeration_tech', '00000000-0000-0000-0000-0000000009f1'),
  ('LF2', 'Fridge L2', 'lf2', 'refrigeration_tech', '00000000-0000-0000-0000-0000000009f2'),
  ('LF3', 'Fridge L3', 'lf3', 'refrigeration_tech', '00000000-0000-0000-0000-0000000009f3'),
  ('LF4', 'Fridge L4', 'lf4', 'refrigeration_tech', '00000000-0000-0000-0000-0000000009f4');
reset request.jwt.claim.role;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;

-- a zone created after the migration has no limit: 4 technicians in the same zone
select pg_temp.expect((select max_refrigeration_techs is null from public.zones where code = 'ZL-N'), 'a new zone has no limit by default');
insert into public.zone_technicians(zone_id, staff_id, discipline) select z.id, s.id, 'refrigeration'
  from public.zones z, public.staff s where z.code = 'ZL-N' and s.legacy_code in ('LF1', 'LF2', 'LF3', 'LF4');
select pg_temp.expect((select count(*) = 4 from public.zone_technicians zt join public.zones z on z.id = zt.zone_id
  where z.code = 'ZL-N' and zt.discipline = 'refrigeration'), 'four refrigeration technicians share a zone with no limit');

-- the admin sets a maximum of 2: the third technician is rejected
update public.zones set max_refrigeration_techs = 2 where code = 'ZL-L';
select pg_temp.expect((select max_refrigeration_techs from public.zones where code = 'ZL-L') = 2, 'admin sets a maximum of 2 for a zone');
insert into public.zone_technicians(zone_id, staff_id, discipline) select z.id, s.id, 'refrigeration'
  from public.zones z, public.staff s where z.code = 'ZL-L' and s.legacy_code in ('LF1', 'LF2');
select pg_temp.must_fail($$insert into public.zone_technicians(zone_id, staff_id, discipline) select z.id, s.id, 'refrigeration'
  from public.zones z, public.staff s where z.code = 'ZL-L' and s.legacy_code = 'LF3'$$, 'ZONE_TECH_LIMIT', 'with a maximum of 2, a third technician is rejected');

-- raising the maximum allows the third; lowering it below the current count is rejected
update public.zones set max_refrigeration_techs = 3 where code = 'ZL-L';
insert into public.zone_technicians(zone_id, staff_id, discipline) select z.id, s.id, 'refrigeration'
  from public.zones z, public.staff s where z.code = 'ZL-L' and s.legacy_code = 'LF3';
select pg_temp.expect((select count(*) = 3 from public.zone_technicians zt join public.zones z on z.id = zt.zone_id
  where z.code = 'ZL-L' and zt.discipline = 'refrigeration'), 'raising the maximum to 3 allows a third technician');
select pg_temp.must_fail($$update public.zones set max_refrigeration_techs = 2 where code = 'ZL-L'$$, 'ZONE_LIMIT_BELOW_CURRENT',
  'the maximum cannot be set below the technicians already assigned');
select pg_temp.must_fail($$update public.zones set max_refrigeration_techs = 0 where code = 'ZL-E'$$, '23514', 'a maximum of 0 is rejected');
select pg_temp.must_fail($$update public.zones set max_refrigeration_techs = 51 where code = 'ZL-E'$$, '23514', 'a maximum above 50 is rejected');

-- clearing the maximum means no limit again
update public.zones set max_refrigeration_techs = null where code = 'ZL-L';
insert into public.zone_technicians(zone_id, staff_id, discipline) select z.id, s.id, 'refrigeration'
  from public.zones z, public.staff s where z.code = 'ZL-L' and s.legacy_code = 'LF4';
select pg_temp.expect((select count(*) = 4 from public.zone_technicians zt join public.zones z on z.id = zt.zone_id
  where z.code = 'ZL-L' and zt.discipline = 'refrigeration'), 'an empty maximum means no limit');

-- the limit applies to refrigeration only; AC is untouched
select pg_temp.must_fail($$insert into public.zone_technicians(zone_id, staff_id, discipline) select z.id, s.id, 'ac'
  from public.zones z, public.staff s where z.code = 'ZL-L' and s.legacy_code = 'LF1'$$, 'ROLE_MISMATCH', 'role checks still apply');

-- a technician cannot change a zone's maximum (RLS: the update touches no row)
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000009f1');
set role authenticated;
update public.zones set max_refrigeration_techs = 1 where code = 'ZL-N';
reset role;
select pg_temp.expect((select max_refrigeration_techs is null from public.zones where code = 'ZL-N'), 'a technician cannot change the maximum');

-- the guard functions cannot be called directly
select pg_temp.expect(not has_function_privilege('authenticated', 'public.zone_limit_guard()', 'execute'), 'authenticated users cannot execute the limit guard');
rollback;
