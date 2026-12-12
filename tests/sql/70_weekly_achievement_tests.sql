-- Weekly achievement (Saturday → Friday, Cairo) and the permanent weekly archive. Runs after 40/50/60.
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
create or replace function pg_temp.row_of(w jsonb, code text, disc text) returns jsonb language sql as $$
  select r from jsonb_array_elements(w->'rows') r where r->>'discipline' = disc
     and (r->>'staff_id')::uuid = (select id from public.staff where legacy_code = code)
$$;
select (select count(*) from public.assets a join public.stores s on s.store_code = a.store_code and s.active
         where s.zone_id = (select id from public.zones where code = 'ZR-A') and a.active and a.category = 'refrigeration') as zr_a_units \gset
select set_config('t.units', :'zr_a_units', false);

-- a second refrigeration technician in the same zone (zone allows two)
insert into public.zone_technicians(zone_id, staff_id, discipline)
select z.id, s.id, 'refrigeration' from public.zones z, public.staff s where z.code = 'ZR-A' and s.legacy_code = 'RF2' on conflict do nothing;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select public.weekly_achievement() as w \gset
select set_config('t.w', :'w', false);
select pg_temp.expect(extract(dow from (:'w'::jsonb->>'week_start')::date) = 6 and (:'w'::jsonb->>'week_end')::date - (:'w'::jsonb->>'week_start')::date = 6
  and (:'w'::jsonb->>'week_start')::date = public.week_start_of(public.cairo_today()) and (:'w'::jsonb->>'current')::boolean, 'current week runs Saturday → Friday (Cairo)');
select pg_temp.expect((pg_temp.row_of(current_setting('t.w')::jsonb, 'RF1', 'refrigeration')->>'total')::int = current_setting('t.units')::int,
  'refrigeration target = active units in the technician''s zones');
select pg_temp.expect((pg_temp.row_of(current_setting('t.w')::jsonb, 'RF1', 'refrigeration')->>'done')::int = 1
  and (pg_temp.row_of(current_setting('t.w')::jsonb, 'RF1', 'refrigeration')->>'by_me')::int = 1, 'RF1: one unit audited this week, by RF1');
select pg_temp.expect((pg_temp.row_of(current_setting('t.w')::jsonb, 'RF2', 'refrigeration')->>'done')::int = 1
  and (pg_temp.row_of(current_setting('t.w')::jsonb, 'RF2', 'refrigeration')->>'by_me')::int = 0,
  'two technicians in one zone share the zone progress; personal count stays separate');
select pg_temp.expect((pg_temp.row_of(current_setting('t.w')::jsonb, 'AC1', 'ac')->>'done')::int = 1, 'AC: one unit serviced this week');
select pg_temp.expect(pg_temp.row_of(current_setting('t.w')::jsonb, 'TECH002', 'fire') is not null
  and (pg_temp.row_of(current_setting('t.w')::jsonb, 'TECH002', 'fire')->>'total')::int >= 13, 'fire-safety technician progress listed with assigned stores');
select pg_temp.expect(pg_temp.row_of(current_setting('t.w')::jsonb, 'RF3', 'refrigeration')->'zones' = '["ZR-B"]', 'zones shown per technician');
select pg_temp.expect((public.weekly_achievement(public.week_start_of(public.cairo_today()) + 3)->>'week_start')::date = public.week_start_of(public.cairo_today()),
  'any date is mapped to its Saturday week');
select pg_temp.must_fail($$insert into public.weekly_snapshots(week_start, staff_id, discipline, staff_name, done, by_me, total) values ('2026-11-28', public.current_staff_id(), 'fire', 'x', 1, 1, 1)$$,
  '42501', 'archive rows cannot be written directly, even by an admin');
reset role;

-- ── technicians see only their own row ──
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
select pg_temp.expect(jsonb_array_length(public.weekly_achievement()->'rows') = 1, 'technician sees only own progress');
select pg_temp.must_fail($$select public.capture_weekly_snapshots()$$, 'NOT_AUTHORIZED', 'technician cannot capture the archive');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
set role authenticated;
select pg_temp.expect(jsonb_array_length(public.weekly_achievement()->'rows') = 0, 'branch manager has no technician progress');
reset role;

-- ── last week: an audit done last week, archived after the week ended ──
insert into public.asset_audits(client_id, asset_id, store_code, zone_id, asset_label, week_start, condition, temp_reading, digital_reading, cleaning_notes,
                                performed_by, performer_name, performed_at)
select gen_random_uuid(), a.id, a.store_code, s.zone_id, a.label, public.week_start_of(public.cairo_today()) - 7, 'ok', '4', '4', 'x',
       (select id from public.staff where legacy_code = 'RF2'), 'Fridge tech 2', now() - interval '7 days'
  from public.assets a join public.stores s on s.store_code = a.store_code where a.store_code = 'RA1' and a.type_code = 'RE' and a.number = 3;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select pg_temp.expect(public.capture_weekly_snapshots() > 0, 'finished week archived');
select pg_temp.expect(public.capture_weekly_snapshots() = 0, 'capturing again changes nothing');
select pg_temp.expect((select count(distinct week_start) = 4 from public.weekly_snapshots), 'up to four missed weeks are caught up');
select pg_temp.expect((select bool_and(late) from public.weekly_snapshots where week_start <= public.week_start_of(public.cairo_today()) - 14),
  'weeks captured late are marked (their targets are those of the capture day)');
select pg_temp.expect(public.capture_weekly_snapshots(public.week_start_of(public.cairo_today())) = 0, 'the running week is never archived');
select public.weekly_achievement(public.week_start_of(public.cairo_today()) - 7) as lw \gset
select set_config('t.lw', :'lw', false);
select pg_temp.expect((:'lw'::jsonb->>'archived')::boolean and not (:'lw'::jsonb->>'current')::boolean, 'last week is read from the archive');
select pg_temp.expect((pg_temp.row_of(current_setting('t.lw')::jsonb, 'RF2', 'refrigeration')->>'by_me')::int = 1
  and (pg_temp.row_of(current_setting('t.lw')::jsonb, 'RF1', 'refrigeration')->>'by_me')::int = 0, 'last week''s work is credited to the technician who did it');
select pg_temp.expect((public.weekly_achievement()->'weeks') ? (public.week_start_of(public.cairo_today()) - 7)::text, 'archived weeks are listed');
reset role;
-- assignments change afterwards: the archive keeps the week as it was
delete from public.zone_technicians where staff_id = (select id from public.staff where legacy_code = 'RF2');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select pg_temp.expect(pg_temp.row_of(public.weekly_achievement(public.week_start_of(public.cairo_today()) - 7), 'RF2', 'refrigeration') is not null,
  'archived week still shows a technician who was later unassigned');
select pg_temp.expect(pg_temp.row_of(public.weekly_achievement(), 'RF2', 'refrigeration') is null, 'current week follows today''s assignments');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
set role authenticated;
select pg_temp.expect(jsonb_array_length(public.weekly_achievement(public.week_start_of(public.cairo_today()) - 7)->'rows') = 1, 'technician reads own archived row');
reset role;
