-- Migration 35: teams as a scope (PR #48).
-- positive: a role scoped to team EL-A covers the faults assigned to EL-A's active members, in EL-A's department and place;
-- negative: across teams / departments / zones nothing leaks; a team DENY (one team or "*", in a role or as the
-- user's limit) wins over built-in roles and ALLOWs; team managers stay inside their scope; leads only when the admin
-- switches it on, only plain members of their own team within their zones; nobody adds themselves; history is
-- append-only; a member who leaves stops counting. compatibility: technicians of refrigeration / AC keep their
-- performance figures (99f etc. unchanged). Rolled back.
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
create or replace function pg_temp.sees_fault(uid text, p_fault uuid) returns boolean language plpgsql as $$
declare n int;
begin
  perform pg_temp.as_user(uid);
  execute 'set local role authenticated';
  select count(*) into n from public.asset_faults where id = p_fault;
  execute 'reset role';
  return n = 1;
end $$;
-- run an RPC as a user; returns the error code or 'ok'
create or replace function pg_temp.try(uid text, stmt text) returns text language plpgsql as $$
begin
  perform pg_temp.as_user(uid);
  execute 'set local role authenticated';
  begin execute stmt; exception when others then execute 'reset role'; return split_part(sqlerrm, ':', 1); end;
  execute 'reset role';
  return 'ok';
end $$;
create or replace function pg_temp.fault(p_asset uuid, p_assignee uuid) returns uuid language plpgsql as $$
declare a public.assets; v uuid;
begin
  select * into a from public.assets where id = p_asset;
  insert into public.asset_faults(fault_code, client_id, asset_id, store_code, zone_id, asset_label, type_code, description, reporter_name, assigned_to, assigned_at, status)
  values ('T-' || left(gen_random_uuid()::text, 8), gen_random_uuid(), a.id, a.store_code, (select zone_id from public.stores where store_code = a.store_code),
          a.label, a.type_code, 'team test', 'test', p_assignee, now(), 'open') returning id into v;
  return v;
end $$;
\set ADMIN '00000000-0000-0000-0000-00000000000a'
\set BM1 '00000000-0000-0000-0000-0000000000b1'
\set ET1 '00000000-0000-0000-0000-0000000000a1'
\set ET2 '00000000-0000-0000-0000-0000000000a2'
\set ET3 '00000000-0000-0000-0000-0000000000a3'
\set SV1 '00000000-0000-0000-0000-0000000000a4'
\set TM1 '00000000-0000-0000-0000-0000000000a5'
begin;
select id as zra from public.zones where code = 'ZR-A' \gset
select id as zrb from public.zones where code = 'ZR-B' \gset
select id as re2 from public.assets where store_code = 'RA1' and type_code = 'RE' and number = 2 \gset
insert into public.asset_types(code, department, kind, name_ar, name_en) values ('PDB', 'electrical', 'type', 'لوحة', 'Board');
insert into public.assets(store_code, type_code, number) values ('RA1', 'PDB', 1) returning id as db_a \gset
insert into public.assets(store_code, type_code, number) values ('RB1', 'PDB', 1) returning id as db_b \gset
insert into auth.users values (:'ET1', 'p-et1@fs.local'), (:'ET2', 'p-et2@fs.local'), (:'ET3', 'p-et3@fs.local'), (:'SV1', 'p-sv1@fs.local'), (:'TM1', 'p-tm1@fs.local') on conflict do nothing;
insert into public.staff(full_name, username, role, auth_user_id, zone_id) values ('P Electrician 1', 'pet1', 'custom', :'ET1', :'zra') returning id as et1 \gset
insert into public.staff(full_name, username, role, auth_user_id, zone_id) values ('P Electrician 2', 'pet2', 'custom', :'ET2', :'zra') returning id as et2 \gset
insert into public.staff(full_name, username, role, auth_user_id, zone_id) values ('P Electrician 3', 'pet3', 'custom', :'ET3', :'zrb') returning id as et3 \gset
insert into public.staff(full_name, username, role, auth_user_id, zone_id) values ('P Supervisor', 'psv1', 'custom', :'SV1', :'zra') returning id as sv1 \gset
insert into public.staff(full_name, username, role, auth_user_id, zone_id) values ('P Team manager', 'ptm1', 'custom', :'TM1', :'zra') returning id as tm1 \gset
select id as bm1 from public.staff where auth_user_id = :'BM1' \gset

-- ════ setup through the RPCs (admin) ════
select pg_temp.expect((select not leads_manage_members from public.team_settings), 'leads managing members is OFF by default');
select pg_temp.expect(pg_temp.try(:'ADMIN', $$select public.save_team('{"name":"EL-A","department":"electrical"}')$$) = 'REASON_REQUIRED', 'creating a team needs a reason');
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select public.save_team(jsonb_build_object('name', 'EL-A', 'department', 'electrical', 'reason', 'zone A electricians')) as ela \gset
select public.save_team(jsonb_build_object('name', 'EL-B', 'department', 'electrical', 'reason', 'second team')) as elb \gset
select public.save_team(jsonb_build_object('name', 'RF-A', 'department', 'refrigeration', 'reason', 'fridge team')) as rfa \gset
select public.add_team_member(jsonb_build_object('team_id', :'ela', 'staff_id', :'et1', 'reason', 'joins EL-A'));
select public.add_team_member(jsonb_build_object('team_id', :'elb', 'staff_id', :'et2', 'reason', 'joins EL-B'));
select public.add_team_member(jsonb_build_object('team_id', :'rfa', 'staff_id', :'et1', 'reason', 'also in fridge team'));
select public.add_team_member(jsonb_build_object('team_id', :'ela', 'staff_id', :'et3', 'reason', 'zone B member'));
select pg_temp.must_fail(format($$select public.add_team_member(jsonb_build_object('team_id', '%s', 'staff_id', '%s', 'reason', 'twice'))$$, :'ela', :'et1'), 'ALREADY_MEMBER', 'no double membership');
-- supervisor: faults of team EL-A in electrical, zone A only
select (public.save_access_role(jsonb_build_object('code', 'el_sup', 'name_ar', 'مشرف EL-A', 'name_en', 'EL-A supervisor', 'reason', 'supervises EL-A',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'faults.view')),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', 'electrical'), jsonb_build_object('kind', 'zone', 'value', :'zra'),
                              jsonb_build_object('kind', 'team', 'value', :'ela'))))->>'id') as role_sv \gset
