-- AC faults and technician performance (migration 22). Runs after 50 (uses its users, zones and units); everything is rolled back.
\set ON_ERROR_STOP 1
reset role; reset request.jwt.claim.sub; reset request.jwt.claim.role;
-- this file tests the direct-close flow (Settings → fault closing: technician closes); approval flows: SQL file 99f
update public.app_settings set value = '"direct"' where key = 'fault_close_policy';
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
create or replace function pg_temp.row_of(j jsonb, code text) returns jsonb language sql as $$
  select e from jsonb_array_elements(j->'techs') e where e->>'staff_id' = (select id::text from public.staff where legacy_code = code) $$;

begin;
select id as ac1 from public.assets where store_code = 'RA1' and type_code = 'AC' and number = 1 \gset
select set_config('t.ac1', :'ac1', false);
select count(*) as notif_rf_before from public.notifications n join public.staff s on s.id = n.recipient_id where s.legacy_code in ('RF1', 'RF2') \gset

-- ── branch manager reports an AC fault ──
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
set role authenticated;
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA1/' || current_setting('t.ac1') || '/acf1.jpg');
select public.report_fault(format('{"client_id":"abababab-0000-4000-8000-000000000001","asset_id":"%s","description":"التكييف بيطلع هوا سخن","photos":["RA1/%s/acf1.jpg"]}',
  current_setting('t.ac1'), current_setting('t.ac1'))::jsonb) as r \gset
select set_config('t.f', :'r'::jsonb->>'id', false);
select pg_temp.expect((:'r'::jsonb->>'code') like 'AC-%', 'an AC fault gets an AC- code');
select pg_temp.expect((select type_code = 'AC' and status = 'open' and reporter_name = 'Branch manager A1' from public.asset_faults where id = current_setting('t.f')::uuid),
  'AC fault saved with unit, status open and reporter from the login');
reset role;
select pg_temp.expect((select count(*) from public.notifications n join public.staff s on s.id = n.recipient_id
  where s.legacy_code = 'AC1' and n.kind = 'fault_new' and n.title like 'عطل تكييف جديد%' and n.fault_id = current_setting('t.f')::uuid) = 1,
  'the zone''s AC technician is notified');
select pg_temp.expect((select count(*) from public.notifications n join public.staff s on s.id = n.recipient_id where s.legacy_code in ('RF1', 'RF2')) = :notif_rf_before,
  'refrigeration technicians are not notified of an AC fault');
select pg_temp.expect((select count(*) from public.notifications n join public.staff s on s.id = n.recipient_id
  where s.role = 'admin' and n.fault_id = current_setting('t.f')::uuid) >= 1, 'administrators are notified');

-- ── refrigeration technician of the same zone: not their discipline ──
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
select pg_temp.expect((select count(*) from public.asset_faults where id = current_setting('t.f')::uuid) = 0, 'refrigeration technician does not see the AC fault');
select pg_temp.expect((select count(*) from public.asset_fault_events where fault_id = current_setting('t.f')::uuid) = 0, 'nor its log');
select pg_temp.expect((select count(*) from public.asset_faults where fault_code like 'RF-%') > 0, 'but still sees the refrigeration faults of the zone');
select pg_temp.must_fail(format($$select public.update_fault('%s', 'in_progress', 'x')$$, current_setting('t.f')), 'NOT_AUTHORIZED', 'refrigeration technician cannot work an AC fault');
select pg_temp.must_fail(format($$select public.add_repair('{"client_id":"abababab-0000-4000-8000-0000000000f1","fault_id":"%s","notes":"x","photos":[]}')$$, current_setting('t.f')),
  'NOT_AUTHORIZED', 'refrigeration technician cannot record a repair on an AC unit');
reset role;

-- ── AC technician of the zone works the fault ──
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
select pg_temp.expect((select count(*) from public.asset_faults where id = current_setting('t.f')::uuid) = 1, 'AC technician sees the AC fault');
select pg_temp.expect((select count(*) from public.asset_faults where fault_code like 'RF-%') = 0, 'AC technician does not see refrigeration faults');
select public.update_fault(current_setting('t.f')::uuid, 'in_progress', 'في الطريق');
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA1/' || current_setting('t.ac1') || '/acr1.jpg');
select public.add_repair(format('{"client_id":"abababab-0000-4000-8000-000000000002","fault_id":"%s","notes":"شحن فريون وتنظيف فلاتر","photos":["RA1/%s/acr1.jpg"]}',
  current_setting('t.f'), current_setting('t.ac1'))::jsonb) as rep \gset
select pg_temp.expect((select kind = 'corrective' and performer_name = 'AC tech 1' from public.asset_maintenance where id = (:'rep'::jsonb->>'id')::uuid),
  'AC repair saved as corrective maintenance by the technician');
select pg_temp.must_fail(format($$select public.update_fault('%s', 'resolved', null)$$, current_setting('t.f')), 'RESOLUTION_NOTES_REQUIRED', 'resolving needs details');
select public.update_fault(current_setting('t.f')::uuid, 'resolved', 'اشتغل وبيبرد');
select pg_temp.expect((select status = 'resolved' and resolved_by = public.current_staff_id() from public.asset_faults where id = current_setting('t.f')::uuid), 'AC technician resolves the fault');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
set role authenticated;
select pg_temp.expect((select status from public.asset_faults where id = current_setting('t.f')::uuid) = 'resolved', 'branch manager follows the AC fault to resolution');
select pg_temp.expect((select count(*) from public.notifications where kind = 'fault_status' and fault_id = current_setting('t.f')::uuid) = 2, 'branch manager notified of each status change');
reset role;

