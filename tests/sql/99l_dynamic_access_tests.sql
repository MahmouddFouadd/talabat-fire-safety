-- Migration 33: admin-controlled roles, permissions and scopes. The acceptance case: the admin creates an
-- "electrical technician" role from the app (no code change), assigns it, a branch manager reports an electrical
-- fault, it is assigned, repaired — plus DENY beats ALLOW, limits narrow built-in access, disabled roles / users lose
-- access at once, no escalation, every change audited with its reason, and nobody gains access from the migration.
-- Runs after 99k (same fixtures: RA1 / RA2 in zone ZR-A, RB1 in ZR-B, BM1 at RA1, RF1 refrigeration ZR-A). Rolled back.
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
\set ADMIN '00000000-0000-0000-0000-00000000000a'
\set RF1 '00000000-0000-0000-0000-0000000000c1'
\set BM1 '00000000-0000-0000-0000-0000000000b1'
\set MM1 '00000000-0000-0000-0000-0000000000e1'
\set ET1 '00000000-0000-0000-0000-0000000000f1'
\set ET2 '00000000-0000-0000-0000-0000000000f2'
begin;

-- ── the migration gives nobody anything ──────────────────────────────
select pg_temp.expect((select count(*) >= 30 from public.permissions), 'the permission catalog is seeded');
select pg_temp.expect((select count(*) = 6 from public.access_roles where system_role is not null), 'the six built-in roles are listed');
select pg_temp.expect((select not active from public.access_roles where code = 'electrical_technician')
  and not exists (select 1 from public.staff_roles), 'the example role is inactive and nobody has a role');
select pg_temp.expect(not exists (select 1 from public.staff_permissions) and not exists (select 1 from public.staff_scopes), 'no individual ALLOW / DENY exists');
select pg_temp.expect(not exists (select 1 from public.permissions where category = 'admin' and grantable), 'administration stays with the main admin for now');

-- fixtures: an electrical tree, one board in RA1 (zone ZR-A), one in RB1 (zone ZR-B), two users with the new "custom" role
insert into public.asset_types(code, department, kind, name_ar, name_en) values ('PWR', 'electrical', 'group', 'القوى', 'Power');
insert into public.asset_types(code, department, parent_code, kind, name_ar, name_en, max_number) values ('DB', 'electrical', 'PWR', 'type', 'لوحة', 'Board', 20);
insert into public.assets(store_code, type_code, number, name) values ('RA1', 'DB', 1, 'لوحة RA1') returning id as db_a \gset
insert into public.assets(store_code, type_code, number, name) values ('RB1', 'DB', 1, 'لوحة RB1') returning id as db_b \gset
insert into auth.users values (:'ET1', 'et1@fs.local'), (:'ET2', 'et2@fs.local') on conflict do nothing;
insert into public.staff(full_name, username, role, auth_user_id) values ('Electrician 1', 'et1', 'custom', :'ET1') returning id as et1 \gset
insert into public.staff(full_name, username, role, auth_user_id) values ('Electrician 2', 'et2', 'custom', :'ET2') returning id as et2 \gset
select id as rf1 from public.staff where auth_user_id = :'RF1' \gset
select id as zra from public.zones where code = 'ZR-A' \gset
select id as rf_unit from public.assets where store_code = 'RA1' and type_code = 'RE' and number = 2 \gset

-- a custom user with nothing has no access
select pg_temp.as_user(:'ET1');
set role authenticated;
select pg_temp.expect((select count(*) = 0 from public.assets), 'a new custom user sees no equipment');
select pg_temp.expect((select jsonb_array_length(my_access()->'perms') = 0), 'and has no permissions');
select pg_temp.must_fail(format($$select public.report_fault('{"client_id":"%s","asset_id":"%s","description":"x","photos":["a"]}')$$, gen_random_uuid(), :'db_a'),
  'NOT_AUTHORIZED', 'and cannot report a fault');
select pg_temp.must_fail($$select public.save_access_role('{"code":"x1","name_ar":"x","name_en":"x","reason":"test"}')$$, 'NOT_AUTHORIZED', 'only the admin manages roles');
select pg_temp.must_fail($$insert into public.role_permissions(role_id, permission) select id, 'faults.close' from public.access_roles limit 1$$, '42501',
  'the access tables cannot be written directly');