select public.set_staff_access(jsonb_build_object('staff_id', :'sv1', 'roles', jsonb_build_array(:'role_sv'), 'reason', 'supervisor'));
select pg_temp.must_fail($$select public.save_access_role(jsonb_build_object('code', 'bad_team', 'name_ar', 'x', 'name_en', 'x', 'reason', 'bad team',
  'permissions', '[]'::jsonb, 'scopes', jsonb_build_array(jsonb_build_object('kind', 'team', 'value', '00000000-0000-4000-8000-000000000000'))))$$, 'INVALID_SCOPE',
  'a scope can only name an existing team');
reset role;
select pg_temp.fault(:'db_a', :'et1') as f_a1 \gset
select pg_temp.fault(:'db_a', :'et2') as f_a2 \gset
select pg_temp.fault(:'re2', :'et1') as f_rf \gset
select pg_temp.fault(:'db_b', :'et3') as f_b \gset
select pg_temp.fault(:'db_a', null) as f_none \gset

-- ════ coverage ════
select pg_temp.expect(pg_temp.sees_fault(:'SV1', :'f_a1'), 'the supervisor sees a fault assigned to an EL-A member');
select pg_temp.expect(not pg_temp.sees_fault(:'SV1', :'f_a2'), 'across teams: a fault assigned to an EL-B member is hidden');
select pg_temp.expect(not pg_temp.sees_fault(:'SV1', :'f_rf'), 'across departments: a refrigeration fault of the same person is hidden');
select pg_temp.expect(not pg_temp.sees_fault(:'SV1', :'f_b'), 'across zones: an EL-A member''s fault in zone B is hidden (scope zone A)');
select pg_temp.expect(not pg_temp.sees_fault(:'SV1', :'f_none'), 'an unassigned fault is not a team task');
select pg_temp.expect(not pg_temp.sees_fault(:'ET1', :'f_a1'), 'membership alone gives no access (the member has no permission)');

