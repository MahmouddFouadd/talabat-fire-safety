-- Migration 33 (security fix): a DENY scope with the wildcard "*" (every department / every zone) must block every
-- department / zone — in role scopes, in the scope of a user's individual ALLOW, and in a user's limits — across RLS
-- (equipment, faults), RPCs (repair, report) and Storage (photo upload); it beats built-in access and role ALLOWs;
-- removing it restores exactly what was granted otherwise; specific department / zone / branch scopes are unchanged.
-- Same fixtures as 99l: RA1 / RA2 in zone ZR-A, RB1 in ZR-B, BM1 manages RA1, RF1 = refrigeration technician of ZR-A. Rolled back.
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
-- what the signed-in user sees, as a regular API user (RLS applies)
create or replace function pg_temp.sees(uid text, p_asset uuid) returns boolean language plpgsql as $$
declare n int;
begin
  perform pg_temp.as_user(uid);
  execute 'set local role authenticated';
  select count(*) into n from public.assets where id = p_asset;
  execute 'reset role';
  return n = 1;
end $$;
create or replace function pg_temp.sees_fault(uid text, p_fault uuid) returns boolean language plpgsql as $$
declare n int;
begin
  perform pg_temp.as_user(uid);
  execute 'set local role authenticated';
  select count(*) into n from public.asset_faults where id = p_fault;
  execute 'reset role';
  return n = 1;
end $$;
-- the admin sets a user's access (through the RPC, as in the app)
create or replace function pg_temp.set_access(p jsonb) returns void language plpgsql as $$
begin
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
  execute 'set local role authenticated';
  perform public.set_staff_access(p || '{"reason":"wildcard test"}');
  execute 'reset role';
end $$;
create or replace function pg_temp.save_role(p jsonb) returns uuid language plpgsql as $$
declare v uuid;
begin
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
  execute 'set local role authenticated';
  v := (public.save_access_role(p || '{"reason":"wildcard test"}')->>'id')::uuid;
  execute 'reset role';
  return v;
end $$;
\set ADMIN '00000000-0000-0000-0000-00000000000a'
\set RF1 '00000000-0000-0000-0000-0000000000c1'
\set BM1 '00000000-0000-0000-0000-0000000000b1'
\set ET1 '00000000-0000-0000-0000-0000000000f1'
begin;

-- fixtures: electrical boards in RA1 (ZR-A) and RB1 (ZR-B), a custom-role user, an electrical fault in RA1
insert into public.asset_types(code, department, kind, name_ar, name_en) values ('PWR', 'electrical', 'group', 'القوى', 'Power');
insert into public.asset_types(code, department, parent_code, kind, name_ar, name_en, max_number) values ('DB', 'electrical', 'PWR', 'type', 'لوحة', 'Board', 20);
insert into public.assets(store_code, type_code, number, name) values ('RA1', 'DB', 1, 'لوحة RA1') returning id as db_a \gset
insert into public.assets(store_code, type_code, number, name) values ('RB1', 'DB', 1, 'لوحة RB1') returning id as db_b \gset
insert into auth.users values (:'ET1', 'et1@fs.local') on conflict do nothing;
insert into public.staff(full_name, username, role, auth_user_id) values ('Electrician 1', 'et1', 'custom', :'ET1') returning id as et1 \gset
select id as rf1 from public.staff where auth_user_id = :'RF1' \gset
select id as zra from public.zones where code = 'ZR-A' \gset
select id as zrb from public.zones where code = 'ZR-B' \gset
select id as rf_a from public.assets where store_code = 'RA1' and type_code = 'RE' and number = 2 \gset
select id as rf_a2 from public.assets where store_code = 'RA2' and category = 'refrigeration' limit 1 \gset
select id as rf_b from public.assets where store_code = 'RB1' and category = 'refrigeration' limit 1 \gset
select pg_temp.as_user(:'BM1');
set role authenticated;
insert into storage.objects(bucket_id, name, owner) values ('maintenance', 'RA1/' || :'db_a' || '/w1.jpg', :'BM1');
select (public.report_fault(jsonb_build_object('client_id', gen_random_uuid(), 'asset_id', :'db_a', 'description', 'wildcard test',
  'photos', jsonb_build_array('RA1/' || :'db_a' || '/w1.jpg')))->>'id') as fault \gset