reset role;

-- built-in users: unchanged
select pg_temp.as_user(:'BM1');
set role authenticated;
select pg_temp.expect((select count(*) from public.assets where store_code = 'RA1') >= 20, 'the branch manager still sees every unit of the branch');
select pg_temp.expect(not public.has_perm('faults.report'), 'built-in access is not a role permission (has_perm is only roles / ALLOWs)');
select pg_temp.expect((select my_access()->'perms' ? 'faults.report'), 'the app still sees the built-in permission');
reset role;

-- ── the admin creates the role from the app ──────────────────────────
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select pg_temp.must_fail($$select public.save_access_role('{"code":"electrical_tech","name_ar":"فني كهرباء","name_en":"Electrician","permissions":[{"code":"faults.view"}]}')$$,
  'REASON_REQUIRED', 'every change needs a reason');
select pg_temp.must_fail($$select public.save_access_role('{"code":"electrical_tech","name_ar":"فني كهرباء","name_en":"Electrician","reason":"new team","permissions":[{"code":"faults.view"}],"scopes":[{"kind":"dept","value":"electrical"}]}')$$,
  'SCOPE_REQUIRED', 'a role needs departments and a place');
select pg_temp.must_fail($$select public.save_access_role('{"code":"electrical_tech","name_ar":"x","name_en":"x","reason":"new team","permissions":[{"code":"admin.users"}]}')$$,
  'INVALID_PERMISSION', 'administration permissions cannot be granted yet');
select pg_temp.must_fail($$select public.save_access_role('{"code":"electrical_tech","name_ar":"x","name_en":"x","reason":"new team","permissions":[],"scopes":[{"kind":"dept","value":"plumbing"}]}')$$,
  'INVALID_SCOPE', 'an unknown department is refused');
select pg_temp.must_fail($$select public.save_access_role('{"code":"Bad Code","name_ar":"x","name_en":"x","reason":"new team"}')$$, 'INVALID_ROLE_CODE', 'role codes are checked');
select (public.save_access_role(jsonb_build_object('code', 'electrical_tech', 'name_ar', 'فني كهرباء', 'name_en', 'Electrical technician', 'reason', 'new electrical team',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'equipment.view'), jsonb_build_object('code', 'equipment.history'), jsonb_build_object('code', 'faults.view'),
    jsonb_build_object('code', 'faults.receive'), jsonb_build_object('code', 'faults.update'), jsonb_build_object('code', 'faults.repair'), jsonb_build_object('code', 'photos.view')),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', 'electrical'), jsonb_build_object('kind', 'zone', 'value', :'zra'),
    jsonb_build_object('kind', 'mode', 'value', 'assigned_only'))))->>'id') as role_et \gset
select pg_temp.must_fail(format($$select public.save_access_role('{"id":"%s","code":"other","name_ar":"x","name_en":"x","reason":"rename"}')$$, :'role_et'),
  'ROLE_CODE_FIXED', 'a role code never changes');
select pg_temp.must_fail($$select public.save_access_role('{"code":"electrical_tech","name_ar":"x","name_en":"x","reason":"again"}')$$, 'ROLE_CODE_TAKEN', 'role codes are unique');
select pg_temp.must_fail(format($$select public.save_access_role('{"id":"%s","name_ar":"x","name_en":"x","reason":"edit"}')$$, (select id from public.access_roles where code = 'branch_manager')),
  'ROLE_SYSTEM', 'built-in roles are not edited here');
