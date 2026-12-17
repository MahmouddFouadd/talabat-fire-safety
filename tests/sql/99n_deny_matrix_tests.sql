-- Migration 33 (security fix, review round 2): DENY wins across every authorization path, at the database layer.
-- Regression matrix: role permission DENY, role SCOPE DENY (specific and "*"), user permission DENY, user scope DENY
-- (limits), against built-in (legacy) access and against role / user ALLOWs; several roles where one allows and
-- another denies; inactive role; inactive user. Each restricted target is checked on equipment RLS, fault visibility,
-- the repair RPC, photo upload (Storage) and photo visibility, has_perm / access_check; removing the DENY must restore
-- exactly the access that existed before. Same fixtures as 99l / 99m. Rolled back.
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
create or replace function pg_temp.sees_photo(uid text, p_path text) returns boolean language plpgsql as $$
declare n int;
begin
  perform pg_temp.as_user(uid);
  execute 'set local role authenticated';
  select count(*) into n from public.asset_photos where path = p_path;
  execute 'reset role';
  return n = 1;
end $$;
create or replace function pg_temp.can(uid text, stmt text) returns boolean language plpgsql as $$
declare r boolean;
begin
  perform pg_temp.as_user(uid);
  execute 'set local role authenticated';
  execute 'select ' || stmt into r;
  execute 'reset role';
  return coalesce(r, false);
end $$;
-- the repair RPC succeeds? (rolled back to a savepoint either way, so nothing is recorded)
create or replace function pg_temp.repairs(uid text, p_asset uuid) returns boolean language plpgsql as $$
begin
  perform pg_temp.as_user(uid);
  begin
    execute 'set local role authenticated';
    perform public.add_repair(jsonb_build_object('client_id', gen_random_uuid(), 'asset_id', p_asset, 'notes', 'x'));
    raise exception 'ROLLBACK_OK';
  exception when others then
    execute 'reset role';
    if sqlerrm = 'ROLLBACK_OK' then return true; end if;
    if sqlerrm like 'NOT_AUTHORIZED%' then return false; end if;
    raise;
  end;
end $$;
\set MM1 '00000000-0000-0000-0000-0000000000e1'
begin;

-- fixtures: electrical boards (RA1 / RB1), a custom-role user, a refrigeration fault with a photo in RA1
insert into public.asset_types(code, department, kind, name_ar, name_en) values ('PWR', 'electrical', 'group', 'القوى', 'Power');
insert into public.asset_types(code, department, parent_code, kind, name_ar, name_en, max_number) values ('DB', 'electrical', 'PWR', 'type', 'لوحة', 'Board', 20);
insert into public.assets(store_code, type_code, number, name) values ('RA1', 'DB', 1, 'لوحة RA1') returning id as db_a \gset
insert into public.assets(store_code, type_code, number, name) values ('RB1', 'DB', 1, 'لوحة RB1') returning id as db_b \gset
insert into auth.users values (:'ET1', 'et1@fs.local') on conflict do nothing;
insert into public.staff(full_name, username, role, auth_user_id) values ('Electrician 1', 'et1', 'custom', :'ET1') returning id as et1 \gset
select id as rf1 from public.staff where auth_user_id = :'RF1' \gset
select id as zra from public.zones where code = 'ZR-A' \gset
select id as rf_a from public.assets where store_code = 'RA1' and type_code = 'RE' and number = 2 \gset
select id as rf_a2 from public.assets where store_code = 'RA2' and category = 'refrigeration' limit 1 \gset
select id as rf_b from public.assets where store_code = 'RB1' and category = 'refrigeration' limit 1 \gset
select pg_temp.as_user(:'BM1');
set role authenticated;
insert into storage.objects(bucket_id, name, owner) values ('maintenance', 'RA1/' || :'rf_a' || '/n1.jpg', :'BM1');
select (public.report_fault(jsonb_build_object('client_id', gen_random_uuid(), 'asset_id', :'rf_a', 'description', 'deny matrix',
  'photos', jsonb_build_array('RA1/' || :'rf_a' || '/n1.jpg')))->>'id') as fault \gset
reset role;
\set photo 'RA1/' :rf_a '/n1.jpg'
\set upload 'RA1/' :rf_a '/new.jpg'

-- ── baseline: the built-in refrigeration technician of zone ZR-A ─────
select pg_temp.expect(pg_temp.sees(:'RF1', :'rf_a') and pg_temp.sees(:'RF1', :'rf_a2') and not pg_temp.sees(:'RF1', :'rf_b') and not pg_temp.sees(:'RF1', :'db_a'),
  'baseline: RF1 sees refrigeration in his zone only');