-- ════ leaving: history kept, coverage follows ════
select pg_temp.expect(pg_temp.try(:'ADMIN', format($$select public.remove_team_member(jsonb_build_object('team_id', '%s', 'staff_id', '%s', 'reason', 'moved'))$$, :'ela', :'et1')) = 'ok', 'the admin removes a member');
select pg_temp.expect(not pg_temp.sees_fault(:'SV1', :'f_a1'), 'a member who left stops counting for the team');
select pg_temp.expect((select left_at is not null and remove_reason = 'moved' from public.team_members where team_id = :'ela' and staff_id = :'et1'), 'leaving fills left_at; the row stays');
select pg_temp.must_fail(format($$delete from public.team_members where team_id = '%s'$$, :'ela'), 'HISTORY_IS_APPEND_ONLY', 'history rows cannot be deleted (even by the database owner)');
select pg_temp.must_fail(format($$update public.team_members set reason = 'rewritten' where team_id = '%s' and staff_id = '%s'$$, :'ela', :'et1'), 'HISTORY_IS_APPEND_ONLY', 'nor rewritten');
select pg_temp.must_fail(format($$update public.team_members set left_at = null where team_id = '%s' and staff_id = '%s'$$, :'ela', :'et1'), 'HISTORY_IS_APPEND_ONLY', 'nor reopened');
select pg_temp.expect(pg_temp.try(:'ADMIN', format($$select public.add_team_member(jsonb_build_object('team_id', '%s', 'staff_id', '%s', 'reason', 'back again'))$$, :'ela', :'et1')) = 'ok', 'the member rejoins');
select pg_temp.expect((select count(*) = 2 from public.team_members where team_id = :'ela' and staff_id = :'et1'), 'rejoining adds a new row; the old one stays');
select pg_temp.expect(pg_temp.sees_fault(:'SV1', :'f_a1'), 'and the team covers the member again');
select pg_temp.expect(exists (select 1 from public.audit_logs where entity = 'team_members' and detail->>'reason' = 'moved'), 'membership changes are in the audit log with the reason');

-- ════ DENY wins ════
select pg_temp.expect(pg_temp.sees_fault(:'BM1', :'f_a1') and pg_temp.sees_fault(:'BM1', :'f_a2'), 'before: the branch manager (built-in) sees both electrical faults');
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select (public.save_access_role(jsonb_build_object('code', 'no_ela', 'name_ar', 'بدون EL-A', 'name_en', 'Not EL-A', 'reason', 'block team A', 'permissions', '[]'::jsonb,
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'team', 'value', :'ela', 'effect', 'deny'))))->>'id') as role_noela \gset
select public.set_staff_access(jsonb_build_object('staff_id', :'bm1', 'roles', jsonb_build_array(:'role_noela'), 'reason', 'no EL-A'));
reset role;
select pg_temp.expect(not pg_temp.sees_fault(:'BM1', :'f_a1') and pg_temp.sees_fault(:'BM1', :'f_a2'), 'a role team DENY removes that team''s faults from a built-in role, and only those');
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select public.save_access_role(jsonb_build_object('id', :'role_noela', 'name_ar', 'بدون فرق', 'name_en', 'No teams', 'reason', 'block all teams', 'permissions', '[]'::jsonb,
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'team', 'value', '*', 'effect', 'deny'))));
reset role;
select pg_temp.expect(not pg_temp.sees_fault(:'BM1', :'f_a1') and not pg_temp.sees_fault(:'BM1', :'f_a2') and pg_temp.sees_fault(:'BM1', :'f_none'),
  'team DENY "*" removes every team member''s faults; unassigned ones stay');
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select public.set_staff_access(jsonb_build_object('staff_id', :'bm1', 'reason', 'back to built-in'));
select public.set_staff_access(jsonb_build_object('staff_id', :'sv1', 'roles', jsonb_build_array(:'role_sv'), 'reason', 'limit: not EL-A',
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'team', 'value', :'ela', 'effect', 'deny'))));
reset role;
select pg_temp.expect(pg_temp.sees_fault(:'BM1', :'f_a1'), 'removing the DENY restores the built-in access');
select pg_temp.expect(not pg_temp.sees_fault(:'SV1', :'f_a1'), 'a user limit team DENY wins over the user''s own role ALLOW');
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select public.set_staff_access(jsonb_build_object('staff_id', :'sv1', 'roles', jsonb_build_array(:'role_sv'), 'reason', 'limit removed'));
reset role;