reset role;

-- a role for electrical in every zone (view, faults, repair, photos)
select pg_temp.save_role(jsonb_build_object('code', 'el_all_zones', 'name_ar', 'كهرباء', 'name_en', 'Electrical',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'equipment.view'), jsonb_build_object('code', 'faults.view'), jsonb_build_object('code', 'faults.update'),
    jsonb_build_object('code', 'faults.repair'), jsonb_build_object('code', 'photos.view'), jsonb_build_object('code', 'photos.upload')),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', 'electrical'), jsonb_build_object('kind', 'zone', 'value', '*')))) as role_el \gset
select pg_temp.set_access(jsonb_build_object('staff_id', :'et1', 'roles', jsonb_build_array(:'role_el')));

-- ── baseline ─────────────────────────────────────────────────────────
select pg_temp.expect(pg_temp.sees(:'ET1', :'db_a') and pg_temp.sees(:'ET1', :'db_b'), 'baseline: the role shows the boards in every zone');
select pg_temp.expect(not pg_temp.sees(:'ET1', :'rf_a'), 'baseline: but no refrigeration unit');
select pg_temp.expect(pg_temp.sees_fault(:'ET1', :'fault'), 'baseline: the electrical fault is visible');
select pg_temp.expect(pg_temp.sees(:'RF1', :'rf_a') and pg_temp.sees(:'RF1', :'rf_a2') and not pg_temp.sees(:'RF1', :'rf_b'),
  'baseline: the built-in technician sees his zone only');

-- ── user limit: DENY every department ────────────────────────────────
select pg_temp.set_access(jsonb_build_object('staff_id', :'et1', 'roles', jsonb_build_array(:'role_el'),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', '*', 'effect', 'deny'))));
select pg_temp.expect(not pg_temp.sees(:'ET1', :'db_a') and not pg_temp.sees(:'ET1', :'db_b'), 'limit DENY dept=* hides every unit (beats the role ALLOW)');
select pg_temp.expect(not pg_temp.sees_fault(:'ET1', :'fault'), 'limit DENY dept=* hides the faults');
select pg_temp.as_user(:'ET1');
set role authenticated;
select pg_temp.expect(not public.has_perm('equipment.view', 'RA1', 'electrical') and not public.has_perm('equipment.view', 'RA1', 'refrigeration')
  and not public.has_perm('equipment.view', 'RB1', 'ac'), 'limit DENY dept=* denies every department');
select pg_temp.expect(not (my_access()->'perms' ? 'faults.repair') and not (my_access()->'perms' ? 'equipment.view'), 'and the app shows none of them');
select pg_temp.must_fail(format($$select public.add_repair('{"client_id":"%s","fault_id":"%s","notes":"x"}')$$, gen_random_uuid(), :'fault'), 'NOT_AUTHORIZED',
  'limit DENY dept=* blocks the repair RPC');
select pg_temp.expect(not public.can_upload_asset_photo('RA1/' || :'db_a' || '/x.jpg'), 'limit DENY dept=* blocks photo upload (Storage)');
reset role;

-- ── user limit: DENY every zone ──────────────────────────────────────
select pg_temp.set_access(jsonb_build_object('staff_id', :'et1', 'roles', jsonb_build_array(:'role_el'),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'zone', 'value', '*', 'effect', 'deny'))));
select pg_temp.expect(not pg_temp.sees(:'ET1', :'db_a') and not pg_temp.sees(:'ET1', :'db_b'), 'limit DENY zone=* hides the units of every zone');
select pg_temp.expect(not pg_temp.sees_fault(:'ET1', :'fault'), 'limit DENY zone=* hides the faults');
select pg_temp.as_user(:'ET1');
set role authenticated;
select pg_temp.expect(not public.has_perm('faults.repair', 'RA1', 'electrical') and not public.has_perm('faults.repair', 'RB1', 'electrical'),
  'limit DENY zone=* denies every zone');