select pg_temp.expect(pg_temp.sees_fault(:'RF1', :'fault') and pg_temp.sees_photo(:'RF1', :'photo'), 'baseline: RF1 sees the fault and its photo');
select pg_temp.expect(pg_temp.repairs(:'RF1', :'rf_a') and pg_temp.can(:'RF1', format('public.can_upload_asset_photo(%L)', :'upload')),
  'baseline: RF1 can repair and upload photos');

-- ── 1. role SCOPE DENY (specific department) against built-in access ──
select pg_temp.save_role(jsonb_build_object('code', 'no_fridge', 'name_ar', 'بدون تبريد', 'name_en', 'No refrigeration',
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', 'refrigeration', 'effect', 'deny')))) as role_nofridge \gset
select pg_temp.set_access(jsonb_build_object('staff_id', :'rf1', 'roles', jsonb_build_array(:'role_nofridge')));
select pg_temp.expect(not pg_temp.sees(:'RF1', :'rf_a') and not pg_temp.sees(:'RF1', :'rf_a2'), 'role scope DENY dept=refrigeration: equipment RLS denies built-in access');
select pg_temp.expect(not pg_temp.sees_fault(:'RF1', :'fault'), 'role scope DENY: the fault is hidden');
select pg_temp.expect(not pg_temp.sees_photo(:'RF1', :'photo'), 'role scope DENY: the photo is hidden');
select pg_temp.expect(not pg_temp.repairs(:'RF1', :'rf_a'), 'role scope DENY: the repair RPC refuses');
select pg_temp.expect(not pg_temp.can(:'RF1', format('public.can_upload_asset_photo(%L)', :'upload')), 'role scope DENY: photo upload refused (Storage)');
select pg_temp.expect(not pg_temp.can(:'RF1', $$public.has_perm('faults.repair', 'RA1', 'refrigeration')$$), 'role scope DENY: has_perm is false');
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select pg_temp.expect((public.access_check(:'rf1', 'equipment.view', 'RA1', 'refrigeration'))->>'allowed' = 'false', 'role scope DENY: the admin preview says denied');
reset role;
select pg_temp.set_access(jsonb_build_object('staff_id', :'rf1'));
select pg_temp.expect(pg_temp.sees(:'RF1', :'rf_a') and pg_temp.sees(:'RF1', :'rf_a2') and not pg_temp.sees(:'RF1', :'rf_b') and not pg_temp.sees(:'RF1', :'db_a')
  and pg_temp.sees_fault(:'RF1', :'fault') and pg_temp.sees_photo(:'RF1', :'photo') and pg_temp.repairs(:'RF1', :'rf_a'),
  'removing the role restores exactly the built-in access');

-- ── 2. role SCOPE DENY zone=* against built-in access ────────────────
select pg_temp.save_role(jsonb_build_object('id', :'role_nofridge', 'name_ar', 'بدون مناطق', 'name_en', 'No zones', 'permissions', '[]'::jsonb,
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'zone', 'value', '*', 'effect', 'deny'))));
select pg_temp.set_access(jsonb_build_object('staff_id', :'rf1', 'roles', jsonb_build_array(:'role_nofridge')));
select pg_temp.expect(not pg_temp.sees(:'RF1', :'rf_a') and not pg_temp.sees(:'RF1', :'rf_a2') and not pg_temp.sees_fault(:'RF1', :'fault')
  and not pg_temp.sees_photo(:'RF1', :'photo') and not pg_temp.repairs(:'RF1', :'rf_a')
  and not pg_temp.can(:'RF1', format('public.can_upload_asset_photo(%L)', :'upload')), 'role scope DENY zone=* denies every built-in path');
-- ── 3. role SCOPE DENY of a specific zone / branch: only that place ──
select pg_temp.save_role(jsonb_build_object('id', :'role_nofridge', 'name_ar', 'بدون RA1', 'name_en', 'Not RA1', 'permissions', '[]'::jsonb,
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'store', 'value', 'RA1', 'effect', 'deny'))));
select pg_temp.expect(not pg_temp.sees(:'RF1', :'rf_a') and pg_temp.sees(:'RF1', :'rf_a2') and not pg_temp.repairs(:'RF1', :'rf_a') and pg_temp.repairs(:'RF1', :'rf_a2'),
  'role scope DENY of one branch removes that branch only');
-- ── 4. an inactive role's DENY does not apply ────────────────────────
select pg_temp.save_role(jsonb_build_object('id', :'role_nofridge', 'name_ar', 'بدون RA1', 'name_en', 'Not RA1', 'permissions', '[]'::jsonb, 'active', false,
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'store', 'value', 'RA1', 'effect', 'deny'))));
select pg_temp.expect(pg_temp.sees(:'RF1', :'rf_a') and pg_temp.repairs(:'RF1', :'rf_a'), 'an inactive role neither grants nor denies');
select pg_temp.set_access(jsonb_build_object('staff_id', :'rf1'));

