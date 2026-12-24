-- Migration 34: department behaviour comes from the departments table (PR #47).
-- 1. compatibility: with the seeded settings every result equals the previous hard-coded behaviour
--    (weekly rows and last-service dates compared with the old formulas, fault codes, notification wording,
--     audit-category mapping, role checks);
-- 2. positive: the admin changes a department's settings and the behaviour follows (no code change);
-- 3. negative / security: only the admin edits settings, the built-in role is fixed, invalid settings are refused,
--    zone-technician rules, internal helpers are not callable from the API.
-- Same fixtures as 40/50/60 (zones ZR-A/ZR-B, stores RA1/RB1, c1 fridge tech, d1 AC tech). Rolled back.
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
-- the weekly rows exactly as migration 33 computed them (hard-coded refrigeration = audit, AC = periodic);
-- fire safety since migration 42: of the branches the technician covers, inspected by anyone / by them
create or replace function pg_temp.old_week_rows(p_week date)
returns table(staff_id uuid, staff_name text, discipline text, done int, by_me int, total int, zones text[]) language sql stable as $$
  with w as (select p_week ws, p_week + 6 we,
                    (p_week::timestamp at time zone 'Africa/Cairo') t0, ((p_week + 7)::timestamp at time zone 'Africa/Cairo') t1)
  select s.id, s.full_name, 'fire',
         case when to_regprocedure('public.issue_assignees(uuid)') is not null then (select count(distinct i.store_code) from public.inspections i join public.stores st on st.store_code = i.store_code and st.active and s.id = any(public._fire_store_techs(st.store_code)), w where i.inspection_date between w.ws and w.we)
              else (select count(distinct i.store_code) from public.inspections i, w where i.tech_id = s.id and i.inspection_date between w.ws and w.we) end::int,
         case when to_regprocedure('public.issue_assignees(uuid)') is not null then (select count(distinct i.store_code) from public.inspections i join public.stores st on st.store_code = i.store_code and st.active and s.id = any(public._fire_store_techs(st.store_code)), w where i.tech_id = s.id and i.inspection_date between w.ws and w.we)
              else (select count(distinct i.store_code) from public.inspections i, w where i.tech_id = s.id and i.inspection_date between w.ws and w.we) end::int,
         (select count(*) from public.stores st where st.active and case when to_regprocedure('public.issue_assignees(uuid)') is not null then s.id = any(public._fire_store_techs(st.store_code)) else st.assigned_tech_id = s.id end)::int,
         coalesce((select array_agg(z.code) from public.zones z where z.id = s.zone_id), '{}')
    from public.staff s where s.active and s.role::text = 'technician'
  union all
  select s.id, s.full_name, zt.discipline,
         (select count(distinct a.id) from public.assets a join public.stores st on st.store_code = a.store_code and st.active, w
           where st.zone_id = any(array_agg(zt.zone_id)) and a.active and a.category = zt.discipline
             and case when zt.discipline = 'ac'
                      then exists (select 1 from public.asset_maintenance m where m.asset_id = a.id and m.kind = 'periodic' and m.performed_at >= w.t0 and m.performed_at < w.t1)
                      else exists (select 1 from public.asset_audits x where x.asset_id = a.id and x.week_start = w.ws) end)::int,
         (select count(distinct a.id) from public.assets a join public.stores st on st.store_code = a.store_code and st.active, w
           where st.zone_id = any(array_agg(zt.zone_id)) and a.active and a.category = zt.discipline
             and case when zt.discipline = 'ac'
                      then exists (select 1 from public.asset_maintenance m where m.asset_id = a.id and m.kind = 'periodic' and m.performed_by = s.id and m.performed_at >= w.t0 and m.performed_at < w.t1)
                      else exists (select 1 from public.asset_audits x where x.asset_id = a.id and x.performed_by = s.id and x.week_start = w.ws) end)::int,
         (select count(*) from public.assets a join public.stores st on st.store_code = a.store_code and st.active
           where st.zone_id = any(array_agg(zt.zone_id)) and a.active and a.category = zt.discipline)::int,
         array_agg(distinct z.code order by z.code)
    from public.zone_technicians zt join public.staff s on s.id = zt.staff_id and s.active join public.zones z on z.id = zt.zone_id
   group by s.id, s.full_name, zt.discipline
$$;
create or replace function pg_temp.same_week_rows() returns boolean language sql as $$
  select not exists ((select * from public._week_rows(public.week_start_of(public.cairo_today())) except all select * from pg_temp.old_week_rows(public.week_start_of(public.cairo_today())))
                     union all
                     (select * from pg_temp.old_week_rows(public.week_start_of(public.cairo_today())) except all select * from public._week_rows(public.week_start_of(public.cairo_today()))))
$$;
-- last service as migration 33 computed it
create or replace function pg_temp.same_last_service() returns boolean language sql as $$
  select not exists (
    select 1 from public.maintenance_due(null) d join public.assets a on a.id = d.asset_id
     where d.last_service is distinct from greatest(
             case when a.category <> 'refrigeration' then (select max(m.performed_at) from public.asset_maintenance m where m.asset_id = a.id and m.kind = 'periodic')
                  else (select max(x.performed_at) from public.asset_audits x where x.asset_id = a.id) end,
             (select max(coalesce(c.reviewed_at, c.submitted_at)) from public.checklist_audits c where c.asset_id = a.id and c.pm_counted)))
$$;
begin;
select id as re2 from public.assets where store_code = 'RA1' and type_code = 'RE' and number = 2 \gset
select id as ac1 from public.assets where store_code = 'RA1' and type_code = 'AC' and number = 1 \gset
select id as zra from public.zones where code = 'ZR-A' \gset
select set_config('t.re2', :'re2', false), set_config('t.ac1', :'ac1', false), set_config('t.zra', :'zra', false);
create or replace function pg_temp.audit(cid uuid, asset text) returns jsonb language sql as $$
  select jsonb_build_object('client_id', cid, 'asset_id', asset, 'condition', 'ok', 'temp_reading', '4°C', 'digital_reading', '3.8', 'cleaning_notes', 'تم',
    'temp_photos', jsonb_build_array('RA1/' || asset || '/o-t.jpg'), 'digital_photos', jsonb_build_array('RA1/' || asset || '/o-d.jpg'),
    'cleaning_photos', jsonb_build_array('RA1/' || asset || '/o-c1.jpg', 'RA1/' || asset || '/o-c2.jpg'))
$$;
create or replace function pg_temp.pm(asset text) returns jsonb language sql as $$
  select jsonb_build_object('client_id', gen_random_uuid(), 'asset_id', asset, 'photos', jsonb_build_array('RA1/' || asset || '/o-pm.jpg'))
$$;
insert into storage.objects(bucket_id, name)
  select 'maintenance', 'RA1/' || a || '/' || f from unnest(array[:'re2', :'ac1']) a, unnest(array['o-t.jpg', 'o-d.jpg', 'o-c1.jpg', 'o-c2.jpg', 'o-pm.jpg']) f;

-- ════ 1. compatibility with the previous hard-coded behaviour ════
select pg_temp.expect((select unit_check = 'weekly_audit' and weekly_target and fault_prefix = 'RF' and zone_techs and builtin_role = 'refrigeration_tech' and notify_name_ar = 'تبريد'
                         from public.departments where code = 'refrigeration'), 'refrigeration is seeded with what the code did: weekly audit, weekly target, RF-, zone technicians');
select pg_temp.expect((select unit_check = 'periodic' and weekly_target and fault_prefix = 'AC' and zone_techs and builtin_role = 'ac_tech' and notify_name_ar = 'تكييف'
                         from public.departments where code = 'ac'), 'AC is seeded with periodic maintenance, weekly target, AC-, zone technicians');
select pg_temp.expect((select unit_check = 'periodic' and not weekly_target and fault_prefix is null and not zone_techs and builtin_role is null
                         from public.departments where code = 'electrical'), 'electrical keeps the old default (periodic, not in the weekly follow-up, ELE-)');
select pg_temp.expect(public._fault_prefix('refrigeration') = 'RF-' and public._fault_prefix('ac') = 'AC-' and public._fault_prefix('electrical') = 'ELE-'
                      and public._fault_prefix('plumbing') = 'PLU-', 'fault code prefixes are the same as before (RF-, AC-, ELE-, first 3 letters)');
select pg_temp.expect(public._dept_name('refrigeration') = 'تبريد' and public._dept_name('ac') = 'تكييف' and public._dept_name('electrical') = 'الكهرباء'
                      and public._dept_name('nothing') = 'nothing', 'notification wording is the same as before');
select pg_temp.expect(not exists (
  select 1 from unnest(array['admin', 'refrigeration_tech', 'ac_tech', 'branch_manager', 'technician', 'maintenance_manager', 'custom']) r,
                unnest(array['refrigeration', 'ac', 'electrical', 'fire', 'x']) c
   where public._can_audit_category(r, c) is distinct from (r = 'admin' or (r = 'refrigeration_tech' and c = 'refrigeration') or (r = 'ac_tech' and c = 'ac'))),
  'the checklist-audit role/department mapping is identical for every role and department');

-- activity this week by the built-in technicians, through the normal RPCs
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
select (public.submit_asset_audit(pg_temp.audit(gen_random_uuid(), current_setting('t.re2')))->>'id') is not null as ok \gset
select pg_temp.expect(:'ok', 'the refrigeration technician still submits the weekly audit');
select pg_temp.must_fail($$select public.add_periodic_maintenance(pg_temp.pm(current_setting('t.ac1')))$$, 'NOT_AUTHORIZED',
  'the refrigeration technician still cannot log periodic maintenance');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
select (public.add_periodic_maintenance(pg_temp.pm(current_setting('t.ac1')))->>'id') is not null as ok \gset
select pg_temp.expect(:'ok', 'the AC technician still logs periodic maintenance');
select pg_temp.must_fail($$select public.submit_asset_audit(pg_temp.audit(gen_random_uuid(), current_setting('t.re2')))$$, 'NOT_AUTHORIZED',
  'the AC technician still cannot submit refrigeration audits');
select pg_temp.must_fail($$select public.add_periodic_maintenance(pg_temp.pm(current_setting('t.re2')))$$, 'ASSET_NOT_FOUND',
  'periodic maintenance on a refrigeration unit is still refused');
reset role;
select pg_temp.expect(pg_temp.same_week_rows(), 'weekly follow-up rows are identical to the previous formula (done, by me, totals, zones)');
select pg_temp.expect((select count(*) from public._week_rows(public.week_start_of(public.cairo_today())) where discipline in ('refrigeration', 'ac') and done > 0) >= 2,
  'the comparison covers real activity in both departments');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect((select count(distinct category) = 2 from public.maintenance_due(null)), 'the admin''s due list covers both departments');
select pg_temp.expect(pg_temp.same_last_service(), 'last-service dates in the due list are identical to the previous formula');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect((public.maint_dashboard(null, null)->'week'->'by_category'->'ac'->>'done')::int >= 1
                      and (public.maint_dashboard(null, null)->'week'->'by_category'->'refrigeration'->>'done')::int >= 1, 'the dashboard week counts both departments as before');
select pg_temp.must_fail($$select public.maint_dashboard(null, 'fire')$$, 'INVALID_CATEGORY', 'the dashboard still refuses a non-equipment department');
select pg_temp.must_fail($$select public.maint_dashboard(null, 'nothing')$$, 'INVALID_CATEGORY', 'and an unknown one');
select pg_temp.must_fail($$insert into public.zone_technicians(zone_id, staff_id, discipline) select current_setting('t.zra')::uuid, id, 'refrigeration' from public.staff where full_name = 'AC tech 1'$$,
  'ROLE_MISMATCH', 'an AC technician still cannot be a refrigeration zone technician');

-- ════ 2. the admin changes settings; behaviour follows ════
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
update public.departments set unit_check = 'both' where code = 'refrigeration';
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
select (public.add_periodic_maintenance(pg_temp.pm(current_setting('t.re2')))->>'id') is not null as ok \gset
select pg_temp.expect(:'ok', 'refrigeration set to "audit + periodic": its technician can now log periodic maintenance on its units');
select pg_temp.must_fail($$select public.add_periodic_maintenance(pg_temp.pm(current_setting('t.ac1')))$$, 'ASSET_NOT_FOUND', 'but still not on AC units');
reset role;
select pg_temp.expect((select last_service >= now() - interval '1 minute' from public.maintenance_due('refrigeration') where asset_id = current_setting('t.re2')::uuid),
  '"both": the latest of audit and periodic maintenance is the last service');

select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
update public.departments set unit_check = 'none' where code = 'ac';
reset role;
select pg_temp.expect(not exists (select 1 from public.maintenance_due(null) where category = 'ac'), 'a department with no unit check leaves the due list');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
select pg_temp.must_fail($$select public.add_periodic_maintenance(pg_temp.pm(current_setting('t.ac1')))$$, 'NOT_AUTHORIZED',
  'and its technician no longer logs periodic maintenance (no department of theirs uses it)');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
update public.departments set unit_check = 'periodic', weekly_target = false where code = 'ac';
reset role;
select pg_temp.expect(not exists (select 1 from public._week_rows(public.week_start_of(public.cairo_today())) where discipline = 'ac'),
  'a department taken out of the weekly follow-up leaves the weekly rows');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect(public.maint_dashboard(null, null)->'week'->'by_category'->'ac' is null, 'and the dashboard week');

-- a new department configured from the app: prefix, wording, zone technicians (admin-defined role), limit
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
insert into public.asset_types(code, department, kind, name_ar, name_en) values ('DB', 'electrical', 'type', 'لوحة', 'Board');
update public.departments set fault_prefix = 'EL', notify_name_ar = 'كهرباء', zone_techs = true, zone_tech_limit = 2, weekly_target = true where code = 'electrical';
reset role;
select pg_temp.expect(public._fault_prefix('electrical') = 'EL-' and public._dept_name('electrical') = 'كهرباء', 'the admin sets the fault prefix and wording');
insert into public.assets(store_code, type_code, number) values ('RA1', 'DB', 1) returning id as db1 \gset
select set_config('t.db1', :'db1', false);
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA1/' || :'db1' || '/e.jpg');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
set role authenticated;
select public.report_fault(jsonb_build_object('client_id', gen_random_uuid(), 'asset_id', current_setting('t.db1'), 'description', 'القاطع بيفصل',
  'photos', jsonb_build_array('RA1/' || current_setting('t.db1') || '/e.jpg'))) as f \gset
reset role;
select pg_temp.expect((:'f'::jsonb->>'code') like 'EL-%', 'a new fault uses the configured prefix');
select pg_temp.expect((select count(*) from public.asset_faults where fault_code like 'RF-%' or fault_code like 'AC-%') =
                      (select count(*) from public.asset_faults where fault_code !~ '^(EL|ELE)-'), 'historical fault codes are untouched');
insert into auth.users values ('00000000-0000-0000-0000-0000000000f1', 'o-el1@fs.local'), ('00000000-0000-0000-0000-0000000000f2', 'o-el2@fs.local'), ('00000000-0000-0000-0000-0000000000f3', 'o-el3@fs.local') on conflict do nothing;
insert into public.staff(full_name, username, role, auth_user_id) values ('Electrician 1', 'el1', 'custom', '00000000-0000-0000-0000-0000000000f1') returning id as el1 \gset
insert into public.staff(full_name, username, role, auth_user_id) values ('Electrician 2', 'el2', 'custom', '00000000-0000-0000-0000-0000000000f2') returning id as el2 \gset
insert into public.staff(full_name, username, role, auth_user_id) values ('Electrician 3', 'el3', 'custom', '00000000-0000-0000-0000-0000000000f3') returning id as el3 \gset
insert into public.zone_technicians(zone_id, staff_id, discipline) values (:'zra', :'el1', 'electrical'), (:'zra', :'el2', 'electrical');
select pg_temp.expect(exists (select 1 from public._week_rows(public.week_start_of(public.cairo_today())) where staff_id = :'el1' and discipline = 'electrical' and total = 1),
  'an electrical zone technician appears in the weekly follow-up with the zone''s units');
select pg_temp.expect(exists (select 1 from public.maintenance_due('electrical') where asset_id = :'db1'), 'electrical units are in the due list (periodic)');
select pg_temp.must_fail(format($$insert into public.zone_technicians(zone_id, staff_id, discipline) values ('%s', '%s', 'electrical')$$, :'zra', :'el3'),
  'ZONE_TECH_LIMIT', 'the per-zone limit of the department applies');
select pg_temp.must_fail(format($$insert into public.zone_technicians(zone_id, staff_id, discipline) select '%s', id, 'electrical' from public.staff where full_name = 'AC tech 1'$$, :'zra'),
  'ROLE_MISMATCH', 'a built-in technician of another department cannot be an electrical zone technician');
select pg_temp.expect(public._can_receive_fault(:'el1', (select f from public.asset_faults f where id = (:'f'::jsonb->>'id')::uuid), 'electrical'),
  'the electrical zone technician of the zone receives its faults');
select pg_temp.expect(not public._can_receive_fault(:'el3', (select f from public.asset_faults f where id = (:'f'::jsonb->>'id')::uuid), 'electrical'),
  'another custom user who is not a zone technician does not');
select pg_temp.expect(not public._can_audit_category('custom', 'electrical'), 'zone assignment alone gives no checklist-audit right (needs a permission)');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
set role authenticated;
select pg_temp.expect(not exists (select 1 from public.assets where id = current_setting('t.db1')::uuid), 'zone assignment alone gives no access to the units (needs a permission)');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect((public.maint_dashboard(null, 'electrical')->>'category') = 'electrical'
                      and (public.maint_dashboard(null, null)->'week'->'by_category'->'electrical'->>'units')::int = 1, 'the dashboard takes the new department and counts it in the week');
select pg_temp.must_fail(format($$select public.submit_asset_audit(pg_temp.audit(gen_random_uuid(), '%s'))$$, current_setting('t.ac1')), 'ASSET_NOT_FOUND',
  'a weekly audit on a department set to periodic maintenance is refused (even for the admin)');
select pg_temp.must_fail($$select public.save_audit_template(jsonb_build_object('name_ar', 'x', 'name_en', 'x', 'kind', 'custom', 'discipline', 'electrical',
  'type_codes', '["RE"]'::jsonb, 'items', jsonb_build_array(jsonb_build_object('label_ar', 'a', 'label_en', 'a', 'answer', 'text'))))$$,
  'TEMPLATE_TYPE_MISMATCH', 'a template cannot take an equipment type of another department (from the catalog, not a fixed AC rule)');
select (public.save_audit_template(jsonb_build_object('name_ar', 'فحص لوحة', 'name_en', 'Board check', 'kind', 'custom', 'discipline', 'electrical',
  'type_codes', '["DB"]'::jsonb, 'items', jsonb_build_array(jsonb_build_object('label_ar', 'a', 'label_en', 'a', 'answer', 'text'))))) is not null as ok \gset
select pg_temp.expect(:'ok', 'a template of the new department with its own type is accepted');

-- ════ 3. negative / security ════
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
update public.departments set unit_check = 'none', fault_prefix = 'ZZ' where code = 'refrigeration';
reset role;
select pg_temp.expect((select unit_check = 'both' and fault_prefix = 'RF' from public.departments where code = 'refrigeration'), 'a technician cannot change department settings (RLS: nothing updated)');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
set role authenticated;
update public.departments set weekly_target = false where code = 'refrigeration';
reset role;
select pg_temp.expect((select weekly_target from public.departments where code = 'refrigeration'), 'nor can a maintenance manager');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select pg_temp.must_fail($$update public.departments set builtin_role = 'ac_tech' where code = 'electrical'$$, 'DEPARTMENT_BUILTIN', 'the admin cannot attach a built-in role to a department');
select pg_temp.must_fail($$update public.departments set builtin_role = null where code = 'refrigeration'$$, 'DEPARTMENT_BUILTIN', 'nor detach one');
insert into public.departments(code, name_ar, name_en, builtin_role) values ('plumbing', 'سباكة', 'Plumbing', 'refrigeration_tech');
select pg_temp.expect((select builtin_role is null and source = 'none' from public.departments where code = 'plumbing'), 'a new department never gets a built-in role');
select pg_temp.must_fail($$update public.departments set fault_prefix = 'rf' where code = 'plumbing'$$, '23514', 'the prefix must be 2–5 capital letters');
select pg_temp.must_fail($$update public.departments set fault_prefix = 'RF' where code = 'plumbing'$$, 'FAULT_PREFIX_TAKEN', 'two departments cannot share a prefix');
select pg_temp.must_fail($$update public.departments set unit_check = 'monthly' where code = 'plumbing'$$, '23514', 'the unit check must be one of the four options');
select pg_temp.must_fail($$update public.departments set zone_tech_limit = 0 where code = 'plumbing'$$, '23514', 'the zone limit is 1–50');
select pg_temp.must_fail($$update public.departments set zone_techs = true where code = 'plumbing'$$, 'INVALID_SETTING', 'zone technicians need a department with equipment');
select pg_temp.must_fail($$update public.departments set zone_techs = true where code = 'fire'$$, 'INVALID_SETTING', 'fire safety does not use zone technicians');
select pg_temp.must_fail($$update public.departments set zone_techs = false where code = 'refrigeration'$$, 'DEPARTMENT_IN_USE', 'zone technicians cannot be switched off while assigned');
select pg_temp.must_fail($$update public.departments set zone_tech_limit = 1 where code = 'electrical'$$, 'ZONE_LIMIT_BELOW_CURRENT', 'a limit below current assignments is refused');
select pg_temp.must_fail($$delete from public.departments where code = 'electrical'$$, 'DEPARTMENT_BUILTIN', 'built-in departments still cannot be deleted');
update public.departments set notify_name_ar = '   ' where code = 'plumbing';
select pg_temp.expect((select notify_name_ar is null from public.departments where code = 'plumbing'), 'an empty wording falls back to the department name');
reset role;
select pg_temp.must_fail(format($$insert into public.zone_technicians(zone_id, staff_id, discipline) values ('%s', '%s', 'plumbing')$$, :'zra', :'el3'),
  'ZONE_TECHS_DISABLED', 'no zone technicians for a department that does not use them');
select pg_temp.must_fail(format($$insert into public.zone_technicians(zone_id, staff_id, discipline) values ('%s', '%s', 'nothing')$$, :'zra', :'el3'),
  'ZONE_TECHS_DISABLED', 'nor for an unknown department');
select pg_temp.must_fail($$insert into public.weekly_snapshots(week_start, staff_id, staff_name, discipline, done, by_me, total)
  select '2026-12-12', id, full_name, 'nothing', 0, 0, 0 from public.staff limit 1$$, '23503', 'weekly snapshots only take registered departments');
insert into public.departments(code, name_ar, name_en) values ('hvac2', 'x', 'x');
insert into public.asset_types(code, department, kind, name_ar, name_en) values ('HV', 'hvac2', 'type', 'x', 'x');
update public.departments set zone_techs = true where code = 'hvac2';
insert into public.zone_technicians(zone_id, staff_id, discipline) values (:'zra', :'el3', 'hvac2');
delete from public.asset_types where code = 'HV';
select pg_temp.must_fail($$delete from public.departments where code = 'hvac2'$$, 'DEPARTMENT_IN_USE', 'a department with zone technicians cannot be deleted');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
select pg_temp.must_fail($$select public._unit_check('ac')$$, '42501', 'internal helpers are not callable from the API (_unit_check)');
select pg_temp.must_fail($$select public._builtin_role('ac')$$, '42501', '(_builtin_role)');
select pg_temp.must_fail(format($$select public._checked_in_week('%s', 'periodic', '2026-12-12')$$, current_setting('t.ac1')), '42501', '(_checked_in_week)');
select pg_temp.must_fail($$select public._fault_prefix('ac')$$, '42501', '(_fault_prefix)');
select pg_temp.must_fail($$select public._can_audit_category('admin', 'ac')$$, '42501', '(_can_audit_category)');
reset role;
-- ════ 4. a department created from nothing, entirely through admin actions (no code, no migration) ════
-- department → catalog → unit → behaviour → zone technician on an admin-defined role → fault → periodic maintenance
-- → due list, weekly follow-up, dashboard, notification wording, unit history; then switched off: history stays
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
insert into public.departments(code, name_ar, name_en, icon) values ('plumb2', 'السباكة', 'Plumbing', 'wrench');
insert into public.asset_types(code, department, kind, name_ar, name_en) values ('PGRP', 'plumb2', 'group', 'مواسير', 'Pipes');
insert into public.asset_types(code, department, parent_code, kind, name_ar, name_en, max_number) values ('PUMP', 'plumb2', 'PGRP', 'type', 'طلمبة', 'Pump', 5);
reset role;
select pg_temp.expect((select source = 'assets' from public.departments where code = 'plumb2'), 'S1: the first equipment type gives the new department its data');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
update public.departments set unit_check = 'periodic', weekly_target = true, fault_prefix = 'PL', notify_name_ar = 'سباكة', zone_techs = true, zone_tech_limit = 2 where code = 'plumb2';
insert into public.assets(store_code, type_code, number, name) values ('RA1', 'PUMP', 1, 'طلمبة الدور الأرضي') returning id as pump \gset
reset role;
select set_config('t.pump', :'pump', false);
insert into auth.users values ('00000000-0000-0000-0000-0000000000f9', 'o-pl1@fs.local') on conflict do nothing;
insert into public.staff(full_name, username, role, auth_user_id) values ('Plumber 1', 'opl1', 'custom', '00000000-0000-0000-0000-0000000000f9') returning id as pl1 \gset
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select (public.save_access_role(jsonb_build_object('code', 'plumber', 'name_ar', 'سباك', 'name_en', 'Plumber', 'reason', 'new plumbing team',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'equipment.view'), jsonb_build_object('code', 'equipment.history'), jsonb_build_object('code', 'faults.view'),
    jsonb_build_object('code', 'faults.receive'), jsonb_build_object('code', 'maintenance.view'), jsonb_build_object('code', 'maintenance.perform'), jsonb_build_object('code', 'photos.upload'), jsonb_build_object('code', 'photos.view')),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', 'plumb2'), jsonb_build_object('kind', 'zone', 'value', current_setting('t.zra')))))->>'id') as role_pl \gset
select public.set_staff_access(jsonb_build_object('staff_id', :'pl1', 'roles', jsonb_build_array(:'role_pl'), 'reason', 'joins plumbing'));
insert into public.zone_technicians(zone_id, staff_id, discipline) values (current_setting('t.zra')::uuid, :'pl1', 'plumb2');
insert into public.maintenance_plans(type_code, interval_value, interval_unit, approved) values ('PUMP', 30, 'day', true) on conflict do nothing;
reset role;
select pg_temp.expect(exists (select 1 from public.zone_technicians where staff_id = :'pl1' and discipline = 'plumb2'), 'S2: the admin assigns the plumber as a zone technician of the new department');
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA1/' || :'pump' || '/pl-f.jpg'), ('maintenance', 'RA1/' || :'pump' || '/pl-pm.jpg');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
set role authenticated;
select public.report_fault(jsonb_build_object('client_id', gen_random_uuid(), 'asset_id', current_setting('t.pump'), 'description', 'تسريب تحت الطلمبة',
  'photos', jsonb_build_array('RA1/' || current_setting('t.pump') || '/pl-f.jpg'))) as pf \gset
reset role;
select pg_temp.expect((:'pf'::jsonb->>'code') like 'PL-%', 'S3: the branch manager reports a fault; it gets the configured PL- code');
select pg_temp.expect(exists (select 1 from public.notifications where fault_id = (:'pf'::jsonb->>'id')::uuid and title like '%سباكة%'), 'S4: notifications use the configured department wording');
select pg_temp.expect(exists (select 1 from public.notifications n where n.fault_id = (:'pf'::jsonb->>'id')::uuid and n.recipient_id = :'pl1'), 'S5: the plumber (zone technician, role with faults.receive) is notified');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f9');
set role authenticated;
select pg_temp.expect(exists (select 1 from public.assets where id = current_setting('t.pump')::uuid), 'S6: the plumber sees the unit (permission in scope)');
select (public.add_periodic_maintenance(jsonb_build_object('client_id', gen_random_uuid(), 'asset_id', current_setting('t.pump'),
  'photos', jsonb_build_array('RA1/' || current_setting('t.pump') || '/pl-pm.jpg')))->>'id') is not null as ok \gset
select pg_temp.expect(:'ok', 'S7: the plumber records the configured workflow (periodic maintenance)');
select pg_temp.expect((select status = 'ok' and last_service is not null from public.maintenance_due('plumb2') where asset_id = current_setting('t.pump')::uuid), 'S8: the due list shows the unit serviced');
select pg_temp.expect(public.asset_history_full(current_setting('t.pump')::uuid) is not null, 'S9: the unit history opens for the plumber');
reset role;
select pg_temp.expect(exists (select 1 from public._week_rows(public.week_start_of(public.cairo_today())) where staff_id = :'pl1' and discipline = 'plumb2' and done = 1 and total = 1),
  'S10: the weekly follow-up counts the plumber''s unit as done');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect((public.maint_dashboard(null, 'plumb2')->'faults'->>'open')::int + (public.maint_dashboard(null, 'plumb2')->'faults'->>'in_progress')::int >= 1
                      and (public.maint_dashboard(null, null)->'week'->'by_category'->'plumb2'->>'done')::int = 1, 'S11: the dashboard shows its faults and week completion');
set role authenticated;
update public.departments set active = false where code = 'plumb2';
reset role;
select pg_temp.expect((select count(*) = 1 from public.asset_faults where id = (:'pf'::jsonb->>'id')::uuid)
                      and (select count(*) >= 1 from public.asset_maintenance where asset_id = :'pump'), 'S12: switching the department off keeps its faults and maintenance history');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select pg_temp.must_fail($$delete from public.departments where code = 'plumb2'$$, 'DEPARTMENT_IN_USE', 'S13: a department with equipment / zone technicians cannot be deleted (history protected)');
reset role;
rollback;
