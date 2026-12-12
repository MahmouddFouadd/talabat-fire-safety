-- Dashboard by discipline (migration 21): maint_dashboard(p_zone, p_category) and this week's completion per discipline.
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
-- records, counted independently of the function
create or replace function pg_temp.open_faults(c text, z text default null) returns int language sql as $$
  select count(*)::int from public.asset_faults f join public.assets a on a.id = f.asset_id left join public.zones zz on zz.id = f.zone_id
   where f.status = 'open' and a.category = c and (z is null or zz.code = z) $$;
create or replace function pg_temp.units(c text) returns int language sql as $$
  select count(*)::int from public.assets a join public.stores s on s.store_code = a.store_code where a.active and s.active and a.category = c $$;
create or replace function pg_temp.done(c text) returns int language sql as $$
  select count(*)::int from public.assets a join public.stores s on s.store_code = a.store_code
   where a.active and s.active and a.category = c and case when c = 'ac'
     then exists (select 1 from public.asset_maintenance m where m.asset_id = a.id and m.kind = 'periodic'
                   and (m.performed_at at time zone 'Africa/Cairo')::date between public.week_start_of(public.cairo_today()) and public.week_start_of(public.cairo_today()) + 6)
     else exists (select 1 from public.asset_audits x where x.asset_id = a.id and x.week_start = public.week_start_of(public.cairo_today())) end $$;

select pg_temp.expect(not exists (select 1 from pg_proc where proname = 'maint_dashboard' and pronargs = 1), 'the old one-argument maint_dashboard is replaced');
select pg_temp.expect(pg_temp.units('refrigeration') > 0 and pg_temp.units('ac') > 0, 'fixtures: refrigeration and AC units exist');