-- ── 5. role PERMISSION DENY against built-in access ──────────────────
select pg_temp.save_role(jsonb_build_object('code', 'no_repairs', 'name_ar', 'بدون إصلاح', 'name_en', 'No repairs',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'faults.repair', 'effect', 'deny')))) as role_norepair \gset
select pg_temp.set_access(jsonb_build_object('staff_id', :'rf1', 'roles', jsonb_build_array(:'role_norepair')));
select pg_temp.expect(not pg_temp.repairs(:'RF1', :'rf_a'), 'role permission DENY removes the built-in repair');
select pg_temp.expect(pg_temp.sees(:'RF1', :'rf_a') and pg_temp.sees_fault(:'RF1', :'fault'), 'and nothing else (still sees his units and faults)');
-- ── 6. user permission DENY and user limit against built-in access ───
select pg_temp.set_access(jsonb_build_object('staff_id', :'rf1', 'permissions', jsonb_build_array(jsonb_build_object('code', 'photos.upload', 'effect', 'deny'))));
select pg_temp.expect(not pg_temp.can(:'RF1', format('public.can_upload_asset_photo(%L)', :'upload')) and pg_temp.repairs(:'RF1', :'rf_a'),
  'user permission DENY removes the built-in upload only');
select pg_temp.set_access(jsonb_build_object('staff_id', :'rf1', 'scopes', jsonb_build_array(jsonb_build_object('kind', 'store', 'value', 'RA2'))));
select pg_temp.expect(not pg_temp.sees(:'RF1', :'rf_a') and pg_temp.sees(:'RF1', :'rf_a2') and not pg_temp.sees_fault(:'RF1', :'fault'),
  'a user limit narrows built-in access to one branch');
select pg_temp.set_access(jsonb_build_object('staff_id', :'rf1'));
select pg_temp.expect(pg_temp.sees(:'RF1', :'rf_a') and pg_temp.repairs(:'RF1', :'rf_a') and pg_temp.can(:'RF1', format('public.can_upload_asset_photo(%L)', :'upload')),
  'removing the user rules restores exactly the built-in access');

-- ── 7. several roles: one allows, another denies → DENY wins ─────────
select pg_temp.save_role(jsonb_build_object('code', 'el_grant', 'name_ar', 'كهرباء', 'name_en', 'Electrical',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'equipment.view'), jsonb_build_object('code', 'faults.view'), jsonb_build_object('code', 'faults.repair'),
    jsonb_build_object('code', 'faults.update'), jsonb_build_object('code', 'photos.view'), jsonb_build_object('code', 'photos.upload')),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', 'electrical'), jsonb_build_object('kind', 'zone', 'value', '*')))) as role_grant \gset
select pg_temp.save_role(jsonb_build_object('code', 'el_block', 'name_ar', 'منع لوحات RA1', 'name_en', 'Block RA1',
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'store', 'value', 'RA1', 'effect', 'deny')))) as role_block \gset
select pg_temp.set_access(jsonb_build_object('staff_id', :'et1', 'roles', jsonb_build_array(:'role_grant', :'role_block')));
select pg_temp.expect(not pg_temp.sees(:'ET1', :'db_a') and pg_temp.sees(:'ET1', :'db_b'), 'one role allows, another denies one branch: the DENY wins there');
select pg_temp.expect(not pg_temp.can(:'ET1', $$public.has_perm('faults.repair', 'RA1', 'electrical')$$) and pg_temp.can(:'ET1', $$public.has_perm('faults.repair', 'RB1', 'electrical')$$),
  'has_perm agrees');
