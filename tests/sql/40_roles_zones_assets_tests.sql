-- Roles, zone assignments and the refrigeration / AC equipment registry, tested against real RLS.
\set ON_ERROR_STOP 1
reset role; reset request.jwt.claim.sub; reset request.jwt.claim.role;
create or replace function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claim.role','authenticated', false); end $$;
create or replace function pg_temp.expect(ok boolean, msg text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'TEST FAILED: %', msg; end if; raise notice 'ok - %', msg; end $$;
-- runs a statement that must fail with the given error code / message prefix
create or replace function pg_temp.must_fail(stmt text, expected text, msg text) returns void language plpgsql as $$
begin
  begin execute stmt;
  exception when others then
    if sqlstate = expected or sqlerrm like expected || '%' then raise notice 'ok - % (%)', msg, sqlerrm; return; end if;
    raise exception 'TEST FAILED: % — unexpected error % %', msg, sqlstate, sqlerrm;
  end;
  raise exception 'TEST FAILED: % — statement succeeded', msg;
end $$;

-- ── fixtures: two zones with one store each, users of every new role ──
insert into public.zones(code, name_ar, name_en) values ('ZR-A', 'زون أ', 'Zone A'), ('ZR-B', 'زون ب', 'Zone B') on conflict do nothing;
insert into public.stores(store_code, name, zone_id) values
  ('RA1', 'Refrigeration A1', (select id from public.zones where code = 'ZR-A')),
  ('RA2', 'Refrigeration A2', (select id from public.zones where code = 'ZR-A')),
  ('RB1', 'Refrigeration B1', (select id from public.zones where code = 'ZR-B')) on conflict do nothing;
insert into auth.users values
  ('00000000-0000-0000-0000-0000000000b1', 'bm1@fs.local'), ('00000000-0000-0000-0000-0000000000c1', 'rf1@fs.local'),
  ('00000000-0000-0000-0000-0000000000c2', 'rf2@fs.local'), ('00000000-0000-0000-0000-0000000000c3', 'rf3@fs.local'),
  ('00000000-0000-0000-0000-0000000000d1', 'ac1@fs.local') on conflict do nothing;
set request.jwt.claim.role = 'service_role';
insert into public.staff(legacy_code, full_name, username, role, branch_code, zone_id, auth_user_id) values
  ('BM1', 'Branch manager A1', 'bm1', 'branch_manager', 'RA1', (select id from public.zones where code = 'ZR-A'), '00000000-0000-0000-0000-0000000000b1'),
  ('RF1', 'Fridge tech 1', 'rf1', 'refrigeration_tech', null, null, '00000000-0000-0000-0000-0000000000c1'),
  ('RF2', 'Fridge tech 2', 'rf2', 'refrigeration_tech', null, null, '00000000-0000-0000-0000-0000000000c2'),
  ('RF3', 'Fridge tech 3', 'rf3', 'refrigeration_tech', null, (select id from public.zones where code = 'ZR-A'), '00000000-0000-0000-0000-0000000000c3'),
  ('AC1', 'AC tech 1', 'ac1', 'ac_tech', null, null, '00000000-0000-0000-0000-0000000000d1')
on conflict (legacy_code) do nothing;
reset request.jwt.claim.role;
select pg_temp.must_fail($$update public.staff set branch_code = 'RA1' where legacy_code = 'TECH002'$$, '23514', 'only a branch manager can have a branch');

-- ── admin: equipment registry ──
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
insert into public.assets(store_code, type_code, number) select 'RA1', 'RE', n from generate_series(1, 15) n;
select pg_temp.expect((select count(*) = 15 and bool_and(category = 'refrigeration') from public.assets where store_code = 'RA1' and type_code = 'RE'),
  'admin registers RE-1 … RE-15 for a branch (category set automatically)');
select pg_temp.must_fail($$insert into public.assets(store_code, type_code, number) values ('RA1', 'RE', 16)$$, '23514', 'number 16 is rejected');
select pg_temp.must_fail($$insert into public.assets(store_code, type_code, number) values ('RA1', 'RE', 0)$$, '23514', 'number 0 is rejected');
select pg_temp.must_fail($$insert into public.assets(store_code, type_code, number) values ('RA1', 'RE', 3)$$, '23505', 'duplicate RE-3 in the same branch is rejected');
insert into public.assets(store_code, type_code, number) values ('RA2', 'RE', 3), ('RA1', 'FR', 1), ('RA1', 'WC', 1), ('RA1', 'WF', 1), ('RA1', 'FRESH', 2),
  ('RA1', 'AC', 1), ('RA1', 'AC', 2), ('RB1', 'RE', 1), ('RB1', 'AC', 1);
select pg_temp.expect((select count(*) = 1 from public.assets where store_code = 'RA2' and type_code = 'RE' and number = 3), 'RE-3 may exist in another branch');
select pg_temp.expect((select string_agg(label, ',' order by type_code, number) from public.assets where store_code = 'RA1' and type_code in ('AC', 'FRESH', 'WC'))
  = 'AC 1,AC 2,Fresh-2,WC-1', 'labels: AC 1, Fresh-2, WC-1');
select pg_temp.expect((select category from public.assets where store_code = 'RA1' and type_code = 'AC' and number = 1) = 'ac', 'AC units are category ac');
select pg_temp.must_fail($$insert into public.assets(store_code, type_code, number) values ('RA1', 'XX', 1)$$, '23514', 'unknown equipment type is rejected');

-- ── admin: zone assignments (the admin set a maximum of 2 refrigeration technicians for zone A) ──
update public.zones set max_refrigeration_techs = 2 where code = 'ZR-A';
insert into public.zone_technicians(zone_id, staff_id, discipline) select z.id, s.id, 'refrigeration'
  from public.zones z, public.staff s where z.code = 'ZR-A' and s.legacy_code in ('RF1', 'RF2');
select pg_temp.expect((select count(*) = 2 from public.zone_technicians zt join public.zones z on z.id = zt.zone_id where z.code = 'ZR-A' and discipline = 'refrigeration'),
  'two refrigeration technicians share zone A');
select pg_temp.must_fail($$insert into public.zone_technicians(zone_id, staff_id, discipline) select z.id, s.id, 'refrigeration'
  from public.zones z, public.staff s where z.code = 'ZR-A' and s.legacy_code = 'RF3'$$, 'ZONE_TECH_LIMIT', 'a third refrigeration technician in the same zone is rejected');
select pg_temp.must_fail($$insert into public.zone_technicians(zone_id, staff_id, discipline) select z.id, s.id, 'refrigeration'
  from public.zones z, public.staff s where z.code = 'ZR-B' and s.legacy_code = 'AC1'$$, 'ROLE_MISMATCH', 'an AC technician cannot be a refrigeration assignee');
select pg_temp.must_fail($$insert into public.zone_technicians(zone_id, staff_id, discipline) select z.id, s.id, 'ac'
  from public.zones z, public.staff s where z.code = 'ZR-B' and s.legacy_code = 'TECH002'$$, 'ROLE_MISMATCH', 'a fire-safety technician cannot be an AC assignee');
insert into public.zone_technicians(zone_id, staff_id, discipline) select z.id, s.id, 'ac' from public.zones z, public.staff s where z.code = 'ZR-A' and s.legacy_code = 'AC1';
insert into public.zone_technicians(zone_id, staff_id, discipline) select z.id, s.id, 'refrigeration' from public.zones z, public.staff s where z.code = 'ZR-B' and s.legacy_code = 'RF3';
select pg_temp.expect((select assigned_by = public.current_staff_id() from public.zone_technicians zt join public.staff s on s.id = zt.staff_id where s.legacy_code = 'AC1'),
  'assignment records which admin made it');
reset role;
select pg_temp.expect((select count(*) >= 3 from public.audit_logs where entity = 'zone_technicians' and action = 'insert'), 'assignments are written to the audit log');

-- ── refrigeration technicians: only their zone, only refrigeration ──
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
select pg_temp.expect((select count(*) from public.assets) = 20 and (select bool_and(store_code in ('RA1', 'RA2') and category = 'refrigeration') from public.assets),
  'RF1 sees the 20 refrigeration units of zone A and nothing else');
select pg_temp.expect((select count(*) from public.assets where category = 'ac') = 0, 'RF1 sees no AC units');
select pg_temp.expect((select count(*) from public.assets where store_code = 'RB1') = 0, 'RF1 cannot see zone B equipment (cross-zone)');
select pg_temp.expect((select string_agg(store_code, ',' order by store_code) from public.stores) = 'RA1,RA2', 'RF1 sees only the stores of zone A');
select pg_temp.expect((select count(*) from public.zone_technicians) = 1, 'RF1 sees only own assignment');
select pg_temp.must_fail($$insert into public.assets(store_code, type_code, number) values ('RA1', 'FR', 2)$$, '42501', 'technician cannot register equipment');
do $$ begin
  update public.assets set store_code = 'RA2' where store_code = 'RA1' and type_code = 'FR';
  if found then raise exception 'TEST FAILED: technician moved equipment'; end if; raise notice 'ok - technician cannot reassign equipment';
end $$;
select pg_temp.must_fail($$insert into public.zone_technicians(zone_id, staff_id, discipline) select z.id, public.current_staff_id(), 'refrigeration'
  from public.zones z where z.code = 'ZR-B'$$, '42501', 'technician cannot assign themselves to a zone');
do $$ begin
  delete from public.zone_technicians;
  if found then raise exception 'TEST FAILED: technician removed an assignment'; end if; raise notice 'ok - technician cannot remove assignments';
end $$;
do $$ begin
  begin update public.staff set role = 'admin' where auth_user_id = auth.uid();
    if found then raise exception 'TEST FAILED: role escalation'; end if;
  exception when insufficient_privilege then null; end;
  raise notice 'ok - technician cannot change own role';
end $$;
select pg_temp.must_fail($$select public.admin_delete_asset((select id from public.assets limit 1))$$, 'NOT_AUTHORIZED', 'technician cannot delete equipment');
select pg_temp.expect(not public.can_access_store('RA1'), 'refrigeration technician has no fire-safety inspection access');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
set role authenticated;
select pg_temp.expect((select count(*) from public.assets) = 20, 'RF2 (second technician of zone A) sees the same equipment');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
set role authenticated;
select pg_temp.expect((select count(*) = 1 and bool_and(store_code = 'RB1') from public.assets), 'RF3 (zone B) sees only zone B; staff.zone_id alone grants nothing');
reset role;

-- ── AC technician ──
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
select pg_temp.expect((select count(*) = 2 and bool_and(category = 'ac' and store_code = 'RA1') from public.assets), 'AC technician sees only AC units of the assigned zone');
select pg_temp.must_fail($$insert into public.assets(store_code, type_code, number) values ('RA1', 'AC', 9)$$, '42501', 'AC technician cannot register equipment');
reset role;

-- ── branch manager ──
update public.app_settings set value = '"zone"' where key = 'tech_store_scope';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
set role authenticated;
select pg_temp.expect((select count(*) from public.assets) = 21 and (select bool_and(store_code = 'RA1') from public.assets),
  'branch manager sees all equipment of own branch (refrigeration + AC) only');
select pg_temp.expect((select string_agg(store_code, ',') from public.stores) = 'RA1', 'branch manager sees only own branch, even with zone scope on');
select pg_temp.must_fail($$insert into public.assets(store_code, type_code, number) values ('RA1', 'FR', 3)$$, '42501', 'branch manager cannot register equipment');
select pg_temp.must_fail($$select public.submit_inspection('{"client_id":"cccccccc-0000-4000-8000-000000000001","store_code":"RA1"}'::jsonb)$$, 'STORE_NOT_', 'branch manager cannot submit fire-safety inspections');
select pg_temp.expect((select count(*) from public.staff) = 1, 'branch manager sees only own staff row');
reset role;
update public.app_settings set value = '"assigned"' where key = 'tech_store_scope';

-- ── fire-safety technician: unchanged, sees no maintenance data ──
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
set role authenticated;
select pg_temp.expect((select count(*) from public.assets) = 0, 'fire-safety technician sees no refrigeration / AC equipment');
select pg_temp.expect((select count(*) >= 13 and bool_and(assigned_tech_id = public.current_staff_id()) from public.stores), 'fire-safety technician still sees exactly own stores');
reset role;

-- ── admin removals ──
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select public.admin_delete_asset((select id from public.assets where store_code = 'RA1' and type_code = 'RE' and number = 15));
select pg_temp.expect((select count(*) = 14 from public.assets where store_code = 'RA1' and type_code = 'RE'), 'admin deletes equipment that has no history');
select pg_temp.must_fail($$select public.admin_delete_store('RA2', true)$$, 'HAS_ASSETS', 'a store with registered equipment cannot be deleted');
delete from public.zone_technicians where staff_id = (select id from public.staff where legacy_code = 'RF2');
select pg_temp.expect((select count(*) = 1 from public.zone_technicians zt join public.zones z on z.id = zt.zone_id where z.code = 'ZR-A' and discipline = 'refrigeration'),
  'admin removes a technician from a zone');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
set role authenticated;
select pg_temp.expect((select count(*) from public.assets) = 0, 'removed technician loses access immediately');
reset role;
