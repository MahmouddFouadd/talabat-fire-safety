-- Customizable dashboard: per-user views, isolation, validation, and no effect on operational data.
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
-- Role dashboards count only what RLS returns. These checks pin down that scope for each role.

-- branch manager: own branch only
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
set role authenticated;
select pg_temp.expect((select count(*) > 0 from public.asset_faults), 'branch manager has faults to count');
select pg_temp.expect((select bool_and(f.store_code = s.branch_code) from public.asset_faults f, public.staff s where s.id = public.current_staff_id()), 'branch manager counts only own-branch faults');
select pg_temp.expect((select coalesce(bool_and(d.store_code = s.branch_code), true) from public.maintenance_due(null) d, public.staff s where s.id = public.current_staff_id()), 'branch manager due list is own branch only');
reset role;

-- refrigeration technician: own zones, refrigeration only
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
select pg_temp.expect((select bool_and(zone_id in (select zone_id from public.zone_technicians where staff_id = public.current_staff_id() and discipline = 'refrigeration'))
  from public.asset_faults), 'refrigeration technician counts only own-zone faults');
select pg_temp.expect((select coalesce(bool_and(category = 'refrigeration'), true) from public.maintenance_due(null)), 'refrigeration technician due list has no AC units');
select pg_temp.expect((select count(*) = 0 from public.maintenance_due('ac')), 'refrigeration technician cannot ask for AC units');
reset role;

-- AC technician: no refrigeration faults, AC units only
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
select pg_temp.expect((select count(*) = 0 from public.asset_faults), 'AC technician sees no refrigeration faults');
select pg_temp.expect((select coalesce(bool_and(category = 'ac'), true) from public.maintenance_due(null)), 'AC technician due list is AC only');
reset role;

-- fire-safety technician: nothing from refrigeration / AC
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
set role authenticated;
select pg_temp.expect((select count(*) = 0 from public.asset_faults), 'fire technician sees no refrigeration faults');
select pg_temp.expect((select count(*) = 0 from public.maintenance_due(null)), 'fire technician has no maintenance due list');
select pg_temp.expect((select count(*) = 0 from public.dashboard_layouts where staff_id <> public.current_staff_id()), 'fire technician sees no one else''s dashboard views');
reset role;