-- a second role: receives every electrical fault in all zones (notified), no "assigned only"
select (public.save_access_role(jsonb_build_object('code', 'electrical_lead', 'name_ar', 'مشرف كهرباء', 'name_en', 'Electrical lead', 'reason', 'lead',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'equipment.view'), jsonb_build_object('code', 'faults.view'), jsonb_build_object('code', 'faults.receive')),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', 'electrical'), jsonb_build_object('kind', 'zone', 'value', '*'))))->>'id') as role_lead \gset

select pg_temp.must_fail(format($$select public.set_staff_access('{"staff_id":"%s","roles":["%s"]}')$$, :'et1', :'role_et'), 'REASON_REQUIRED', 'assigning a role needs a reason');
select pg_temp.must_fail(format($$select public.set_staff_access('{"staff_id":"%s","roles":["%s"],"reason":"x y z"}')$$,
  (select id from public.staff where auth_user_id = :'ADMIN'), :'role_et'), 'TARGET_IS_ADMIN', 'the main admin already has everything');
select public.set_staff_access(jsonb_build_object('staff_id', :'et1', 'roles', jsonb_build_array(:'role_et'), 'reason', 'joined electrical team'));
select public.set_staff_access(jsonb_build_object('staff_id', :'et2', 'roles', jsonb_build_array(:'role_lead'), 'reason', 'electrical lead'));
select pg_temp.expect((select count(*) = 1 from public.access_history(:'et1', null, 50) where entity = 'staff_roles' and detail->>'reason' = 'joined electrical team'),
  'the assignment is in the access history with its reason');
select pg_temp.expect((select count(*) >= 7 from public.audit_logs where entity = 'role_permissions' and detail->>'reason' = 'new electrical team'),
  'each permission of the new role is audited with the reason');
select pg_temp.expect((select (public.access_check(:'et1', 'faults.repair', 'RA1', 'electrical'))->>'reason' = 'role'), 'preview: allowed by the role in its zone');
select pg_temp.expect((select (public.access_check(:'et1', 'faults.repair', 'RB1', 'electrical'))->>'reason' = 'missing'), 'preview: not in another zone');
select pg_temp.expect((select (public.access_check(:'et1', 'faults.repair', 'RA1', 'refrigeration'))->>'reason' = 'missing'), 'preview: not another department');
reset role;

-- ── scope: department + zone ─────────────────────────────────────────
select pg_temp.as_user(:'ET1');
set role authenticated;
select pg_temp.expect((select count(*) = 1 from public.assets where id = :'db_a'), 'the electrician sees the board in his zone');
select pg_temp.expect((select count(*) = 0 from public.assets where id = :'db_b'), 'not the board in another zone');
select pg_temp.expect((select count(*) = 0 from public.assets where category = 'refrigeration'), 'and no refrigeration units');
select pg_temp.expect((select my_access()->'perms' ? 'faults.repair') and not (select my_access()->'perms' ? 'faults.close'), 'the app gets exactly the role''s permissions');
select pg_temp.expect(public.has_perm('faults.repair', 'RA1', 'electrical') and not public.has_perm('faults.repair', 'RB1', 'electrical'), 'has_perm follows the scope');
select pg_temp.expect(not public.can_upload_asset_photo('RA1/' || :'db_a' || '/x.jpg'), 'no photo upload without photos.upload');
reset role;

-- ── the branch manager reports an electrical fault (built-in: any department of the branch) ──
select pg_temp.as_user(:'BM1');
set role authenticated;
insert into storage.objects(bucket_id, name, owner) values ('maintenance', 'RA1/' || :'db_a' || '/f1.jpg', :'BM1');
select (public.report_fault(jsonb_build_object('client_id', gen_random_uuid(), 'asset_id', :'db_a', 'description', 'اللوحة بتفصل',
  'photos', jsonb_build_array('RA1/' || :'db_a' || '/f1.jpg')))->>'id') as fault \gset
reset role;
select pg_temp.expect(exists (select 1 from public.notifications where recipient_id = :'et2' and kind = 'fault_new'), 'the electrical lead is notified (faults.receive, all zones)');
select pg_temp.expect(not exists (select 1 from public.notifications where recipient_id = :'et1' and kind = 'fault_new'), '"assigned only" users are not notified of new faults');

select pg_temp.as_user(:'ET1');
set role authenticated;
select pg_temp.expect((select count(*) = 0 from public.asset_faults where id = :'fault'), 'an unassigned fault is hidden from "assigned only" users');
select pg_temp.must_fail(format($$select public.update_fault('%s', 'in_progress', null)$$, :'fault'), 'NOT_AUTHORIZED', 'and they cannot work on it');
select pg_temp.must_fail(format($$select public.assign_fault('%s', '%s')$$, :'fault', :'et1'), 'FAULT_NOT_FOUND', 'nor assign it to themselves');
reset role;
select pg_temp.as_user(:'ET2');
set role authenticated;
select pg_temp.expect((select count(*) = 1 from public.asset_faults where id = :'fault'), 'the lead sees it');
select pg_temp.must_fail(format($$select public.assign_fault('%s', '%s')$$, :'fault', :'et1'), 'NOT_AUTHORIZED', 'but cannot assign without faults.assign');
reset role;
select pg_temp.as_user(:'MM1');
set role authenticated;
select pg_temp.must_fail(format($$select public.assign_fault('%s', '%s')$$, :'fault', :'et1'), 'FAULT_NOT_FOUND', 'a refrigeration manager has nothing to do with it');
reset role;

-- ── the admin assigns it ─────────────────────────────────────────────
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select pg_temp.expect((select array_agg(staff_id order by full_name) = array[:'et1'::uuid, :'et2'::uuid] from public.eligible_assignees(:'fault')),
  'eligible: the two electricians, nobody from refrigeration');
select pg_temp.must_fail(format($$select public.assign_fault('%s', '%s')$$, :'fault', :'rf1'), 'ASSIGNEE_NOT_ELIGIBLE', 'a refrigeration technician cannot be assigned');
select public.assign_fault(:'fault', :'et1', 'عاجل');
reset role;
select pg_temp.expect((select assigned_to = :'et1' and assigned_at is not null from public.asset_faults where id = :'fault'), 'the fault is assigned');
select pg_temp.expect(exists (select 1 from public.asset_fault_events where fault_id = :'fault' and kind = 'assigned' and note like 'تعيين: Electrician 1%'),
  'the assignment is in the fault history');
select pg_temp.expect(exists (select 1 from public.notifications where recipient_id = :'et1' and kind = 'fault_assigned'), 'the electrician is notified');

select pg_temp.as_user(:'ET1');
set role authenticated;
select pg_temp.expect((select count(*) = 1 from public.asset_faults where id = :'fault'), 'now the electrician sees it');
select public.update_fault(:'fault', 'in_progress', 'بدأت');
select pg_temp.expect((select (public.add_repair(jsonb_build_object('client_id', gen_random_uuid(), 'fault_id', :'fault', 'notes', 'تغيير قاطع')))->>'replayed' = 'false'),
  'and records the repair');
select pg_temp.must_fail(format($$select public.review_fault_close('%s', 'approve', null)$$, :'fault'), 'NOT_AUTHORIZED', 'closing approval is not his');
reset role;
select pg_temp.expect(exists (select 1 from public.notifications where recipient_id = (select id from public.staff where auth_user_id = :'BM1') and kind = 'fault_status'),
  'the reporter follows the progress');

-- ── DENY beats ALLOW ─────────────────────────────────────────────────
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select public.set_staff_access(jsonb_build_object('staff_id', :'et1', 'roles', jsonb_build_array(:'role_et'), 'reason', 'no repairs for now',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'faults.repair', 'effect', 'deny', 'note', 'training'))));
select pg_temp.expect((select (public.access_check(:'et1', 'faults.repair', 'RA1', 'electrical'))->>'reason' = 'user_deny'), 'preview shows the user DENY');
select pg_temp.expect((select p->>'effective' = 'deny' from jsonb_array_elements(public.access_preview(:'et1')->'permissions') p where p->>'code' = 'faults.repair'),
  'the full preview shows it denied');