-- ════ team managers ("team.manage", electrical in zone A) ════
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select (public.save_access_role(jsonb_build_object('code', 'el_teams', 'name_ar', 'فرق الكهرباء', 'name_en', 'Electrical teams', 'reason', 'manages teams',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'team.manage')),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', 'electrical'), jsonb_build_object('kind', 'zone', 'value', :'zra'))))->>'id') as role_tm \gset
select public.set_staff_access(jsonb_build_object('staff_id', :'tm1', 'roles', jsonb_build_array(:'role_tm'), 'reason', 'team manager'));
reset role;
select pg_temp.expect(pg_temp.try(:'TM1', $$select public.save_team('{"name":"EL-C","department":"electrical","reason":"new team"}')$$) = 'ok', 'a team manager creates a team in their department');
select pg_temp.expect(pg_temp.try(:'TM1', $$select public.save_team('{"name":"RF-X","department":"refrigeration","reason":"not mine"}')$$) = 'NOT_AUTHORIZED', 'but not in another department');
select pg_temp.expect(pg_temp.try(:'TM1', format($$select public.save_team(jsonb_build_object('id', '%s', 'name', 'RF-A2', 'department', 'refrigeration', 'reason', 'edit'))$$, :'rfa')) = 'NOT_AUTHORIZED',
  'nor edit a team of another department');
select pg_temp.expect(pg_temp.try(:'TM1', format($$select public.save_team(jsonb_build_object('id', '%s', 'name', 'EL-A', 'department', 'refrigeration', 'reason', 'move'))$$, :'ela')) = 'NOT_AUTHORIZED',
  'nor move one of theirs to a department outside their scope');
select pg_temp.expect(pg_temp.try(:'TM1', format($$select public.add_team_member(jsonb_build_object('team_id', '%s', 'staff_id', '%s', 'reason', 'add zone A'))$$, :'elb', :'sv1')) = 'ok', 'a team manager adds a zone-A person');
select pg_temp.expect(pg_temp.try(:'TM1', format($$select public.add_team_member(jsonb_build_object('team_id', '%s', 'staff_id', '%s', 'reason', 'add zone B'))$$, :'elb', :'et3')) = 'NOT_AUTHORIZED',
  'but not a person of a zone outside their scope');
select pg_temp.expect(pg_temp.try(:'TM1', format($$select public.add_team_member(jsonb_build_object('team_id', '%s', 'staff_id', '%s', 'reason', 'myself'))$$, :'elb', :'tm1')) = 'NOT_AUTHORIZED',
  'nobody adds themselves to a team they do not lead');
select pg_temp.expect(pg_temp.try(:'TM1', format($$select public.set_staff_access(jsonb_build_object('staff_id', '%s', 'roles', '[]'::jsonb, 'reason', 'roles'))$$, :'et1')) = 'NOT_AUTHORIZED',
  'team.manage does not change roles or permissions');
select pg_temp.as_user(:'TM1');
set role authenticated;
select pg_temp.must_fail($$insert into public.teams(name, department) values ('x', 'electrical')$$, '42501', 'no direct writes to teams');
select pg_temp.must_fail(format($$insert into public.team_members(team_id, staff_id, reason) values ('%s', '%s', 'direct')$$, :'elb', :'tm1'), '42501', 'nor to members');
update public.team_settings set leads_manage_members = true;
select pg_temp.expect(not (select leads_manage_members from public.team_settings), 'only the admin switches the lead setting (RLS: nothing updated)');
select pg_temp.expect((select count(*) from public.teams where department = 'refrigeration') = 0, 'a team manager reads only teams of their departments');
reset role;

-- ════ team leads (OFF by default; admin switches on) ════
select pg_temp.expect(pg_temp.try(:'ADMIN', format($$select public.remove_team_member(jsonb_build_object('team_id', '%s', 'staff_id', '%s', 'reason', 'to become lead'))$$, :'elb', :'et2')) = 'ok', 'a member leaves before coming back as lead (history kept)');
select pg_temp.expect(pg_temp.try(:'ADMIN', format($$select public.add_team_member(jsonb_build_object('team_id', '%s', 'staff_id', '%s', 'role', 'lead', 'reason', 'lead of B'))$$, :'elb', :'et2')) = 'ok', 'the admin names a lead');
select pg_temp.expect(pg_temp.try(:'ET2', format($$select public.add_team_member(jsonb_build_object('team_id', '%s', 'staff_id', '%s', 'reason', 'by lead'))$$, :'elb', :'et1')) = 'NOT_AUTHORIZED',
  'with the setting OFF a lead cannot add members');
select pg_temp.as_user(:'ADMIN');
set role authenticated;
update public.team_settings set leads_manage_members = true;
reset role;
select pg_temp.expect(pg_temp.try(:'ET2', format($$select public.add_team_member(jsonb_build_object('team_id', '%s', 'staff_id', '%s', 'reason', 'by lead'))$$, :'elb', :'et1')) = 'ok',
  'with the setting ON the lead adds a member of their own zone');
select pg_temp.expect(pg_temp.try(:'ET2', format($$select public.add_team_member(jsonb_build_object('team_id', '%s', 'staff_id', '%s', 'reason', 'zone b'))$$, :'elb', :'et3')) = 'NOT_AUTHORIZED',
  'but not someone outside their zones');
select pg_temp.expect(pg_temp.try(:'ET2', format($$select public.add_team_member(jsonb_build_object('team_id', '%s', 'staff_id', '%s', 'role', 'lead', 'reason', 'co-lead'))$$, :'elb', :'tm1')) = 'NOT_AUTHORIZED',
  'nor name a lead');
select pg_temp.expect(pg_temp.try(:'ET2', format($$select public.add_team_member(jsonb_build_object('team_id', '%s', 'staff_id', '%s', 'reason', 'other team'))$$, :'ela', :'sv1')) = 'NOT_AUTHORIZED',
  'nor touch another team');
select pg_temp.expect(pg_temp.try(:'ET2', format($$select public.remove_team_member(jsonb_build_object('team_id', '%s', 'staff_id', '%s', 'reason', 'leave'))$$, :'elb', :'et2')) = 'NOT_AUTHORIZED',
  'nor remove themselves (a lead)');
select pg_temp.expect(pg_temp.try(:'ET2', format($$select public.remove_team_member(jsonb_build_object('team_id', '%s', 'staff_id', '%s', 'reason', 'out'))$$, :'elb', :'et1')) = 'ok',
  'the lead removes a plain member of their team');
select pg_temp.expect(pg_temp.try(:'ET2', format($$select public.save_team(jsonb_build_object('id', '%s', 'name', 'EL-B2', 'department', 'electrical', 'reason', 'rename'))$$, :'elb')) = 'NOT_AUTHORIZED',
  'a lead cannot rename or move the team');
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select public.set_staff_access(jsonb_build_object('staff_id', :'et2', 'reason', 'no team managing', 'permissions', jsonb_build_array(jsonb_build_object('code', 'team.manage', 'effect', 'deny'))));
reset role;
select pg_temp.expect(pg_temp.try(:'ET2', format($$select public.add_team_member(jsonb_build_object('team_id', '%s', 'staff_id', '%s', 'reason', 'by lead'))$$, :'elb', :'et1')) = 'NOT_AUTHORIZED',
  'a team.manage DENY on the lead wins over the lead setting');

-- ════ a team lead trying to give themselves privileges (server refuses; nothing changes) ════
select pg_temp.expect(pg_temp.try(:'ET2', format($$select public.set_staff_access(jsonb_build_object('staff_id', '%s', 'reason', 'self',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'team.manage'))))$$, :'et2')) = 'NOT_AUTHORIZED', 'A7: a lead cannot grant themselves team.manage');
select pg_temp.expect(pg_temp.try(:'ET2', $$select public.save_access_role(jsonb_build_object('code', 'x_lead', 'name_ar', 'x', 'name_en', 'x', 'reason', 'self role',
  'permissions', '[]'::jsonb, 'scopes', '[]'::jsonb))$$) = 'NOT_AUTHORIZED', 'A7: nor create roles');
