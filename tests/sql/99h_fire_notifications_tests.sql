-- Migration 29: in-app notifications for fire-safety issues. Runs after 10 (admin01, TECH002 / TECH003 linked).
-- Everything is rolled back at the end.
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

begin;
update public.app_settings set value = '"assigned"' where key = 'tech_store_scope';
select id as t2 from public.staff where legacy_code = 'TECH002' \gset
select id as t3 from public.staff where legacy_code = 'TECH003' \gset
select id as adm from public.staff where auth_user_id = '00000000-0000-0000-0000-00000000000a' \gset
select store_code as st from public.stores where assigned_tech_id = :'t2' order by store_code limit 1 \gset
select code as eq from public.equipment_types order by sort limit 1 \gset

-- the technician finds a problem in the weekly inspection (submit_inspection inserts the issue as them)
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
insert into public.issues(issue_code, store_code, equipment, description, priority, created_by)
values ('ISS-TEST-1', :'st', :'eq', 'طفاية تالفة', 'high', :'t2') returning id as iss \gset
reset request.jwt.claim.sub; reset request.jwt.claim.role;
select pg_temp.expect((select count(*) = 1 from public.notifications where issue_id = :'iss' and kind = 'issue_new' and recipient_id = :'adm'),
  'a new fire issue reaches the admin');
select pg_temp.expect(not exists (select 1 from public.notifications where issue_id = :'iss' and recipient_id = :'t2'),
  'the technician who found it is not notified of their own action');
select pg_temp.expect((select bool_and(title like 'ملاحظة حريق جديدة%' and body like '%طفاية تالفة%' and store_code = :'st')
  from public.notifications where issue_id = :'iss'), 'title and body name the branch, equipment and problem');

-- the admin assigns it to another technician and starts work
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select public.update_issue(:'iss', 'assigned', :'t3', 'روح الفرع بكرة');
reset role;
select pg_temp.expect((select count(*) = 1 from public.notifications where issue_id = :'iss' and kind = 'issue_status' and recipient_id = :'t2'),
  'the technician who found it hears of the change');
select pg_temp.expect((select count(*) = 1 from public.notifications where issue_id = :'iss' and kind = 'issue_status' and recipient_id = :'t3'
  and body like '%روح الفرع بكرة%'), 'the assignee is notified with the note');
select pg_temp.expect(not exists (select 1 from public.notifications where issue_id = :'iss' and kind = 'issue_status' and recipient_id = :'adm'),
  'the admin who made the change is not notified');

-- the fire technician reads only their own notifications
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
set role authenticated;
select pg_temp.expect((select count(*) >= 1 and bool_and(recipient_id = :'t2') from public.notifications), 'fire technician sees their own notifications only');
select pg_temp.expect(public.mark_notifications_read(null) >= 1, 'and can mark them read');
select pg_temp.must_fail(format($$select public._notify_issue(array[%L]::uuid[], 'issue_new', 'x', 'x', (select i from public.issues i limit 1))$$, :'adm'),
  '42501', 'the helper cannot be called from the app');
select pg_temp.must_fail($$insert into public.notifications(recipient_id, kind, title, body) values (public.current_staff_id(), 'issue_new', 'x', 'x')$$,
  '42501', 'notifications cannot be written directly');
reset role;

-- zone scope: technicians covering the zone hear of the branch too
update public.app_settings set value = '"zone"' where key = 'tech_store_scope';
select pg_temp.expect((select :'t2'::uuid = any(public._fire_store_techs(:'st'))), 'the assigned technician always covers the branch');
rollback;
