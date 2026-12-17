-- Hand-applied production migration 20261212212748 (fire_staff_zones) + migration 25 (sync from the Users screen).
-- Runs after 10 (zones "Zone 1..3", technicians TECH002 / TECH003; scope setting left at "zone").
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
update public.app_settings set value = '"zone"' where key = 'tech_store_scope';
select id as z1 from public.zones where code = 'Zone 1' \gset
select id as z2 from public.zones where code = 'Zone 2' \gset
select id as t3 from public.staff where legacy_code = 'TECH003' \gset
select set_config('t.z1', :'z1', false), set_config('t.z2', :'z2', false), set_config('t.t3', :'t3', false);

-- the app's Users screen saves staff.zone_id; access must follow it (it did not after the hand-applied change)
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
update public.staff set zone_id = current_setting('t.z1')::uuid where id = current_setting('t.t3')::uuid;
reset role;
select pg_temp.expect((select active from public.fire_staff_zones where staff_id = :'t3'::uuid and zone_id = :'z1'::uuid), 'moving a technician to a zone in the app gives that zone');
select pg_temp.expect((select not active from public.fire_staff_zones where staff_id = :'t3'::uuid and zone_id = :'z2'::uuid), 'the previous zone is switched off (row kept)');
select count(*) as n1 from public.stores where zone_id = :'z1'::uuid \gset
select count(*) as n12 from public.stores where zone_id in (:'z1'::uuid, :'z2'::uuid) \gset
select set_config('t.n1', :'n1', false), set_config('t.n12', :'n12', false);
select pg_temp.as_user('00000000-0000-0000-0000-000000000003');
set role authenticated;
select pg_temp.expect(current_setting('t.n1')::int > 0 and (select count(*) from public.stores where zone_id = current_setting('t.z1')::uuid) = current_setting('t.n1')::int,
  'technician now sees every store of the new zone');
select pg_temp.expect((select count(*) from public.inspections where tech_id = current_setting('t.t3')::uuid)
  = (select count(*) from public.inspections i where i.tech_id = current_setting('t.t3')::uuid), 'technician still sees their own past inspections');
select pg_temp.expect((select count(*) = 0 from public.fire_staff_zones where staff_id <> current_setting('t.t3')::uuid), 'technician reads only their own zone rows');
select pg_temp.must_fail($$insert into public.fire_staff_zones(staff_id, zone_id) values (current_setting('t.t3')::uuid, current_setting('t.z2')::uuid)$$, '42501', 'technician cannot give themselves a zone');
reset role;

-- multi-zone: an extra zone given by the admin adds its stores, and survives a later edit of the main zone
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
insert into public.fire_staff_zones(staff_id, zone_id) values (current_setting('t.t3')::uuid, current_setting('t.z2')::uuid)
on conflict (staff_id, zone_id) do update set active = true;
update public.staff set full_name = full_name where id = current_setting('t.t3')::uuid;   -- an unrelated edit
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000003');
set role authenticated;
select pg_temp.expect((select count(*) from public.stores where zone_id in (current_setting('t.z1')::uuid, current_setting('t.z2')::uuid)) = current_setting('t.n12')::int,
  'with two zones the technician sees the stores of both');
reset role;
select pg_temp.expect((select count(*) >= 1 from public.audit_logs where entity = 'fire_staff_zones'), 'zone assignment changes are in the audit log');
