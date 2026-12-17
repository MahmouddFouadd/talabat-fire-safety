-- Migration 31: equipment catalog managed by the admin. Full cycle for a new department (electrical):
-- category → sub-category → type → unit with its own data → fault → repair → periodic service → weekly plan on Saturday
-- → due list, plus permissions and data-integrity guards. Runs after 99f (RF1, BM1 at RA1, admin). Rolled back.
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
begin;
update public.app_settings set value = '"direct"' where key = 'fault_close_policy';

select pg_temp.expect((select count(*) = 6 and bool_and(builtin) from public.asset_types where code in ('RE', 'FR', 'WC', 'WF', 'FRESH', 'AC')),
  'the six existing types are in the catalog');
select pg_temp.expect((select source = 'none' from public.departments where code = 'electrical'), 'electrical starts without data');

-- permissions: only the admin edits the catalog
select pg_temp.as_user(:'RF1');
set role authenticated;
select pg_temp.expect((select count(*) >= 6 from public.asset_types), 'everyone signed in reads the catalog');
select pg_temp.must_fail($$insert into public.asset_types(code, department, kind, name_ar, name_en) values ('XX', 'electrical', 'type', 'x', 'x')$$, '42501',
  'a technician cannot add equipment types');
reset role;

-- the admin builds the electrical tree: system → sub-category → type
select pg_temp.as_user(:'ADMIN');
set role authenticated;
insert into public.asset_types(code, department, kind, name_ar, name_en, sort) values ('PWR', 'electrical', 'group', 'منظومة القوى', 'Power system', 10);
insert into public.asset_types(code, department, parent_code, kind, name_ar, name_en) values ('LV', 'electrical', 'PWR', 'group', 'الجهد المنخفض', 'Low voltage');
insert into public.asset_types(code, department, parent_code, kind, name_ar, name_en, max_number) values ('DB', 'electrical', 'LV', 'type', 'لوحة توزيع', 'Distribution board', 20);
select pg_temp.expect((select source = 'assets' from public.departments where code = 'electrical'), 'the first equipment type gives the department its data');
select pg_temp.must_fail($$insert into public.asset_types(code, department, parent_code, kind, name_ar, name_en) values ('GEN', 'electrical', 'DB', 'type', 'x', 'x')$$,
  'INVALID_PARENT', 'a type can only sit under a category');
select pg_temp.must_fail($$insert into public.asset_types(code, department, parent_code, kind, name_ar, name_en) values ('GEN', 'ac', 'LV', 'type', 'x', 'x')$$,
  'INVALID_PARENT', 'a category of another department is refused');
select pg_temp.must_fail($$update public.asset_types set parent_code = 'LV' where code = 'PWR'$$, 'INVALID_PARENT', 'loops in the tree are refused');
select pg_temp.must_fail($$insert into public.asset_types(code, department, kind, name_ar, name_en) values ('EXT', 'fire', 'type', 'x', 'x')$$,
  'DEPARTMENT_NOT_FOR_UNITS', 'fire safety keeps its own module');
select pg_temp.must_fail($$insert into public.asset_types(code, department, kind, name_ar, name_en) values ('db', 'electrical', 'type', 'x', 'x')$$,
  '23514', 'codes are capital letters');
select pg_temp.must_fail($$delete from public.asset_types where code = 'AC'$$, 'TYPE_BUILTIN', 'built-in types cannot be deleted');
select pg_temp.must_fail($$delete from public.asset_types where code = 'LV'$$, 'TYPE_HAS_CHILDREN', 'a category with types under it cannot be deleted');
select pg_temp.must_fail($$update public.asset_types set code = 'DBX' where code = 'DB'$$, 'TYPE_CODE_FIXED', 'a code never changes');

-- a unit with its own data
insert into public.assets(store_code, type_code, number, name, brand, model, serial_no, install_date, specs)
values ('RA1', 'DB', 1, 'اللوحة الرئيسية', 'Schneider', 'Prisma', 'SN-001', '2024-05-01', '{"amps":"400A","phases":"3"}') returning id as u \gset
reset role;
select set_config('t.u', :'u', false);
select pg_temp.expect((select category = 'electrical' and label = 'DB-1' and brand = 'Schneider' and specs->>'amps' = '400A' from public.assets where id = :'u'),
  'the admin registers DB-1 with name, brand, model, serial, install date and specs; its department comes from the type');
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select pg_temp.must_fail($$insert into public.assets(store_code, type_code, number) values ('RA1', 'DB', 21)$$, '23514', 'numbers above the type''s maximum are refused');
select pg_temp.must_fail($$insert into public.assets(store_code, type_code, number) values ('RA1', 'LV', 1)$$, '23514', 'units cannot be registered as a category');
update public.asset_types set active = false where code = 'DB';
select pg_temp.must_fail($$insert into public.assets(store_code, type_code, number) values ('RA1', 'DB', 2)$$, '23514', 'a switched-off type takes no new units');
select pg_temp.expect((select active from public.assets where id = current_setting('t.u')::uuid), '… existing units of it stay');
update public.asset_types set active = true where code = 'DB';
select pg_temp.must_fail($$delete from public.asset_types where code = 'DB'$$, 'TYPE_IN_USE', 'a type with units cannot be deleted (switch it off instead)');
reset role;