reset role;
select pg_temp.as_user(:'ET1');
set role authenticated;
select pg_temp.must_fail(format($$select public.add_repair('{"client_id":"%s","fault_id":"%s","notes":"x"}')$$, gen_random_uuid(), :'fault'), 'NOT_AUTHORIZED',
  'a user DENY beats the role ALLOW');
select pg_temp.expect(not (select my_access()->'perms' ? 'faults.repair'), 'and the app hides it');
reset role;

-- a DENY narrows built-in access too; limits narrow where
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select public.set_staff_access(jsonb_build_object('staff_id', :'rf1', 'reason', 'RA2 only this month', 'permissions', jsonb_build_array(jsonb_build_object('code', 'faults.repair', 'effect', 'deny')),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'store', 'value', 'RA2'))));
reset role;
select pg_temp.as_user(:'RF1');
set role authenticated;
select pg_temp.expect((select count(*) = 0 from public.assets where store_code = 'RA1') and (select count(*) > 0 from public.assets where store_code = 'RA2'),
  'a limit narrows a built-in technician to one branch');
select pg_temp.must_fail(format($$select public.add_repair('{"client_id":"%s","asset_id":"%s","notes":"x"}')$$, gen_random_uuid(),
  (select id from public.assets where store_code = 'RA2' limit 1)), 'NOT_AUTHORIZED', 'a DENY removes a built-in action');
