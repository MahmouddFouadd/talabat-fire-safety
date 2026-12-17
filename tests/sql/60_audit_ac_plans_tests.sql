-- Refrigeration audit, AC periodic maintenance, preventive-maintenance plans.
-- Runs after 40/50 (uses their zones, stores, users and units).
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
select id as re2 from public.assets where store_code = 'RA1' and type_code = 'RE' and number = 2 \gset
select id as rb1 from public.assets where store_code = 'RB1' and type_code = 'RE' and number = 1 \gset
select id as ac1 from public.assets where store_code = 'RA1' and type_code = 'AC' and number = 1 \gset
select set_config('t.re2', :'re2', false), set_config('t.rb1', :'rb1', false), set_config('t.ac1', :'ac1', false);
-- payload builder: p_over overrides keys of a complete, valid audit
create or replace function pg_temp.audit(cid text, over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('client_id', cid, 'asset_id', current_setting('t.re2'), 'condition', 'ok', 'temp_reading', '4°C', 'digital_reading', '3.8',
    'cleaning_notes', 'تم تنظيف المكثف والكاوتش',
    'temp_photos', jsonb_build_array('RA1/' || current_setting('t.re2') || '/t.jpg'),
    'digital_photos', jsonb_build_array('RA1/' || current_setting('t.re2') || '/d.jpg'),
    'cleaning_photos', jsonb_build_array('RA1/' || current_setting('t.re2') || '/c1.jpg', 'RA1/' || current_setting('t.re2') || '/c2.jpg')) || over
$$;

-- ── refrigeration technician of the zone ──
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
insert into storage.objects(bucket_id, name) select 'maintenance', 'RA1/' || current_setting('t.re2') || '/' || f from unnest(array['t.jpg', 'd.jpg', 'c1.jpg', 'c2.jpg']) f;
select pg_temp.must_fail($$select public.submit_asset_audit(pg_temp.audit('aaaaaaaa-0000-4000-8000-000000000001', '{"condition":null}'))$$, 'CONDITION_REQUIRED', 'condition (ok / problem) is required');
select pg_temp.must_fail($$select public.submit_asset_audit(pg_temp.audit('aaaaaaaa-0000-4000-8000-000000000001', '{"temp_reading":" "}'))$$, 'TEMP_REQUIRED', 'temperature text is required');
select pg_temp.must_fail($$select public.submit_asset_audit(pg_temp.audit('aaaaaaaa-0000-4000-8000-000000000001', '{"digital_reading":""}'))$$, 'DIGITAL_REQUIRED', 'digital reading text is required');
select pg_temp.must_fail($$select public.submit_asset_audit(pg_temp.audit('aaaaaaaa-0000-4000-8000-000000000001', '{"cleaning_notes":""}'))$$, 'CLEANING_REQUIRED', 'cleaning / periodic maintenance text is required');
select pg_temp.must_fail($$select public.submit_asset_audit(pg_temp.audit('aaaaaaaa-0000-4000-8000-000000000001', '{"temp_photos":[]}'))$$, 'TEMP_PHOTO_REQUIRED', 'temperature photo is required');
select pg_temp.must_fail($$select public.submit_asset_audit(pg_temp.audit('aaaaaaaa-0000-4000-8000-000000000001', '{"digital_photos":[]}'))$$, 'DIGITAL_PHOTO_REQUIRED', 'digital reading photo is required');
select pg_temp.must_fail(format($$select public.submit_asset_audit(pg_temp.audit('aaaaaaaa-0000-4000-8000-000000000001', '{"cleaning_photos":["RA1/%s/c1.jpg"]}'))$$, current_setting('t.re2')),
  'CLEANING_PHOTOS_REQUIRED', 'cleaning needs two photos');
select pg_temp.must_fail($$select public.submit_asset_audit(pg_temp.audit('aaaaaaaa-0000-4000-8000-000000000001', '{"condition":"problem"}'))$$, 'PROBLEM_NOTES_REQUIRED', 'a problem needs a description');
select pg_temp.must_fail(format($$select public.submit_asset_audit(pg_temp.audit('aaaaaaaa-0000-4000-8000-000000000001', '{"asset_id":"%s"}'))$$, current_setting('t.ac1')), 'ASSET_NOT_FOUND', 'an AC unit is not audited with the refrigeration sheet');
select public.submit_asset_audit(pg_temp.audit('aaaaaaaa-0000-4000-8000-000000000001')) as r \gset
select pg_temp.expect(not (:'r'::jsonb->>'replayed')::boolean and extract(dow from (:'r'::jsonb->>'week_start')::date) = 6, 'audit saved in the Saturday week');
select pg_temp.expect((public.submit_asset_audit(pg_temp.audit('aaaaaaaa-0000-4000-8000-000000000001'))->>'replayed')::boolean, 'retry with the same client id is not duplicated');
select pg_temp.expect((select count(*) = 4 from public.asset_photos where record_kind = 'audit' and record_id = (:'r'::jsonb->>'id')::uuid)
  and (select string_agg(slot, ',' order by slot) = 'cleaning,cleaning,digital,temp' from public.asset_photos where record_id = (:'r'::jsonb->>'id')::uuid),
  'photos linked per field (1 temperature, 1 digital, 2 cleaning)');
select pg_temp.expect((select performer_name = 'Fridge tech 1' and zone_id = (select id from public.zones where code = 'ZR-A') from public.asset_audits where id = (:'r'::jsonb->>'id')::uuid),
  'audit records the technician (from the login) and the zone');
select pg_temp.must_fail(format($$select public.submit_asset_audit(pg_temp.audit('aaaaaaaa-0000-4000-8000-000000000002', '{"asset_id":"%s"}'))$$, current_setting('t.rb1')),
  'NOT_AUTHORIZED', 'technician cannot audit a unit outside the zone');
select pg_temp.must_fail($$insert into public.asset_audits(client_id, asset_id, store_code, asset_label, week_start, condition, temp_reading, digital_reading, cleaning_notes, performer_name)
  values (gen_random_uuid(), current_setting('t.re2')::uuid, 'RA1', 'RE-2', '2026-12-12', 'ok', '1', '1', 'x', 'forged')$$, '42501', 'direct insert into audits is blocked');
select pg_temp.must_fail($$select public.add_periodic_maintenance(jsonb_build_object('client_id', gen_random_uuid(), 'asset_id', current_setting('t.ac1'), 'photos', '[]'::jsonb))$$,
  'NOT_AUTHORIZED', 'refrigeration technician cannot log AC maintenance');
select pg_temp.must_fail($$insert into public.maintenance_plans(type_code, interval_days) values ('RE', 7)$$, '42501', 'technician cannot set maintenance intervals');
reset role;

-- ── AC technician ──
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA1/' || current_setting('t.ac1') || '/pm.jpg');
select pg_temp.must_fail($$select public.add_periodic_maintenance(jsonb_build_object('client_id', 'bbbbbbbb-0000-4000-8000-000000000001', 'asset_id', current_setting('t.ac1'), 'photos', '[]'::jsonb))$$,
  'PHOTO_REQUIRED', 'AC periodic maintenance needs a photo');
select public.add_periodic_maintenance(jsonb_build_object('client_id', 'bbbbbbbb-0000-4000-8000-000000000001', 'asset_id', current_setting('t.ac1'),
  'photos', jsonb_build_array('RA1/' || current_setting('t.ac1') || '/pm.jpg'))) as m \gset
select pg_temp.expect((select kind = 'periodic' and performer_name = 'AC tech 1' and notes is null from public.asset_maintenance where id = (:'m'::jsonb->>'id')::uuid), 'AC periodic maintenance saved with photo only');
select pg_temp.must_fail($$select public.submit_asset_audit(pg_temp.audit('aaaaaaaa-0000-4000-8000-000000000003'))$$, 'NOT_AUTHORIZED', 'AC technician cannot submit refrigeration audits');
select pg_temp.expect((select count(*) from public.asset_audits) = 0, 'AC technician does not see refrigeration audits');
select pg_temp.expect((select count(*) = 0 from public.maintenance_due(null) where category = 'refrigeration'), 'AC technician due list holds AC units only');
reset role;

-- ── preventive plans (admin) ──
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select pg_temp.expect((select count(*) = 0 from public.maintenance_due(null) where status <> 'no_plan'), 'without a plan no unit is due (no invented intervals)');
insert into public.maintenance_plans(type_code, interval_days, approved) values ('RE', 7, true), ('AC', 30, true);   -- approved plans (unapproved ones give no dates: SQL file 99f)
select pg_temp.expect((select updated_by = public.current_staff_id() from public.maintenance_plans where type_code = 'RE'), 'plan records who set it');
select pg_temp.expect((select status = 'ok' and due_date = public.cairo_today() + 7 from public.maintenance_due('refrigeration') where asset_id = current_setting('t.re2')::uuid),
  'audited unit is due one interval after the audit');
select pg_temp.expect((select status = 'due' and last_service is null from public.maintenance_due('refrigeration') where store_code = 'RA1' and label = 'RE-3'),
  'never-audited unit with a plan is due now');
select pg_temp.expect((select status = 'no_plan' from public.maintenance_due(null) where store_code = 'RA1' and label = 'FR-1'), 'types without a plan show no due date');
select pg_temp.expect((select status = 'ok' from public.maintenance_due('ac') where asset_id = current_setting('t.ac1')::uuid), 'AC unit serviced today is not due');
reset role;
-- an audit 10 days old makes the unit overdue (only the server can backdate; for the test)
update public.asset_audits set performed_at = now() - interval '10 days' where asset_id = :'re2';
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select pg_temp.expect((select status = 'overdue' and days_overdue = 3 from public.maintenance_due('refrigeration') where asset_id = current_setting('t.re2')::uuid), 'unit overdue by 3 days');
select public.asset_history_full(current_setting('t.re2')::uuid) as h \gset
select pg_temp.expect(jsonb_array_length(:'h'::jsonb->'audits') = 1 and jsonb_array_length(:'h'::jsonb->'audits'->0->'photos'->'cleaning') = 2
  and :'h'::jsonb->'due'->>'status' = 'overdue', 'unit history includes the audit with its photos and the due status');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
set role authenticated;
select pg_temp.must_fail(format($$select public.asset_history_full('%s')$$, current_setting('t.re2')), 'NOT_AUTHORIZED', 'other zone cannot read the full history');
select pg_temp.expect(public.asset_audits_of(current_setting('t.re2')::uuid) = '[]'::jsonb, 'other zone gets no audits');
reset role;
update public.asset_audits set performed_at = now() where asset_id = :'re2';
delete from public.maintenance_plans;