-- ── admin ──
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select public.maint_dashboard(null) as md_all \gset
select public.maint_dashboard(null, 'refrigeration') as md_rf \gset
select public.maint_dashboard(null, 'ac') as md_ac \gset
select pg_temp.expect((:'md_all'::jsonb->>'category') is null and :'md_rf'::jsonb->>'category' = 'refrigeration', 'the answer says which section it is for');
select pg_temp.expect((:'md_rf'::jsonb #>> '{faults,open}')::int = pg_temp.open_faults('refrigeration'), 'refrigeration: open faults = refrigeration records');
select pg_temp.expect((:'md_ac'::jsonb #>> '{faults,open}')::int = pg_temp.open_faults('ac'), 'AC: open faults = AC records');
select pg_temp.expect((:'md_rf'::jsonb #>> '{faults,open}')::int + (:'md_ac'::jsonb #>> '{faults,open}')::int = (:'md_all'::jsonb #>> '{faults,open}')::int,
  'refrigeration + AC = all (no fault counted twice or lost)');
select pg_temp.expect((:'md_rf'::jsonb #>> '{faults,in_progress}')::int + (:'md_ac'::jsonb #>> '{faults,in_progress}')::int = (:'md_all'::jsonb #>> '{faults,in_progress}')::int,
  'in-progress faults split without loss');
select pg_temp.expect(not exists (select 1 from jsonb_array_elements(:'md_rf'::jsonb->'by_type') e where e->>'type_code' = 'AC'), 'refrigeration section has no AC types');
select pg_temp.expect(not exists (select 1 from jsonb_array_elements(:'md_ac'::jsonb->'by_type') e where e->>'type_code' <> 'AC'), 'AC section has only AC');
select pg_temp.expect((select coalesce(array_agg(k), '{}') from jsonb_object_keys(:'md_rf'::jsonb->'due') k) <@ array['refrigeration'], 'refrigeration due list has no AC units');
select pg_temp.expect(not exists (select 1 from jsonb_array_elements(:'md_ac'::jsonb->'overdue_units') e where e->>'category' <> 'ac'), 'AC overdue list has AC units only');
select pg_temp.expect(not exists (select 1 from jsonb_array_elements(:'md_ac'::jsonb->'recent') e join public.asset_faults f on f.id = (e->>'id')::uuid
  join public.assets a on a.id = f.asset_id where a.category <> 'ac'), 'AC recent faults are AC faults');
select pg_temp.expect(:'md_all'::jsonb ?& array['faults', 'by_zone', 'by_type', 'due', 'overdue_units', 'recent', 'notifications', 'week'], 'whole-company view keeps every figure');

-- this week's completion = records (each unit once, whatever the number of technicians)
select pg_temp.expect((:'md_all'::jsonb #>> '{week,by_category,refrigeration,units}')::int = pg_temp.units('refrigeration'), 'refrigeration units this week = active units');
select pg_temp.expect((:'md_all'::jsonb #>> '{week,by_category,refrigeration,done}')::int = pg_temp.done('refrigeration'), 'refrigeration done = units audited this week');
select pg_temp.expect((:'md_all'::jsonb #>> '{week,by_category,ac,units}')::int = pg_temp.units('ac'), 'AC units this week = active AC units');
select pg_temp.expect((:'md_all'::jsonb #>> '{week,by_category,ac,done}')::int = pg_temp.done('ac'), 'AC done = units serviced this week');
select pg_temp.expect((:'md_rf'::jsonb #>> '{week,by_category}')::jsonb ? 'refrigeration' and not ((:'md_rf'::jsonb #>> '{week,by_category}')::jsonb ? 'ac'), 'refrigeration section: refrigeration week only');
select pg_temp.expect((:'md_all'::jsonb #>> '{week,week_start}')::date = public.week_start_of(public.cairo_today())
  and extract(dow from (:'md_all'::jsonb #>> '{week,week_start}')::date) = 6, 'the week starts on Saturday (Cairo)');
reset role;

-- an audit this week raises refrigeration done by one; AC is unchanged
begin;
select (public.maint_dashboard(null) #>> '{week,by_category,ac,done}')::int as ac_before from (select pg_temp.as_user('00000000-0000-0000-0000-00000000000a')) x \gset
select (pg_temp.done('refrigeration')) as rf_before \gset
insert into public.asset_audits(client_id, asset_id, store_code, zone_id, asset_label, week_start, condition, temp_reading, digital_reading, cleaning_notes,
                                performed_by, performer_name, performed_at)
select gen_random_uuid(), a.id, a.store_code, s.zone_id, a.label, public.week_start_of(public.cairo_today()), 'ok', '4', '4', 'x',
       (select id from public.staff where legacy_code = 'RF1'), 'Fridge tech 1', now()
  from public.assets a join public.stores s on s.store_code = a.store_code and s.active
 where a.active and a.category = 'refrigeration'
   and not exists (select 1 from public.asset_audits x where x.asset_id = a.id and x.week_start = public.week_start_of(public.cairo_today()))
 order by a.store_code, a.type_code, a.number limit 1;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select pg_temp.expect((public.maint_dashboard(null, 'refrigeration') #>> '{week,by_category,refrigeration,done}')::int = :rf_before + 1, 'a new audit this week counts once');
select pg_temp.expect((public.maint_dashboard(null) #>> '{week,by_category,ac,done}')::int = :ac_before, 'AC completion is not affected by a refrigeration audit');
reset role;
rollback;

-- zone + section together
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select pg_temp.expect((select (public.maint_dashboard(z.id, 'refrigeration') #>> '{faults,open}')::int from public.zones z where z.code = 'ZR-A') = pg_temp.open_faults('refrigeration', 'ZR-A'),
  'zone and section filters combine');
select pg_temp.must_fail($$select public.maint_dashboard(null, 'fire')$$, 'INVALID_CATEGORY', 'unknown section is rejected');
reset role;

-- ── other roles: still admin only ──
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
set role authenticated;
select pg_temp.must_fail($$select public.maint_dashboard(null, 'refrigeration')$$, 'NOT_AUTHORIZED', 'technician cannot read a section summary');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
select pg_temp.must_fail($$select public.maint_dashboard(null, 'refrigeration')$$, 'NOT_AUTHORIZED', 'refrigeration technician cannot read the admin summary');
reset role;
set role anon;
select pg_temp.must_fail($$select public.maint_dashboard(null)$$, '42501', 'anonymous users cannot call it');
reset role;