reset role;
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select public.set_staff_access(jsonb_build_object('staff_id', :'rf1', 'reason', 'back to normal'));
reset role;
select pg_temp.as_user(:'RF1');
set role authenticated;
select pg_temp.expect((select count(*) > 0 from public.assets where store_code = 'RA1'), 'removing the overrides restores the built-in access');
reset role;

-- ── per-user ALLOW with its own scope; edit vs activate ──────────────
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select pg_temp.must_fail(format($$select public.set_staff_access('{"staff_id":"%s","roles":["%s"],"reason":"edit boards","permissions":[{"code":"equipment.edit"}]}')$$,
  :'et2', :'role_lead'), 'SCOPE_REQUIRED', 'an individual ALLOW needs its own scope');
select public.set_staff_access(jsonb_build_object('staff_id', :'et2', 'roles', jsonb_build_array(:'role_lead'), 'reason', 'edit boards',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'equipment.edit')),
  'scopes', jsonb_build_array(jsonb_build_object('permission', 'equipment.edit', 'kind', 'dept', 'value', 'electrical'),
                              jsonb_build_object('permission', 'equipment.edit', 'kind', 'zone', 'value', '*'))));
reset role;
select pg_temp.as_user(:'ET2');
set role authenticated;
update public.assets set brand = 'ABB' where id = :'db_b';
select pg_temp.expect((select brand = 'ABB' from public.assets where id = :'db_b'), 'equipment.edit lets the lead edit a board');
select pg_temp.must_fail(format($$update public.assets set active = false where id = '%s'$$, :'db_b'), 'NOT_AUTHORIZED', 'but not deactivate it (equipment.activate)');
update public.assets set brand = 'X' where id = :'rf_unit';
reset role;
select pg_temp.expect((select brand is distinct from 'X' from public.assets where id = :'rf_unit'), 'nor touch refrigeration units');

-- ── catalog groups in a scope; disabled role; disabled user ──────────
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select public.save_access_role(jsonb_build_object('id', :'role_et', 'name_ar', 'فني كهرباء', 'name_en', 'Electrical technician', 'reason', 'power systems only',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'equipment.view')),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', 'electrical'), jsonb_build_object('kind', 'zone', 'value', :'zra'),
    jsonb_build_object('kind', 'type', 'value', 'PWR'))));
reset role;
select pg_temp.as_user(:'ET1');
set role authenticated;
select pg_temp.expect((select count(*) = 1 from public.assets where id = :'db_a'), 'a catalog group in the scope covers the types under it');
reset role;
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select public.save_access_role(jsonb_build_object('id', :'role_et', 'name_ar', 'فني كهرباء', 'name_en', 'Electrical technician', 'reason', 'paused', 'active', false,
  'permissions', jsonb_build_array(jsonb_build_object('code', 'equipment.view')), 'scopes', '[]'::jsonb));
reset role;
select pg_temp.as_user(:'ET1');
set role authenticated;
select pg_temp.expect((select count(*) = 0 from public.assets), 'a disabled role gives nothing, at once');
reset role;
update public.staff set active = false where id = :'et2';
select pg_temp.as_user(:'ET2');
set role authenticated;
select pg_temp.expect((select count(*) = 0 from public.assets) and my_access() is null, 'a disabled user has no access');
reset role;
select pg_temp.as_user(:'ADMIN');
select pg_temp.expect((select count(*) >= 1 from public.access_history(null, :'role_et'::uuid, 100) where detail->>'reason' = 'paused'), 'role history is kept');

-- ── templates and plans follow their permissions ─────────────────────
select pg_temp.as_user(:'ET1');
set role authenticated;
select pg_temp.must_fail($$select public.save_maintenance_plan('{"type_code":"DB","interval_value":30}')$$, 'NOT_AUTHORIZED', 'plans need maintenance.plans');
select pg_temp.must_fail($$select public.access_preview('00000000-0000-0000-0000-000000000000')$$, 'NOT_AUTHORIZED', 'users only preview themselves');
select pg_temp.expect((select (access_preview(current_staff_id()))->'staff'->>'role' = 'custom'), 'a user can see their own access');
reset role;

rollback;