select pg_temp.must_fail(format($$select public.add_repair('{"client_id":"%s","fault_id":"%s","notes":"x"}')$$, gen_random_uuid(), :'fault'), 'NOT_AUTHORIZED',
  'limit DENY zone=* blocks the repair RPC');
reset role;

-- ── removing the DENY restores only what was granted ─────────────────
select pg_temp.set_access(jsonb_build_object('staff_id', :'et1', 'roles', jsonb_build_array(:'role_el')));
select pg_temp.expect(pg_temp.sees(:'ET1', :'db_a') and pg_temp.sees(:'ET1', :'db_b') and pg_temp.sees_fault(:'ET1', :'fault'),
  'removing the limit restores the role''s access');
select pg_temp.expect(not pg_temp.sees(:'ET1', :'rf_a') and not pg_temp.sees(:'ET1', :'rf_b'), 'and nothing more (no refrigeration)');
select pg_temp.as_user(:'ET1');
set role authenticated;
select pg_temp.expect(not (my_access()->'perms' ? 'faults.close') and not (my_access()->'perms' ? 'faults.report'), 'no permission the role does not give');
reset role;

-- ── role scope: DENY every department / every zone ───────────────────
select pg_temp.save_role(jsonb_build_object('id', :'role_el', 'name_ar', 'كهرباء', 'name_en', 'Electrical',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'equipment.view'), jsonb_build_object('code', 'faults.view')),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', 'electrical'), jsonb_build_object('kind', 'zone', 'value', '*'),
    jsonb_build_object('kind', 'dept', 'value', '*', 'effect', 'deny'))));
select pg_temp.expect(not pg_temp.sees(:'ET1', :'db_a') and not pg_temp.sees(:'ET1', :'db_b'), 'role DENY dept=* stops the role covering any department');
select pg_temp.save_role(jsonb_build_object('id', :'role_el', 'name_ar', 'كهرباء', 'name_en', 'Electrical',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'equipment.view'), jsonb_build_object('code', 'faults.view')),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', 'electrical'), jsonb_build_object('kind', 'store', 'value', 'RA1'),
    jsonb_build_object('kind', 'store', 'value', 'RB1'), jsonb_build_object('kind', 'zone', 'value', '*', 'effect', 'deny'))));
select pg_temp.expect(not pg_temp.sees(:'ET1', :'db_a') and not pg_temp.sees(:'ET1', :'db_b'), 'role DENY zone=* beats branches the role lists');
select pg_temp.save_role(jsonb_build_object('id', :'role_el', 'name_ar', 'كهرباء', 'name_en', 'Electrical',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'equipment.view'), jsonb_build_object('code', 'faults.view')),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', 'electrical'), jsonb_build_object('kind', 'zone', 'value', '*'))));
select pg_temp.expect(pg_temp.sees(:'ET1', :'db_a') and pg_temp.sees(:'ET1', :'db_b'), 'removing the role DENY restores the role''s scope');

-- ── scope of an individual ALLOW: DENY every zone ────────────────────
select pg_temp.set_access(jsonb_build_object('staff_id', :'et1', 'roles', jsonb_build_array(:'role_el'),
  'permissions', jsonb_build_array(jsonb_build_object('code', 'faults.repair'), jsonb_build_object('code', 'faults.update')),
  'scopes', jsonb_build_array(
    jsonb_build_object('permission', 'faults.repair', 'kind', 'dept', 'value', 'electrical'), jsonb_build_object('permission', 'faults.repair', 'kind', 'zone', 'value', :'zra'),
    jsonb_build_object('permission', 'faults.repair', 'kind', 'zone', 'value', '*', 'effect', 'deny'),
    jsonb_build_object('permission', 'faults.update', 'kind', 'dept', 'value', 'electrical'), jsonb_build_object('permission', 'faults.update', 'kind', 'zone', 'value', :'zra'))));
