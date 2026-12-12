-- Fire alarm automatic status, mandatory per-item comments, Saturday → Friday week.
\set ON_ERROR_STOP 1
reset role; reset request.jwt.claim.sub; reset request.jwt.claim.role;
create or replace function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claim.role','authenticated', false); end $$;
create or replace function pg_temp.expect(ok boolean, msg text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'TEST FAILED: %', msg; end if; raise notice 'ok - %', msg; end $$;
-- payload for a store with no counted equipment: only the alarm matters
create or replace function pg_temp.pl(store text, client text, al jsonb) returns jsonb language sql as $$
  select jsonb_build_object('client_id', client, 'store_code', store, 'p6', '{"good":0,"dmg":0,"miss":0}'::jsonb, 'co2', '{"good":0,"dmg":0,"miss":0}'::jsonb,
    'fs', '{"good":0,"dmg":0,"miss":0}'::jsonb, 'hc', '{"ok":0}'::jsonb, 'al', al, 'fp', '{"available":false}'::jsonb) $$;

-- ── week boundaries (Africa/Cairo, Saturday → Friday) ──
select pg_temp.expect(public.week_start_of('2026-12-12') = '2026-12-12', 'Saturday 12 Dec 2026 starts its own week');
select pg_temp.expect(public.week_start_of('2026-12-18') = '2026-12-12', 'Friday 18 Dec 2026 belongs to the week of Saturday 12 Dec');
select pg_temp.expect(public.week_start_of('2026-12-13') = '2026-12-12', 'Sunday belongs to the previous Saturday');
select pg_temp.expect(public.week_start_of('2026-12-19') = '2026-12-19', 'the next Saturday starts a new week');
select pg_temp.expect(public.week_start_of('2027-01-01') = '2026-12-26', 'week crosses the year boundary');
select pg_temp.expect((select bool_and(extract(dow from public.week_start_of(d::date)) = 6) from generate_series('2026-01-01'::date, '2027-12-31', '1 day') d),
  'every day of two years maps to a Saturday');
select pg_temp.expect((select bool_and(d::date - public.week_start_of(d::date) between 0 and 6) from generate_series('2026-01-01'::date, '2027-12-31', '1 day') d),
  'every day is at most 6 days after its week start');

-- fixtures: admin-owned stores without counted equipment
insert into public.stores(store_code, name) select 'AL' || i, 'Alarm test ' || i from generate_series(1, 6) i on conflict do nothing;
insert into public.store_equipment(store_code) select 'AL' || i from generate_series(1, 6) i on conflict do nothing;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;

-- all healthy → works normally
select public.submit_inspection(pg_temp.pl('AL1', 'bbbbbbbb-0000-4000-8000-000000000001',
  '{"battery":"good","detectors":"good","mcp":"good","sounders":"working","battery_rmk":"should be dropped"}')) as r1 \gset
select pg_temp.expect((select al_system = 'ok' and al_status = 'ok' and overall_status = 'ok' and al_battery_rmk is null
  from public.inspections where client_id = 'bbbbbbbb-0000-4000-8000-000000000001'), 'all items healthy → overall alarm status ok (system not sent by client)');
select pg_temp.expect((select week_start = public.week_start_of(public.cairo_today()) and extract(dow from week_start) = 6
  from public.inspections where client_id = 'bbbbbbbb-0000-4000-8000-000000000001'), 'new inspections are saved under a Saturday week');

-- one faulty item without a comment → rejected
do $$ begin
  perform public.submit_inspection(pg_temp.pl('AL2', 'bbbbbbbb-0000-4000-8000-000000000002', '{"battery":"good","detectors":"good","mcp":"good","sounders":"faulty"}'));
  raise exception 'TEST FAILED: faulty item without comment accepted';
exception when others then
  if sqlerrm <> 'ITEM_COMMENT_REQUIRED:sounders' then raise; end if; raise notice 'ok - faulty sounders need a comment (%)', sqlerrm;
end $$;
do $$ begin
  perform public.submit_inspection(pg_temp.pl('AL2', 'bbbbbbbb-0000-4000-8000-000000000002', '{"battery":"low","battery_rmk":"   ","detectors":"good","mcp":"good","sounders":"working"}'));
  raise exception 'TEST FAILED: blank comment accepted';
exception when others then
  if sqlerrm <> 'ITEM_COMMENT_REQUIRED:battery' then raise; end if; raise notice 'ok - a blank comment does not count';
end $$;

-- one faulty item with its comment → fault exists, issue created with the comment
select public.submit_inspection(pg_temp.pl('AL2', 'bbbbbbbb-0000-4000-8000-000000000002',
  '{"battery":"good","detectors":"good","mcp":"good","sounders":"faulty","sounders_rmk":"zone 3 sounder silent"}')) as r2 \gset
select pg_temp.expect((select al_system = 'fault' and al_status = 'issue' and overall_status = 'warn' and al_sounders_rmk = 'zone 3 sounder silent'
  from public.inspections where client_id = 'bbbbbbbb-0000-4000-8000-000000000002'), 'one faulty item → overall alarm status = fault, comment kept on the item');
select pg_temp.expect((select priority = 'high' and description like '%zone 3 sounder silent%' from public.issues i join public.inspections n on n.id = i.inspection_id
  where n.client_id = 'bbbbbbbb-0000-4000-8000-000000000002' and i.equipment = 'al'), 'issue opened with the item comment (priority high)');

-- missing detector → critical
select public.submit_inspection(pg_temp.pl('AL3', 'bbbbbbbb-0000-4000-8000-000000000003',
  '{"system":"fault","battery":"good","detectors":"missing","detectors_rmk":"removed","mcp":"good","sounders":"working"}')) as r3 \gset
select pg_temp.expect((select priority = 'critical' from public.issues i join public.inspections n on n.id = i.inspection_id
  where n.client_id = 'bbbbbbbb-0000-4000-8000-000000000003' and i.equipment = 'al'), 'a missing / failed item makes the alarm issue critical');

-- contradicting overall status from the client → rejected
do $$ begin
  perform public.submit_inspection(pg_temp.pl('AL4', 'bbbbbbbb-0000-4000-8000-000000000004', '{"system":"ok","battery":"good","detectors":"good","mcp":"damaged","mcp_rmk":"cover broken","sounders":"working"}'));
  raise exception 'TEST FAILED: overall ok with a damaged MCP accepted';
exception when others then
  if sqlerrm <> 'AL_STATUS_MISMATCH' then raise; end if; raise notice 'ok - overall "ok" with a faulty item is rejected';
end $$;
do $$ begin
  perform public.submit_inspection(pg_temp.pl('AL4', 'bbbbbbbb-0000-4000-8000-000000000004', '{"system":"fault","battery":"good","detectors":"good","mcp":"good","sounders":"working"}'));
  raise exception 'TEST FAILED: overall fault with all items healthy accepted';
exception when others then
  if sqlerrm <> 'AL_STATUS_MISMATCH' then raise; end if; raise notice 'ok - overall "fault" with all items healthy is rejected';
end $$;
reset role;

-- even a direct insert (bypassing the RPC) cannot store a contradiction
do $$ begin
  insert into public.inspections(client_id, store_code, tech_id, week_start, inspection_date, store_name_snapshot, zone_snapshot, tech_name_snapshot, overall_status,
    al_system, al_battery, al_detectors, al_mcp, al_sounders)
  values (gen_random_uuid(), 'AL5', (select id from public.staff where legacy_code = 'ADMIN01'), public.week_start_of(public.cairo_today()), public.cairo_today(),
    'x', 'x', 'x', 'ok', 'ok', 'good', 'good', 'good', 'faulty');
  raise exception 'TEST FAILED: contradicting row stored';
exception when others then
  if sqlerrm <> 'AL_STATUS_MISMATCH' then raise; end if; raise notice 'ok - table guard rejects a contradicting alarm row';
end $$;

-- a row saved under the old Sunday week, dated this week, still blocks a second inspection this week
insert into public.inspections(client_id, store_code, tech_id, week_start, inspection_date, store_name_snapshot, zone_snapshot, tech_name_snapshot, overall_status)
select gen_random_uuid(), 'AL6', id, public.cairo_today() - extract(dow from public.cairo_today())::int, public.cairo_today(), 'x', 'x', 'x', 'ok'
  from public.staff where legacy_code = 'ADMIN01';
select pg_temp.expect((select status = 'ok' from public.v_store_status where store_code = 'AL6'), 'store status counts an old-format row dated this week as done');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
do $$ begin
  perform public.submit_inspection(pg_temp.pl('AL6', 'bbbbbbbb-0000-4000-8000-000000000006', '{"battery":"good","detectors":"good","mcp":"good","sounders":"working"}'));
  raise exception 'TEST FAILED: second inspection in the same week accepted';
exception when others then
  if sqlerrm <> 'DUPLICATE_WEEK' then raise; end if; raise notice 'ok - one inspection per store per week also across the Sunday → Saturday change';
end $$;
select pg_temp.expect((select (d->>'week_start')::date = public.week_start_of(public.cairo_today()) and (d->>'week_end')::date = public.week_start_of(public.cairo_today()) + 6
  and extract(dow from (d->>'week_end')::date) = 5 from (select public.dashboard_summary(null) d) x), 'dashboard week runs Saturday → Friday');
select pg_temp.expect((select (x->>'inspections')::int >= 4 from jsonb_array_elements(public.dashboard_summary(null)->'trend') x
  where (x->>'week_start')::date = public.week_start_of(public.cairo_today())), 'dashboard trend counts this week''s inspections (old and new week format)');
reset role;
-- nothing was deleted: earlier tests' inspections are all still there
select pg_temp.expect((select count(*) from public.inspections) >= 6, 'history kept');
