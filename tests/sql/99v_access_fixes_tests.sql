-- Migration 41: access, sign-in and settings corrections. Rolled back.
\set ON_ERROR_STOP 1
reset role; reset request.jwt.claim.sub; reset request.jwt.claim.role;
create or replace function pg_temp.expect(ok boolean, msg text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'TEST FAILED: %', msg; end if; raise notice 'ok - %', msg; end $$;
-- (a check of the tables goes in a statement of its own: within one statement the change is not visible yet)
-- runs a statement as a signed-in user; the answer is the error, or 'ok'
create or replace function pg_temp.run(uid text, stmt text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claim.role', 'authenticated', false);
  execute 'set local role authenticated';
  begin execute stmt; exception when others then execute 'reset role'; return sqlerrm; end;
  execute 'reset role'; return 'ok';
end $$;
create or replace function pg_temp.val(uid text, expr text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claim.role', 'authenticated', false);
  execute 'set local role authenticated';
  begin execute 'select (' || expr || ')::text' into v; exception when others then v := sqlerrm; end;
  execute 'reset role'; return v;
end $$;
create or replace function pg_temp.log(e text) returns public.audit_logs language sql as $$ select * from public.audit_logs where entity = e order by id desc limit 1 $$;
\set ADMIN '00000000-0000-0000-0000-00000000000a'
\set TECH2 '00000000-0000-0000-0000-000000000002'
\set BM1 '00000000-0000-0000-0000-0000000000b1'
\set RF1 '00000000-0000-0000-0000-0000000000c1'
\set AC1 '00000000-0000-0000-0000-0000000000d1'
\set MM1 '00000000-0000-0000-0000-0000000000e1'
\set CU1 '00000000-0000-0000-0000-0000000000f7'
begin;
select id as rf1 from public.staff where auth_user_id = :'RF1' \gset
select id as admin_id from public.staff where auth_user_id = :'ADMIN' \gset
select id as zra from public.zones where code = 'ZR-A' \gset
insert into auth.users(id, email) values (:'CU1', 'cu1@fs.local');
insert into public.staff(full_name, username, role, auth_user_id) values ('Custom 1', 'cu1', 'custom', :'CU1') returning id as cu1 \gset
insert into public.assets(store_code, category, type_code, number) select 'RA1', 'refrigeration', 'RE', min(g) from generate_series(1, 15) g where not exists (select 1 from public.assets where store_code = 'RA1' and type_code = 'RE' and number = g) returning id as u \gset
insert into public.asset_faults(fault_code, client_id, asset_id, store_code, zone_id, asset_label, type_code, description, reporter_name)
values ('RF-T41-1', gen_random_uuid(), :'u', 'RA1', :'zra', 'RE-9', 'RE', 't41', 'x') returning id as f \gset
insert into public.asset_maintenance(client_id, asset_id, store_code, kind, fault_id, notes, performer_name) values (gen_random_uuid(), :'u', 'RA1', 'corrective', :'f', 'r', 'x') returning id as m \gset
insert into public.asset_maintenance(client_id, asset_id, store_code, kind, notes, performer_name) values (gen_random_uuid(), :'u', 'RA1', 'periodic', 'p', 'x');
insert into public.asset_audits(client_id, asset_id, store_code, zone_id, asset_label, week_start, condition, temp_reading, digital_reading, cleaning_notes, performer_name)
values (gen_random_uuid(), :'u', 'RA1', :'zra', 'RE-9', public.week_start_of(public.cairo_today()), 'ok', '4', '4', 'c', 'x') returning id as au \gset
insert into public.asset_photos(asset_id, record_kind, record_id, slot, path) values (:'u', 'fault', :'f', 'photo', 't41/f.jpg'), (:'u', 'audit', :'au', 'temp', 't41/a.jpg'), (:'u', 'maintenance', :'m', 'photo', 't41/m.jpg');

-- ── audit log: the record itself, its branch and its unit ──
select pg_temp.expect((select entity_id = 'RF-T41-1' and store_code = 'RA1' and unit_label = 'RE-9' from pg_temp.log('asset_faults')), 'a fault is logged under its own code, with branch and unit');
select pg_temp.expect((select entity_id = :'u' and store_code = 'RA1' and unit_label = (select label from public.assets where id = :'u') from pg_temp.log('assets')), 'a unit is logged under its id');
insert into public.asset_plan_overrides(asset_id, interval_value, interval_unit, reason) values (:'u', 5, 'day', 'test');
update public.asset_plan_overrides set active = false where asset_id = :'u';
select pg_temp.expect((select action = 'update' and entity_id = :'u' and store_code = 'RA1' and unit_label = (select label from public.assets where id = :'u') from pg_temp.log('asset_plan_overrides')), 'stopping a special interval names the unit');
update public.stores set notes = 't41' where store_code = 'RA1';
select pg_temp.expect((select entity_id = 'RA1' and store_code = 'RA1' from pg_temp.log('stores')), 'a branch is still logged under its code');

-- ── reading follows the permission of the screen ──
select pg_temp.expect(bool_and(pg_temp.val(uid, 'select count(*) from public.asset_audits') = pg_temp.val(uid, 'select count(*) from public.assets a cross join lateral (select 1 from public.asset_audits x where x.asset_id = a.id) q')
   and pg_temp.val(uid, 'select count(*) from public.asset_maintenance') = pg_temp.val(uid, 'select count(*) from public.assets a cross join lateral (select 1 from public.asset_maintenance x where x.asset_id = a.id) q')
   and pg_temp.val(uid, format('select count(*) from public.asset_audits where asset_id = %L', :'u')) = n and pg_temp.val(uid, format('select count(*) from public.asset_maintenance where asset_id = %L', :'u')) = n2),
   'built-in roles read exactly the checks and maintenance of the units they see')
  from (values (:'ADMIN', '1', '2'), (:'BM1', '1', '2'), (:'RF1', '1', '2'), (:'AC1', '0', '0'), (:'TECH2', '0', '0')) t(uid, n, n2);
insert into public.staff_permissions(staff_id, permission, effect) values (:'cu1', 'equipment.view', 'allow'), (:'cu1', 'faults.view', 'allow');
insert into public.staff_scopes(staff_id, permission, kind, value, effect) select :'cu1', p, k, v, 'allow' from unnest(array['equipment.view', 'faults.view', 'equipment.history', 'audits.view', 'photos.view', 'reports.export']) p, (values ('dept', '*'), ('zone', '*')) s(k, v) where p in ('equipment.view', 'faults.view');
select pg_temp.expect(pg_temp.val(:'CU1', format('select count(*) from public.assets where id = %L', :'u')) = '1' and pg_temp.val(:'CU1', 'select count(*) from public.asset_audits') = '0', 'equipment.view alone does not open the unit checks');
select pg_temp.expect(pg_temp.val(:'CU1', format('select string_agg(notes, %L) from public.asset_maintenance where asset_id = %L', ',', :'u')) = 'r', 'the repairs of a visible fault stay visible, the rest of the maintenance does not');
select pg_temp.expect(pg_temp.val(:'CU1', format('select public.asset_audits_of(%L)', :'u')) = '[]', 'and the helper function answers the same');
select pg_temp.expect(pg_temp.val(:'CU1', format('select public.asset_history_full(%L)', :'u')) = 'NOT_AUTHORIZED', 'no history without equipment.history');
insert into public.staff_permissions(staff_id, permission, effect) values (:'cu1', 'equipment.history', 'allow');
insert into public.staff_scopes(staff_id, permission, kind, value, effect) values (:'cu1', 'equipment.history', 'dept', '*', 'allow'), (:'cu1', 'equipment.history', 'zone', '*', 'allow');
select pg_temp.expect(pg_temp.val(:'CU1', format('select public.asset_history_full(%L)', :'u')) not like '%t41/%' and pg_temp.val(:'CU1', format('select public.asset_history_full(%L)->''stats''->>''faults''', :'u')) = '1', 'the old history gives no photo paths without photos.view');
delete from public.staff_permissions where staff_id = :'cu1' and permission = 'faults.view'; delete from public.staff_scopes where staff_id = :'cu1' and permission = 'faults.view';
select pg_temp.expect(pg_temp.val(:'CU1', format('select (public.asset_history_full(%L)->''faults'')::text || (public.asset_history_full(%L)->''stats''->>''faults'')', :'u', :'u')) = '[]0', 'and no faults without faults.view');
select pg_temp.expect(pg_temp.val(:'RF1', format('select public.asset_history_full(%L)', :'u')) like '%t41/f.jpg%' and pg_temp.val(:'RF1', format('select public.asset_history_full(%L)', :'u')) like '%t41/a.jpg%', 'a technician on an older app still gets everything');
-- audit history = the audit
select id as tpl from public.audit_templates limit 1 \gset
insert into public.checklist_audits(client_id, audit_code, template_id, template_name_ar, template_name_en, items, asset_id, store_code, zone_id, asset_label, category, type_code, kind, status, submitted_at, result, performed_by, performer_name)
select gen_random_uuid(), 'AU-T41-1', :'tpl', 'x', 'x', '[]', :'u', 'RA1', :'zra', 'RE-9', 'refrigeration', 'RE', 'spot', 'submitted', now(), 'ok', :'rf1', 'x' returning id as ca \gset
insert into public.checklist_audit_events(audit_id, action, actor_name, actor_role) values (:'ca', 'submitted', 'x', 'refrigeration_tech');
delete from public.staff_permissions where staff_id = :'cu1'; delete from public.staff_scopes where staff_id = :'cu1';
insert into public.staff_permissions(staff_id, permission, effect) values (:'cu1', 'audits.view', 'allow');
insert into public.staff_scopes(staff_id, permission, kind, value, effect) values (:'cu1', 'audits.view', 'dept', '*', 'allow'), (:'cu1', 'audits.view', 'zone', '*', 'allow');
select pg_temp.expect(pg_temp.val(:'CU1', format('select count(*) from public.checklist_audits where id = %L', :'ca')) = '1' and pg_temp.val(:'CU1', format('select count(*) from public.checklist_audit_events where audit_id = %L', :'ca')) = '1', 'who may read an audit reads its history');
-- a deactivated account
select pg_temp.expect(pg_temp.val(:'RF1', 'select count(*) > 0 from public.departments') = 'true' and pg_temp.val(:'RF1', 'select count(*) > 0 from public.asset_types') = 'true' and pg_temp.val(:'TECH2', 'select count(*) from public.label_settings') = '1', 'active users read the reference tables');
update public.staff set active = false where id = :'cu1';
select pg_temp.expect(bool_and(pg_temp.val(:'CU1', 'select count(*) from public.' || t) = '0'), 'a deactivated account reads none of them') from unnest(array['departments', 'asset_types', 'label_settings', 'team_settings']) t;
update public.staff set active = true where id = :'cu1';
select pg_temp.expect(not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'authenticated') and privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER')), 'no TRUNCATE / REFERENCES / TRIGGER for app users');
create table public.t41_new(id int);
select pg_temp.expect(not has_table_privilege('authenticated', 'public.t41_new', 'truncate') and not has_table_privilege('anon', 'public.t41_new', 'truncate'), 'nor on tables added later');

-- ── two admins edit the same access ──
delete from public.staff_permissions where staff_id = :'cu1'; delete from public.staff_scopes where staff_id = :'cu1';
insert into public.access_roles(code, name_ar, name_en) values ('t41_role', 'دور ٤١', 'Role 41') returning id as r \gset
insert into public.role_permissions(role_id, permission, effect) values (:'r', 'equipment.view', 'allow');
insert into public.role_scopes(role_id, kind, value, effect) values (:'r', 'dept', '*', 'allow'), (:'r', 'zone', :'zra', 'allow');
select jsonb_build_object('updated_at', updated_at, 'permissions', '[{"code":"equipment.view","effect":"allow"}]'::jsonb,
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'zone', 'value', :'zra', 'effect', 'allow'), jsonb_build_object('kind', 'dept', 'value', '*', 'effect', 'allow'))) as base from public.access_roles where id = :'r' \gset
select jsonb_build_object('id', :'r', 'code', 't41_role', 'name_ar', 'دور ٤١', 'name_en', 'Role 41', 'reason', 'first admin', 'scopes', :'base'::jsonb->'scopes', 'base', :'base'::jsonb,
  'permissions', '[{"code":"equipment.view","effect":"allow"},{"code":"equipment.history","effect":"allow"}]'::jsonb) as first \gset
create or replace function pg_temp.perms(r uuid) returns text language sql as $$ select string_agg(permission, ',' order by permission) from public.role_permissions where role_id = r $$;
create or replace function pg_temp.save_role(uid text, p jsonb) returns text language sql as $$ select pg_temp.run(uid, format('select public.save_access_role(%L::jsonb)', p)) $$;
create or replace function pg_temp.save_access(uid text, p jsonb) returns text language sql as $$ select pg_temp.run(uid, format('select public.set_staff_access(%L::jsonb)', p)) $$;
select pg_temp.expect(pg_temp.save_role(:'ADMIN', :'first') = 'ok' and pg_temp.perms(:'r') = 'equipment.history,equipment.view', 'a save on the current copy works, in any order of the lists');
select pg_temp.expect(pg_temp.save_role(:'ADMIN', :'first') = 'ok', 'the same save again (answer lost) is accepted');
select pg_temp.expect(pg_temp.save_role(:'ADMIN', :'first'::jsonb || '{"permissions":[{"code":"equipment.view"},{"code":"faults.view"}]}') = 'ACCESS_CHANGED' and pg_temp.perms(:'r') = 'equipment.history,equipment.view', 'a save based on the older copy is refused and changes nothing');
select pg_temp.expect(pg_temp.save_role(:'ADMIN', :'first'::jsonb - 'base' || '{"permissions":[{"code":"equipment.view"}]}') = 'ok' and pg_temp.perms(:'r') = 'equipment.view', 'an older app, which sends no copy, saves as before');
select jsonb_build_object('staff_id', :'cu1', 'reason', 'give role', 'roles', jsonb_build_array(:'r'), 'permissions', '[]'::jsonb, 'scopes', '[]'::jsonb, 'base', '{"roles":[],"permissions":[],"scopes":[]}'::jsonb) as give \gset
select pg_temp.expect(pg_temp.save_access(:'ADMIN', :'give') = 'ok', 'a user''s access saves on the current copy');
select pg_temp.expect((select count(*) from public.staff_roles where staff_id = :'cu1') = 1, 'a user''s access saves on the current copy');
select pg_temp.expect(pg_temp.save_access(:'ADMIN', :'give'::jsonb || '{"roles":[],"scopes":[{"kind":"dept","value":"ac"}]}') = 'ACCESS_CHANGED', 'and is refused on an outdated one');
select pg_temp.expect((select count(*) from public.staff_roles where staff_id = :'cu1') = 1, 'and is refused on an outdated one');
select pg_temp.expect(pg_temp.save_access(:'ADMIN', :'give'::jsonb - 'base' || '{"roles":[]}') = 'ok', 'an older app saves a user''s access as before');
select pg_temp.expect(pg_temp.save_role(:'MM1', :'first') = 'NOT_AUTHORIZED', 'still only the admin');
select pg_temp.expect(pg_temp.val(:'ADMIN', format('select count(*) from public.access_history(null, %L) where entity = %L', :'r', 'access_roles')) <> '0', 'the history of one role includes the role itself');
insert into public.staff_roles(staff_id, role_id) values (:'cu1', :'r');
select pg_temp.expect(pg_temp.val(:'ADMIN', format('select public.access_check(%L, %L)->>%L', :'cu1', 'equipment.view', 'role_en')) = 'Role 41', 'the permission check answers with both names of the role');

-- ── settings ──
create or replace function pg_temp.set(uid text, c jsonb) returns text language sql as $$ select pg_temp.run(uid, format('select public.save_settings(%L::jsonb)', c)) $$;
create or replace function pg_temp.now_is(k text) returns text language sql as $$ select value::text from public.app_settings where key = k $$;
update public.app_settings set value = '7' where key = 'overdue_days'; update public.app_settings set value = '480' where key = 'session_idle_minutes';
select pg_temp.expect(pg_temp.set(:'ADMIN', '[{"key":"overdue_days","from":7,"to":9}]') = 'ok' and pg_temp.now_is('overdue_days') = '9', 'one setting saved');
select pg_temp.expect((select updated_by = :'admin_id' from public.app_settings where key = 'overdue_days') and (select detail - 'reason' = '{"value":{"from":7,"to":9}}' from pg_temp.log('app_settings')), 'who changed it is recorded');
select pg_temp.expect(pg_temp.set(:'ADMIN', '[{"key":"overdue_days","from":7,"to":9}]') = 'ok', 'the same save again is harmless');
select pg_temp.expect(pg_temp.set(:'ADMIN', '[{"key":"session_idle_minutes","from":480,"to":60},{"key":"overdue_days","from":7,"to":8}]') like 'SETTING_CHANGED%' and pg_temp.now_is('overdue_days') = '9' and pg_temp.now_is('session_idle_minutes') = '480', 'a value somebody else changed is not overwritten, and nothing is half saved');
select pg_temp.expect(pg_temp.set(:'MM1', '[{"key":"overdue_days","from":9,"to":8}]') = 'NOT_AUTHORIZED', 'only the admin saves settings');
select pg_temp.expect(bool_and(pg_temp.run(:'ADMIN', format('update public.app_settings set value = %L where key = %L', v, k)) like 'INVALID_SETTING%'), 'decimals are refused where whole numbers are needed')
  from (values ('1.5', 'overdue_days'), ('7.0', 'overdue_days'), ('10.5', 'session_idle_minutes'), ('0', 'overdue_days')) t(v, k);
select pg_temp.expect(public.setting_defaults()->>'login_message_ar' like '%موبايلك%' and not public.setting_defaults() ? 'week_deadline_dow', 'the default sign-in text mentions the mobile number; the unused key is gone from the defaults');

-- ── label default, zone, inspection, export, unassign, week ──
select id as lt, jsonb_build_object('id', id, 'name', name, 'spec', spec, 'is_default', false, 'reason', 'switch off') as off from public.label_templates where is_default and active \gset
select pg_temp.expect(pg_temp.run(:'ADMIN', format('select public.save_label_template(%L::jsonb)', :'off')) = 'DEFAULT_TEMPLATE_REQUIRED', 'the last default label template cannot be switched off');
select pg_temp.expect((select is_default from public.label_templates where id = :'lt'), 'the last default label template cannot be switched off');
insert into public.zones(code, name_ar, name_en) values ('T41Z', 'منطقة ٤١', 'Zone 41') returning id as z \gset
insert into public.role_scopes(role_id, kind, value, effect) values (:'r', 'zone', :'z', 'allow');
select pg_temp.expect(pg_temp.run(:'ADMIN', format('select public.admin_delete_zone(%L)', :'z')) = 'ZONE_IN_USE: دور ٤١', 'a zone used in access rules is not deleted; the message names the role');
select pg_temp.expect(exists (select 1 from public.zones where id = :'z'), 'a zone used in access rules is not deleted; the message names the role');
delete from public.role_scopes where value = :'z';
select pg_temp.expect(pg_temp.run(:'ADMIN', format('select public.admin_delete_zone(%L)', :'z')) = 'ok', 'an unused zone is');
select pg_temp.expect(not exists (select 1 from public.zones where id = :'z'), 'an unused zone is');
select pg_temp.expect(pg_temp.run(:'ADMIN', format('select public.admin_delete_inspection(%L::uuid, %L)', gen_random_uuid(), ' ')) = 'REASON_REQUIRED' and pg_temp.run(:'RF1', format('select public.admin_delete_inspection(%L::uuid, %L)', gen_random_uuid(), 'reason')) = 'NOT_AUTHORIZED', 'deleting an inspection asks for a reason');
select pg_temp.expect(pg_temp.run(:'CU1', $$select public.log_event('export_csv', '{"table":"asset_faults"}')$$) = 'NOT_AUTHORIZED', 'no export log without reports.export');
insert into public.staff_permissions(staff_id, permission, effect) values (:'cu1', 'reports.export', 'allow');
insert into public.staff_scopes(staff_id, permission, kind, value, effect) values (:'cu1', 'reports.export', 'dept', '*', 'allow'), (:'cu1', 'reports.export', 'zone', '*', 'allow');
select pg_temp.expect(pg_temp.run(:'CU1', $$select public.log_event('export_csv', '{"table":"asset_faults"}')$$) = 'ok' and pg_temp.run(:'CU1', $$select public.log_event('export_backup', '{}')$$) = 'NOT_AUTHORIZED', 'the export of someone allowed to export is logged under their name');
select pg_temp.expect((select actor_staff = :'cu1' from pg_temp.log('export')), 'the export of someone allowed to export is logged under their name');
update public.asset_faults set assigned_to = :'rf1' where id = :'f';
select pg_temp.expect(not exists (select 1 from public.notifications where fault_id = :'f' and title like 'العطل اتشال%'), 'a first assignment takes nothing away');
update public.asset_faults set assigned_to = :'cu1' where id = :'f';
select pg_temp.expect((select count(*) = 1 from public.notifications where fault_id = :'f' and recipient_id = :'rf1' and title like 'العطل اتشال%'), 'the previous technician is told once that the fault is no longer theirs');
select public.week_start_of(public.cairo_today()) as wk \gset
delete from public.weekly_snapshots where week_start in (:'wk'::date - 42, :'wk'::date - 49);
insert into public.weekly_snapshots(week_start, staff_id, discipline, staff_name, done, by_me, total, zones, late) values (:'wk'::date - 49, :'rf1', 'refrigeration', 'x', 1, 1, 1, '{}', false);
reset request.jwt.claim.sub; reset request.jwt.claim.role;
select public.capture_weekly_snapshots() as n \gset
select pg_temp.expect((select count(*) > 0 and bool_and(late) from public.weekly_snapshots where week_start = :'wk'::date - 42) and (select count(*) = 1 from public.weekly_snapshots where week_start = :'wk'::date - 49)
  and not exists (select 1 from public.weekly_snapshots where week_start < :'wk'::date - 49 and week_start > :'wk'::date - 70 and captured_at >= now()), 'an older missing week is archived (marked late), a week already archived is untouched');

-- ── a user and their zones ──
create or replace function pg_temp.staff(uid text, p jsonb) returns text language sql as $$ select pg_temp.val(uid, format('select public.admin_save_staff(%L::jsonb)', p)) $$;
insert into public.zones(code, name_ar, name_en, max_refrigeration_techs) values ('T41F', 'ممتلئة', 'Full', 1) returning id as zf \gset
insert into public.zones(code, name_ar, name_en) values ('T41G', 'فاضية', 'Free') returning id as zg \gset
insert into public.zone_technicians(zone_id, staff_id, discipline) values (:'zf', :'rf1', 'refrigeration');
create or replace function pg_temp.zones_of(p uuid) returns text language sql as $$ select string_agg(z.code || ':' || zt.discipline, ',' order by z.code, zt.discipline) from public.zone_technicians zt join public.zones z on z.id = zt.zone_id where zt.staff_id = p $$;
select pg_temp.expect(pg_temp.staff(:'ADMIN', jsonb_build_object('full_name', 'T41 New', 'role', 'refrigeration_tech', 'zone_id', :'zg', 'zones', jsonb_build_array(:'zg', :'zf'))) = 'ZONE_TECH_LIMIT', 'a full zone leaves no half-saved user');
select pg_temp.expect(not exists (select 1 from public.staff where full_name = 'T41 New'), 'a full zone leaves no half-saved user');
select pg_temp.staff(:'ADMIN', jsonb_build_object('full_name', ' T41 New ', 'role', 'refrigeration_tech', 'zone_id', :'zg', 'zones', jsonb_build_array(:'zg'), 'branch_code', 'RA1')) as n1 \gset
select pg_temp.expect((select full_name = 'T41 New' and role = 'refrigeration_tech' and zone_id = :'zg' and branch_code is null from public.staff where id = :'n1') and pg_temp.zones_of(:'n1') = 'T41G:refrigeration', 'user and zone saved together');
select updated_at as ua from public.staff where id = :'n1' \gset
select pg_temp.expect(pg_temp.staff(:'ADMIN', jsonb_build_object('id', :'n1', 'full_name', 'T41 X', 'role', 'refrigeration_tech', 'zone_id', :'zf', 'zones', jsonb_build_array(:'zf'))) = 'ZONE_TECH_LIMIT', 'a refused zone keeps the old data and the old zone');
select pg_temp.expect((select full_name = 'T41 New' from public.staff where id = :'n1') and pg_temp.zones_of(:'n1') = 'T41G:refrigeration', 'a refused zone keeps the old data and the old zone');
select pg_temp.expect(pg_temp.staff(:'ADMIN', jsonb_build_object('id', :'n1', 'full_name', 'T41 New', 'role', 'ac_tech', 'zone_id', :'zg', 'zones', jsonb_build_array(:'zg'), 'updated_at', '2020-01-01T00:00:00Z')) = 'ACCESS_CHANGED', 'a form opened before somebody else''s change is refused');
select pg_temp.expect(pg_temp.staff(:'ADMIN', jsonb_build_object('id', :'n1', 'full_name', 'T41 New', 'role', 'ac_tech', 'zone_id', :'zg', 'zones', jsonb_build_array(:'zg'), 'updated_at', :'ua')) = :'n1' and pg_temp.zones_of(:'n1') = 'T41G:ac', 'a changed role takes its own section''s zones');
update public.staff set active = false where id = :'n1';
select pg_temp.expect(pg_temp.staff(:'ADMIN', jsonb_build_object('id', :'n1', 'full_name', 'T41 Off', 'role', 'ac_tech', 'zone_id', :'zg', 'zones', jsonb_build_array(:'zg'))) = :'n1', 'a deactivated technician who has zones can still be corrected');
select pg_temp.expect((select full_name = 'T41 Off' and not active from public.staff where id = :'n1') and pg_temp.zones_of(:'n1') = 'T41G:ac', 'a deactivated technician who has zones can still be corrected');
update public.staff set active = true, full_name = 'T41 New' where id = :'n1';
select pg_temp.expect(pg_temp.staff(:'ADMIN', jsonb_build_object('id', :'n1', 'full_name', 'T41 New', 'role', 'custom')) = :'n1' and pg_temp.zones_of(:'n1') is null, 'and leaves them with another role');
select pg_temp.expect(pg_temp.staff(:'ADMIN', jsonb_build_object('id', :'admin_id', 'full_name', 'A', 'role', 'technician')) = 'LAST_ADMIN', 'the last administrator stays one');
select pg_temp.expect(pg_temp.staff(:'ADMIN', jsonb_build_object('full_name', 'x', 'role', 'boss')) = 'INVALID_INPUT' and pg_temp.staff(:'RF1', jsonb_build_object('full_name', 'x', 'role', 'admin')) = 'NOT_AUTHORIZED', 'unknown role and non-admins refused');

-- fire-safety zones: saved in the same step, switched off rather than deleted
create or replace function pg_temp.fire_of(p uuid) returns text language sql as $$ select string_agg(z.code || case when f.active then '+' else '-' end, ',' order by z.code) from public.fire_staff_zones f join public.zones z on z.id = f.zone_id where f.staff_id = p $$;
select pg_temp.staff(:'ADMIN', jsonb_build_object('full_name', 'T41 Fire', 'role', 'technician', 'zone_id', :'zf', 'zones', '[]'::jsonb, 'fire_zones', jsonb_build_array(:'zf', :'zg'))) as f1 \gset
select pg_temp.expect(pg_temp.fire_of(:'f1') = 'T41F+,T41G+', 'a fire technician is saved with several zones');
select pg_temp.expect(pg_temp.staff(:'ADMIN', jsonb_build_object('id', :'f1', 'full_name', 'T41 Fire', 'role', 'technician', 'zone_id', :'zg', 'fire_zones', jsonb_build_array(:'zg'))) = :'f1' and pg_temp.fire_of(:'f1') = 'T41F-,T41G+', 'a zone taken away is switched off, not deleted');
select pg_temp.expect(pg_temp.staff(:'ADMIN', jsonb_build_object('id', :'f1', 'full_name', 'T41 Fire', 'role', 'technician', 'zone_id', :'zg')) = :'f1' and pg_temp.fire_of(:'f1') = 'T41F-,T41G+', 'an app that sends no fire zones changes none');
select pg_temp.expect(pg_temp.staff(:'ADMIN', jsonb_build_object('id', :'f1', 'full_name', 'T41 Bad', 'role', 'technician', 'zone_id', :'zg', 'fire_zones', jsonb_build_array('x'))) = 'INVALID_INPUT' and (select full_name = 'T41 Fire' from public.staff where id = :'f1'), 'a wrong zone saves nothing at all');

-- ── sign-in ──
insert into public.staff_pins(staff_id, pin_hash) values (:'cu1', public._hash_pin('2580')) on conflict (staff_id) do update set failed = 0, locked_until = null;
create or replace function pg_temp.pin(pin text, who text) returns text language sql as $$ select coalesce(public.pin_check(who, pin)->>'error', 'ok') $$;
create or replace function pg_temp.lock_of(p uuid) returns interval language sql as $$ select locked_until - now() from public.staff_pins where staff_id = p $$;
create or replace function pg_temp.fail_n(who text, p uuid, n int) returns void language plpgsql as $$
begin for i in 1..n loop perform public.pin_check(who, '0000'); update public.staff_pins set locked_until = null where staff_id = p and i < n; update public.pin_attempts set locked_until = null where i < n; end loop; end $$;
select pg_temp.fail_n('cu1', :'cu1', 5);
select pg_temp.expect(pg_temp.lock_of(:'cu1') = interval '15 minutes' and pg_temp.pin('2580', 'cu1') = 'LOCKED', '5 wrong PINs: 15 minutes, even for the right PIN');
update public.staff_pins set locked_until = null where staff_id = :'cu1'; select pg_temp.fail_n('cu1', :'cu1', 5);
select pg_temp.expect(pg_temp.lock_of(:'cu1') = interval '1 hour', '10: one hour');
update public.staff_pins set locked_until = null where staff_id = :'cu1'; select pg_temp.fail_n('cu1', :'cu1', 5);
select pg_temp.expect(pg_temp.lock_of(:'cu1') = interval '24 hours', '15: a day, not for good');
update public.staff_pins set locked_until = null where staff_id = :'cu1'; select pg_temp.fail_n('cu1', :'cu1', 1);
select pg_temp.expect(pg_temp.lock_of(:'cu1') = interval '24 hours', 'after that, one guess a day');
update public.staff_pins set locked_until = now() - interval '1 second' where staff_id = :'cu1';
select pg_temp.expect(pg_temp.pin('2580', 'cu1') = 'ok', 'when the time is over the right PIN works and clears the count');
select pg_temp.expect((select failed = 0 from public.staff_pins where staff_id = :'cu1'), 'when the time is over the right PIN works and clears the count');
select pg_temp.fail_n('t41.ghost', null, 15);
select pg_temp.expect((select locked_until - now() = interval '24 hours' from public.pin_attempts where key = md5('pin:t41.ghost')), 'a name that does not exist is locked the same way');
select pg_temp.expect(not exists (select 1 from public.staff_pins where locked_until = 'infinity') and not has_function_privilege('authenticated', 'public.pin_check(text,text)', 'execute') and not has_function_privilege('anon', 'public.pin_check(text,text)', 'execute'), 'no PIN is locked for good; only the sign-in service checks PINs');
set local role anon;
select pg_temp.expect(count(*) = 200 and bool_and(e like '%@fs.local' and e !~ 'nobody|invalid') and bool_and(e = public.login_email(n)), 'unknown numbers get an address like a real one, the same every time')
  from (select '0109' || lpad(g::text, 7, '0') n, public.login_email('0109' || lpad(g::text, 7, '0')) e from generate_series(1, 200) g) x;
reset role;
select pg_temp.expect(not exists (select 1 from generate_series(1, 200) g join auth.users u on lower(u.email) = lower(public.login_email('0109' || lpad(g::text, 7, '0')))), 'and it is never somebody''s login');
select pg_temp.expect(not has_table_privilege('anon', 'public.app_secrets', 'select') and not has_table_privilege('authenticated', 'public.app_secrets', 'select') and pg_temp.run(:'ADMIN', 'select * from public.staff_temp_passwords') like 'permission denied%', 'the secret and the password marks are readable by nobody');
update auth.users set encrypted_password = 'hash-1' where id = :'CU1';
select pg_temp.expect(pg_temp.run(:'CU1', format('select public.mark_temporary_password(%L)', :'cu1')) like 'permission denied%', 'app users cannot set or move the mark');
select public.mark_temporary_password(:'cu1');
select pg_temp.expect(pg_temp.val(:'CU1', 'select public.my_password_is_temporary()') = 'true' and pg_temp.val(:'RF1', 'select public.my_password_is_temporary()') = 'false', 'a password given by the admin is temporary');
update auth.users set encrypted_password = 'hash-2' where id = :'CU1';
select pg_temp.expect(pg_temp.val(:'CU1', 'select public.my_password_is_temporary()') = 'false', 'until it is changed');
rollback;