select pg_temp.expect(pg_temp.try(:'ET2', format($$select public.add_team_member(jsonb_build_object('team_id', '%s', 'staff_id', '%s', 'role', 'lead', 'reason', 'take over'))$$, :'ela', :'et2')) = 'NOT_AUTHORIZED',
  'A7: nor make themselves lead of another team');
select pg_temp.as_user(:'ET2');
set role authenticated;
select pg_temp.must_fail(format($$insert into public.staff_permissions(staff_id, permission, effect) values ('%s', 'team.manage', 'allow')$$, :'et2'), '42501', 'A7: nor write permissions directly');
update public.team_settings set leads_manage_members = false;
reset role;
select pg_temp.expect((select leads_manage_members from public.team_settings), 'A7: nor change the lead setting (RLS: nothing updated)');

-- ════ performance: technicians on admin-defined roles ════
select pg_temp.as_user(:'ADMIN');
update public.departments set zone_techs = true where code = 'electrical';
reset role;
insert into public.zone_technicians(zone_id, staff_id, discipline) values (:'zra', :'et1', 'electrical');
select pg_temp.as_user(:'ADMIN');
select pg_temp.expect(exists (select 1 from jsonb_array_elements(public.tech_performance(current_date - 30, current_date, 'electrical')->'techs') t
                               where t->>'staff_id' = :'et1' and t->>'discipline' = 'electrical'), 'an electrical zone technician on an admin-defined role appears in the performance figures');