select pg_temp.save_role(jsonb_build_object('id', :'role_block', 'name_ar', 'منع الكهرباء', 'name_en', 'Block electrical', 'permissions', '[]'::jsonb,
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', '*', 'effect', 'deny'))));
select pg_temp.expect(not pg_temp.sees(:'ET1', :'db_a') and not pg_temp.sees(:'ET1', :'db_b'), 'another role''s DENY dept=* beats the ALLOW everywhere');
select pg_temp.save_role(jsonb_build_object('id', :'role_block', 'name_ar', 'منع الإصلاح', 'name_en', 'Block repairs', 'scopes', '[]'::jsonb,
  'permissions', jsonb_build_array(jsonb_build_object('code', 'faults.repair', 'effect', 'deny'))));
select pg_temp.expect(pg_temp.sees(:'ET1', :'db_a') and not pg_temp.can(:'ET1', $$public.has_perm('faults.repair', 'RA1', 'electrical')$$)
  and pg_temp.can(:'ET1', $$public.has_perm('faults.update', 'RA1', 'electrical')$$), 'another role''s permission DENY removes only that permission');
select pg_temp.set_access(jsonb_build_object('staff_id', :'et1', 'roles', jsonb_build_array(:'role_grant')));
select pg_temp.expect(pg_temp.sees(:'ET1', :'db_a') and pg_temp.sees(:'ET1', :'db_b') and not pg_temp.sees(:'ET1', :'rf_a')
  and pg_temp.can(:'ET1', $$public.has_perm('faults.repair', 'RA1', 'electrical')$$), 'removing the denying role restores the granted access, nothing more');
-- ── 8. user permission DENY and user scope DENY against a role ALLOW ─
select pg_temp.set_access(jsonb_build_object('staff_id', :'et1', 'roles', jsonb_build_array(:'role_grant'),
  'permissions', jsonb_build_array(jsonb_build_object('code', 'equipment.view', 'effect', 'deny'))));
select pg_temp.expect(not pg_temp.sees(:'ET1', :'db_a') and not pg_temp.sees(:'ET1', :'db_b'), 'user permission DENY beats the role ALLOW');
select pg_temp.set_access(jsonb_build_object('staff_id', :'et1', 'roles', jsonb_build_array(:'role_grant'),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'zone', 'value', :'zra', 'effect', 'deny'))));
select pg_temp.expect(not pg_temp.sees(:'ET1', :'db_a') and pg_temp.sees(:'ET1', :'db_b'), 'user scope DENY of a zone beats the role ALLOW there');
-- ── 9. inactive role, inactive user ──────────────────────────────────
select pg_temp.set_access(jsonb_build_object('staff_id', :'et1', 'roles', jsonb_build_array(:'role_grant')));
select pg_temp.save_role(jsonb_build_object('id', :'role_grant', 'name_ar', 'كهرباء', 'name_en', 'Electrical', 'active', false,
  'permissions', jsonb_build_array(jsonb_build_object('code', 'equipment.view')), 'scopes', '[]'::jsonb));
select pg_temp.expect(not pg_temp.sees(:'ET1', :'db_a') and not pg_temp.sees(:'ET1', :'db_b'), 'an inactive role gives nothing');
update public.staff set active = false where id = :'rf1';
select pg_temp.expect(not pg_temp.sees(:'RF1', :'rf_a') and not pg_temp.sees_fault(:'RF1', :'fault'), 'an inactive user has no access (built-in included)');
update public.staff set active = true where id = :'rf1';
select pg_temp.expect(pg_temp.sees(:'RF1', :'rf_a'), 'reactivating restores it');

-- ── 10. editing a role never wipes it by omission; a DENY on a work mode is refused ──
select pg_temp.save_role(jsonb_build_object('code', 'keep_me', 'name_ar', 'ثابت', 'name_en', 'Keep',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'equipment.view'), jsonb_build_object('code', 'faults.view')),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', 'electrical'), jsonb_build_object('kind', 'zone', 'value', '*')))) as role_keep \gset
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select pg_temp.must_fail(format($$select public.save_access_role('{"id":"%s","name_ar":"اسم جديد","name_en":"New name","reason":"rename"}')$$, :'role_keep'),
  'ACCESS_LISTS_REQUIRED', 'a rename without the permission / scope lists is refused');
select pg_temp.must_fail(format($$select public.save_access_role('{"id":"%s","name_ar":"اسم جديد","name_en":"New name","permissions":[],"reason":"rename"}')$$, :'role_keep'),
  'ACCESS_LISTS_REQUIRED', 'and so is one with only one of the lists');
reset role;
select pg_temp.expect((select count(*) = 2 from public.role_permissions where role_id = :'role_keep') and (select count(*) = 2 from public.role_scopes where role_id = :'role_keep')
  and (select name_ar = 'ثابت' from public.access_roles where id = :'role_keep'), 'the role keeps its name, permissions and scope');
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select pg_temp.must_fail($$select public.save_access_role('{"code":"mode_deny","name_ar":"x","name_en":"x","reason":"mode","scopes":[{"kind":"mode","value":"assigned_only","effect":"deny"}]}')$$,
  'INVALID_SCOPE', 'a role scope DENY on a work mode is refused (it could not mean anything)');
select pg_temp.must_fail(format($$select public.set_staff_access('{"staff_id":"%s","reason":"mode","scopes":[{"kind":"mode","value":"own_only","effect":"deny"}]}')$$, :'rf1'),
  'INVALID_SCOPE', 'a user limit DENY on a work mode is refused');
reset role;

rollback;
