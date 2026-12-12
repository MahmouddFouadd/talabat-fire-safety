-- Admin control center: notification monitor. Runs after 50 (which created notifications).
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
select count(*) as total_notes from public.notifications \gset
select set_config('t.total', :'total_notes', false);

select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select pg_temp.expect((select count(*) from public.notifications) = current_setting('t.total')::int and current_setting('t.total')::int > 0, 'admin sees every notification');
select pg_temp.expect((select count(*) > 0 from public.notification_overview(30) where recipient_name = 'Fridge tech 1'), 'delivery overview lists recipients');
select pg_temp.expect((select bool_and(unread <= total) from public.notification_overview(30)), 'overview counts are consistent');
select pg_temp.must_fail($$update public.notifications set read_at = null$$, '42501', 'admin cannot rewrite notifications directly');
select pg_temp.must_fail($$delete from public.notifications$$, '42501', 'admin cannot delete notifications');
select public.mark_notifications_read(null);
select pg_temp.expect((select count(*) = 0 from public.notifications where recipient_id = public.current_staff_id() and read_at is null), 'admin marks own notifications read');
select pg_temp.expect((select count(*) from public.notifications where recipient_id <> public.current_staff_id() and read_at is null) > 0,
  'marking own notifications read does not touch other people''s');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
select pg_temp.expect((select bool_and(recipient_id = public.current_staff_id()) from public.notifications), 'a technician still sees only own notifications');
select pg_temp.must_fail($$select * from public.notification_overview(30)$$, 'NOT_AUTHORIZED', 'technician cannot open the delivery overview');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
set role authenticated;
select pg_temp.must_fail($$select * from public.notification_overview(30)$$, 'NOT_AUTHORIZED', 'branch manager cannot open the delivery overview');
reset role;