select pg_temp.expect(not exists (select 1 from jsonb_array_elements(public.tech_performance(current_date - 30, current_date, 'refrigeration')->'techs') t where t->>'staff_id' = :'et1'),
  'only in the departments they work in');
select pg_temp.must_fail($$select public.tech_performance(current_date - 30, current_date, 'fire')$$, 'INVALID_CATEGORY', 'fire safety is not an equipment department');
-- A6: performance is counted from the records, not from team membership — leaving a team changes nothing in the past
reset role;
insert into public.asset_maintenance(client_id, asset_id, store_code, kind, performed_by, performer_name, performed_at)
values (gen_random_uuid(), :'db_a', 'RA1', 'periodic', :'et1', 'P Electrician 1', now() - interval '1 day');
select pg_temp.as_user(:'ADMIN');
select (select (t->>'service')::int from jsonb_array_elements(public.tech_performance(current_date - 30, current_date, 'electrical')->'techs') t where t->>'staff_id' = :'et1') as svc_before \gset
reset role;
select pg_temp.expect(pg_temp.try(:'ADMIN', format($$select public.remove_team_member(jsonb_build_object('team_id', '%s', 'staff_id', '%s', 'reason', 'left company team'))$$, :'ela', :'et1')) = 'ok', 'A6: setup — the member leaves EL-A');
select pg_temp.as_user(:'ADMIN');
select pg_temp.expect(:svc_before >= 1 and (select (t->>'service')::int from jsonb_array_elements(public.tech_performance(current_date - 30, current_date, 'electrical')->'techs') t where t->>'staff_id' = :'et1') = :svc_before,
  'A6: the removed member''s past work is still counted the same');

select pg_temp.expect(exists (select 1 from public.my_team() where staff_id = :'et1'), 'my_team lists zone technicians on admin-defined roles');
reset role;
select pg_temp.as_user(:'ET1');
set role authenticated;
select pg_temp.must_fail($$select public._team_hit('*', 'electrical', null)$$, '42501', 'internal team helpers are not callable from the API');
reset role;
rollback;