select pg_temp.as_user(:'ET1');
set role authenticated;
select pg_temp.expect(not public.has_perm('faults.repair', 'RA1', 'electrical'), 'an individual ALLOW whose scope DENIES zone=* gives nothing');
select pg_temp.expect(public.has_perm('faults.update', 'RA1', 'electrical'), 'another ALLOW without that DENY still works');
select pg_temp.must_fail(format($$select public.add_repair('{"client_id":"%s","fault_id":"%s","notes":"x"}')$$, gen_random_uuid(), :'fault'), 'NOT_AUTHORIZED',
  'the repair RPC refuses it');
reset role;
select pg_temp.set_access(jsonb_build_object('staff_id', :'et1', 'roles', jsonb_build_array(:'role_el'),
  'permissions', jsonb_build_array(jsonb_build_object('code', 'faults.repair'), jsonb_build_object('code', 'faults.update')),
  'scopes', jsonb_build_array(
    jsonb_build_object('permission', 'faults.repair', 'kind', 'dept', 'value', 'electrical'), jsonb_build_object('permission', 'faults.repair', 'kind', 'zone', 'value', :'zra'),
    jsonb_build_object('permission', 'faults.update', 'kind', 'dept', 'value', 'electrical'), jsonb_build_object('permission', 'faults.update', 'kind', 'zone', 'value', :'zra'))));
select pg_temp.as_user(:'ET1');
set role authenticated;
select pg_temp.expect(public.has_perm('faults.repair', 'RA1', 'electrical') and not public.has_perm('faults.repair', 'RB1', 'electrical'),
  'without the DENY the ALLOW covers its zone only');
reset role;

-- ── built-in access: wildcard DENY in the limits ─────────────────────
select pg_temp.set_access(jsonb_build_object('staff_id', :'rf1', 'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', '*', 'effect', 'deny'))));
select pg_temp.expect(not pg_temp.sees(:'RF1', :'rf_a') and not pg_temp.sees(:'RF1', :'rf_a2'), 'limit DENY dept=* removes the built-in technician''s units');
select pg_temp.as_user(:'RF1');
set role authenticated;
select pg_temp.must_fail(format($$select public.add_repair('{"client_id":"%s","asset_id":"%s","notes":"x"}')$$, gen_random_uuid(), :'rf_a'), 'NOT_AUTHORIZED',
  'and his built-in repair');
reset role;
select pg_temp.set_access(jsonb_build_object('staff_id', :'rf1', 'scopes', jsonb_build_array(jsonb_build_object('kind', 'zone', 'value', '*', 'effect', 'deny'))));
select pg_temp.expect(not pg_temp.sees(:'RF1', :'rf_a') and not pg_temp.sees(:'RF1', :'rf_a2'), 'limit DENY zone=* removes the built-in technician''s units');
select pg_temp.set_access(jsonb_build_object('staff_id', :'rf1'));
select pg_temp.expect(pg_temp.sees(:'RF1', :'rf_a') and pg_temp.sees(:'RF1', :'rf_a2') and not pg_temp.sees(:'RF1', :'rf_b') and not pg_temp.sees(:'RF1', :'db_a'),
  'removing it restores exactly the built-in access (his zone, refrigeration only)');
select pg_temp.set_access(jsonb_build_object('staff_id', :'rf1', 'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', '*', 'effect', 'deny'))));
select pg_temp.as_user(:'BM1');
set role authenticated;
select pg_temp.expect(pg_temp.sees(:'BM1', :'rf_a'), 'another user''s limit changes nothing for the branch manager');
reset role;
select pg_temp.set_access(jsonb_build_object('staff_id', :'rf1'));