-- who sees it: the branch manager of RA1 and the admin; not the refrigeration technician
select pg_temp.as_user(:'RF1');
set role authenticated;
select pg_temp.expect(not exists (select 1 from public.assets where id = current_setting('t.u')::uuid), 'a refrigeration technician does not see electrical units');
reset role;

-- fault → repair → periodic service, each in the unit's own history
select pg_temp.as_user(:'BM1');
set role authenticated;
select pg_temp.expect(exists (select 1 from public.assets where id = current_setting('t.u')::uuid), 'the branch manager sees the unit of the branch');
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA1/' || current_setting('t.u') || '/e1.jpg');
select public.report_fault(jsonb_build_object('client_id', gen_random_uuid(), 'asset_id', current_setting('t.u'), 'description', 'القاطع بيفصل',
  'photos', jsonb_build_array('RA1/' || current_setting('t.u') || '/e1.jpg'))) as f \gset
reset role;
select set_config('t.f', :'f'::jsonb->>'id', false);
select pg_temp.expect((:'f'::jsonb->>'code') like 'ELE-%', 'an electrical fault gets an ELE- code');
select pg_temp.expect(exists (select 1 from public.notifications where fault_id = current_setting('t.f')::uuid and title like 'عطل الكهرباء جديد%'),
  'the admins are notified, titled with the department');
select pg_temp.as_user(:'ADMIN');
set role authenticated;
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA1/' || current_setting('t.u') || '/r1.jpg'), ('maintenance', 'RA1/' || current_setting('t.u') || '/p1.jpg');
select public.add_repair(jsonb_build_object('client_id', gen_random_uuid(), 'fault_id', current_setting('t.f'), 'notes', 'غيرت القاطع',
  'photos', jsonb_build_array('RA1/' || current_setting('t.u') || '/r1.jpg'))) is not null as rep \gset
select public.update_fault(current_setting('t.f')::uuid, 'resolved', 'غيرت القاطع');
select public.add_periodic_maintenance(jsonb_build_object('client_id', gen_random_uuid(), 'asset_id', current_setting('t.u'), 'notes', 'شد مسامير وتنظيف',
  'photos', jsonb_build_array('RA1/' || current_setting('t.u') || '/p1.jpg'))) is not null as pm \gset
select public.asset_history_full(current_setting('t.u')::uuid)::text as h \gset
reset role;
select pg_temp.expect((select status = 'resolved' from public.asset_faults where id = current_setting('t.f')::uuid), 'the admin repairs and closes it');
select pg_temp.expect(:'h' like '%غيرت القاطع%' and :'h' like '%شد مسامير وتنظيف%', 'the unit''s own history shows the fault, the repair and the periodic service');

-- plan: every week from a Saturday, managed from settings; changes logged; delete logged
select pg_temp.as_user(:'RF1');
set role authenticated;
select pg_temp.must_fail($$select public.save_maintenance_plan('{"type_code":"DB","interval_value":1,"interval_unit":"week","approved":true}')$$, 'NOT_AUTHORIZED', 'only the admin sets plans');
reset role;
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select pg_temp.must_fail($$select public.save_maintenance_plan('{"type_code":"LV","interval_value":1,"interval_unit":"week"}')$$, 'INVALID_SETTING', 'a plan is for an equipment type, not a category');
select public.save_maintenance_plan(jsonb_build_object('type_code', 'DB', 'interval_value', 1, 'interval_unit', 'week', 'approved', true,
  'due_basis', 'schedule', 'anchor_date', '2026-12-12'));                                    -- a Saturday
select d.due_date as due from public.maintenance_due('electrical') d where d.asset_id = current_setting('t.u')::uuid \gset
reset role;
select pg_temp.expect(extract(dow from :'due'::date) = 6 and :'due'::date >= public.cairo_today() - 7, 'a weekly plan from a Saturday falls due on Saturdays');
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select public.save_maintenance_plan(jsonb_build_object('type_code', 'DB', 'interval_value', 2, 'interval_unit', 'month', 'approved', true));
select pg_temp.expect((select interval_value = 2 and interval_unit = 'month' from public.maintenance_plans where type_code = 'DB'), 'the admin changes it to every 2 months');
select pg_temp.expect(public.delete_maintenance_plan('DB'), 'and deletes it');
reset role;
select pg_temp.expect((select count(*) >= 3 from public.audit_logs where entity = 'maintenance_plans' and entity_id = 'DB'),
  'every change and the delete are in the audit log');
select pg_temp.expect((select status = 'no_plan' from public.maintenance_due('electrical') where asset_id = current_setting('t.u')::uuid), 'without a plan the unit is "no plan"');
select pg_temp.expect((select count(*) >= 3 from public.audit_logs where entity = 'asset_types'), 'catalog changes are in the audit log');

-- managers can be scoped to the new department
insert into public.manager_scopes(staff_id, kind, value, effect) select id, 'discipline', 'electrical', 'allow' from public.staff where legacy_code = 'MM1';
select pg_temp.expect(exists (select 1 from public.manager_scopes where value = 'electrical'), 'a maintenance manager can be given the electrical department');
rollback;