-- ── technician performance ──
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select public.tech_performance(public.cairo_today() - 6, public.cairo_today()) as p \gset
select set_config('t.p', :'p', false);
select pg_temp.expect((pg_temp.row_of(current_setting('t.p')::jsonb, 'AC1')->>'resolved')::int = 1, 'AC technician: one fault resolved');
select pg_temp.expect((pg_temp.row_of(current_setting('t.p')::jsonb, 'AC1')->>'started')::int = 1, 'AC technician: one fault started');
select pg_temp.expect((pg_temp.row_of(current_setting('t.p')::jsonb, 'AC1')->>'repairs')::int = 1, 'AC technician: one repair');
select pg_temp.expect((pg_temp.row_of(current_setting('t.p')::jsonb, 'AC1')->>'avg_hours') is not null, 'AC technician: resolution time measured');
select pg_temp.expect((pg_temp.row_of(current_setting('t.p')::jsonb, 'AC1')->>'discipline') = 'ac'
  and pg_temp.row_of(current_setting('t.p')::jsonb, 'AC1')->'zones' ? 'ZR-A', 'AC technician: discipline and zones');
-- refrigeration technician: equal to the records
select pg_temp.expect((pg_temp.row_of(current_setting('t.p')::jsonb, 'RF1')->>'resolved')::int
  = case when to_regprocedure('public.issue_assignees(uuid)') is null then   -- before migration 42: every «solved» event
      (select count(distinct e.fault_id) from public.asset_fault_events e join public.staff s on s.id = e.actor_id
      where s.legacy_code = 'RF1' and e.kind = 'status' and e.to_status = 'resolved' and e.at >= ((public.cairo_today() - 6)::timestamp at time zone 'Africa/Cairo'))
    else (select count(*) from public.asset_faults f join public.staff s on s.id = f.resolved_by
      where s.legacy_code = 'RF1' and f.status = 'resolved' and f.resolved_at >= ((public.cairo_today() - 6)::timestamp at time zone 'Africa/Cairo')) end,
  'refrigeration technician: resolved = the faults that are closed under their name (since 42 a reopened one does not count)');
select pg_temp.expect((pg_temp.row_of(current_setting('t.p')::jsonb, 'RF1')->>'service')::int
  = (select count(*) from public.asset_audits x join public.staff s on s.id = x.performed_by
      where s.legacy_code = 'RF1' and x.performed_at >= ((public.cairo_today() - 6)::timestamp at time zone 'Africa/Cairo')),
  'refrigeration technician: audits = records');
select pg_temp.expect((pg_temp.row_of(current_setting('t.p')::jsonb, 'RF1')->>'open_now')::int
  = (select count(*) from public.asset_faults f join public.assets a on a.id = f.asset_id join public.zone_technicians zt on zt.zone_id = f.zone_id and zt.discipline = 'refrigeration'
      join public.staff s on s.id = zt.staff_id where s.legacy_code = 'RF1' and a.category = 'refrigeration' and f.status <> 'resolved'),
  'refrigeration technician: open faults in own zones = records');
select pg_temp.expect(jsonb_array_length(pg_temp.row_of(current_setting('t.p')::jsonb, 'AC1')->'weeks') = 8
  and (pg_temp.row_of(current_setting('t.p')::jsonb, 'AC1')->'weeks'->7->>'week_start')::date = public.week_start_of(public.cairo_today())
  and (pg_temp.row_of(current_setting('t.p')::jsonb, 'AC1')->'weeks'->7->>'resolved')::int = 1, 'eight weeks ending this week (Saturday start)');
select pg_temp.expect(not exists (select 1 from jsonb_array_elements(public.tech_performance(public.cairo_today() - 6, public.cairo_today(), 'ac')->'techs') e
  where e->>'discipline' <> 'ac'), 'AC filter shows AC technicians only');
select pg_temp.expect(not exists (select 1 from jsonb_array_elements(current_setting('t.p')::jsonb->'techs') e
  join public.staff s on s.id = (e->>'staff_id')::uuid where s.role::text not in ('refrigeration_tech', 'ac_tech')), 'only refrigeration / AC technicians are listed');
select pg_temp.expect((pg_temp.row_of(public.tech_performance(public.cairo_today() - 400, public.cairo_today() - 370), 'AC1')->>'resolved')::int = 0,
  'an old period without activity counts zero');
select pg_temp.must_fail($$select public.tech_performance(current_date, current_date - 1)$$, 'INVALID_RANGE', 'end before start is rejected');
select pg_temp.must_fail($$select public.tech_performance(current_date - 400, current_date)$$, 'INVALID_RANGE', 'more than a year is rejected');
select pg_temp.must_fail($$select public.tech_performance(current_date, current_date, 'fire')$$, 'INVALID_CATEGORY', 'unknown section is rejected');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
select pg_temp.must_fail($$select public.tech_performance(current_date - 6, current_date)$$, 'NOT_AUTHORIZED', 'a technician cannot read the performance report');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
set role authenticated;
select pg_temp.must_fail($$select public.tech_performance(current_date - 6, current_date)$$, 'NOT_AUTHORIZED', 'a branch manager cannot read the performance report');
reset role;
rollback;