-- ── specific scopes keep working ─────────────────────────────────────
select pg_temp.set_access(jsonb_build_object('staff_id', :'et1', 'roles', jsonb_build_array(:'role_el'),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'zone', 'value', :'zrb', 'effect', 'deny'))));
select pg_temp.expect(pg_temp.sees(:'ET1', :'db_a') and not pg_temp.sees(:'ET1', :'db_b'), 'DENY one zone hides that zone only');
select pg_temp.set_access(jsonb_build_object('staff_id', :'et1', 'roles', jsonb_build_array(:'role_el'),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', 'refrigeration', 'effect', 'deny'))));
select pg_temp.expect(pg_temp.sees(:'ET1', :'db_a') and pg_temp.sees(:'ET1', :'db_b'), 'DENY another department leaves electrical');
select pg_temp.set_access(jsonb_build_object('staff_id', :'et1', 'roles', jsonb_build_array(:'role_el'),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', 'electrical', 'effect', 'deny'))));
select pg_temp.expect(not pg_temp.sees(:'ET1', :'db_a') and not pg_temp.sees(:'ET1', :'db_b'), 'DENY that department hides it');
select pg_temp.set_access(jsonb_build_object('staff_id', :'et1', 'roles', jsonb_build_array(:'role_el'),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'store', 'value', 'RA1', 'effect', 'deny'))));
select pg_temp.expect(not pg_temp.sees(:'ET1', :'db_a') and pg_temp.sees(:'ET1', :'db_b'), 'DENY one branch hides that branch only');
select pg_temp.set_access(jsonb_build_object('staff_id', :'et1', 'roles', jsonb_build_array(:'role_el'),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'zone', 'value', :'zra'))));
select pg_temp.expect(pg_temp.sees(:'ET1', :'db_a') and not pg_temp.sees(:'ET1', :'db_b'), 'a zone limit (ALLOW) narrows to that zone');
select pg_temp.save_role(jsonb_build_object('id', :'role_el', 'name_ar', 'كهرباء', 'name_en', 'Electrical',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'equipment.view')),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', '*'), jsonb_build_object('kind', 'zone', 'value', :'zrb'))));
select pg_temp.set_access(jsonb_build_object('staff_id', :'et1', 'roles', jsonb_build_array(:'role_el')));
select pg_temp.expect(not pg_temp.sees(:'ET1', :'db_a') and pg_temp.sees(:'ET1', :'db_b') and pg_temp.sees(:'ET1', :'rf_b'),
  'an ALLOW of every department in one zone still works');

-- ── maintenance-manager scopes (migration 28): a DENY on "all zones" applies to every zone ──
\set MM1 '00000000-0000-0000-0000-0000000000e1'
select id as mm1 from public.staff where auth_user_id = :'MM1' \gset
select pg_temp.expect(pg_temp.sees(:'MM1', :'rf_a'), 'baseline: the maintenance manager sees refrigeration in his zone');
insert into public.manager_scopes(staff_id, kind, value, effect) values (:'mm1', 'zone', '*', 'deny');
select pg_temp.expect(not pg_temp.sees(:'MM1', :'rf_a') and not pg_temp.sees(:'MM1', :'rf_b'), 'manager DENY zone=* (settings screen) removes every zone');
select pg_temp.as_user(:'MM1');
set role authenticated;
select pg_temp.expect((select count(*) = 0 from public.asset_faults), 'and every fault');
reset role;
delete from public.manager_scopes where staff_id = :'mm1' and kind = 'zone' and value = '*' and effect = 'deny';
select pg_temp.expect(pg_temp.sees(:'MM1', :'rf_a') and not pg_temp.sees(:'MM1', :'rf_b'), 'removing it restores exactly his zone');

rollback;
