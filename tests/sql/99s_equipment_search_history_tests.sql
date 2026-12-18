-- Migration 38: equipment search + complete, paginated unit history.
-- search: by branch code (exact, prefix), by name / label / number / serial, by type, combined; scope of every role;
--   input checks; anon. history: by unit id only (same label in two branches never mixes), old records (weekly
--   audits of migration 15, faults recorded at another branch before a move) and new ones (checklist audits, moves);
--   open / resolved / recurring; pagination without gaps or duplicates; per-record RLS rules; unauthorized refused.
-- Nothing is written outside the transaction: rolled back.
\set ON_ERROR_STOP 1
reset role; reset request.jwt.claim.sub; reset request.jwt.claim.role;
create or replace function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claim.role','authenticated', false); end $$;
create or replace function pg_temp.expect(ok boolean, msg text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'TEST FAILED: %', msg; end if; raise notice 'ok - %', msg; end $$;
-- call one function as a signed-in API user; the result, or {"error": first word of the error}
create or replace function pg_temp.call(uid text, stmt text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform pg_temp.as_user(uid);
  execute 'set local role authenticated';
  begin execute 'select (' || stmt || ')::jsonb' into r;
  exception when others then execute 'reset role'; return jsonb_build_object('error', split_part(split_part(sqlerrm, ':', 1), ' ', 1)); end;
  execute 'reset role';
  return r;
end $$;
create or replace function pg_temp.search(uid text, p jsonb) returns jsonb language sql as $$
  select pg_temp.call(uid, format('public.search_equipment(%L::jsonb)', p))
$$;
create or replace function pg_temp.tl(uid text, p jsonb) returns jsonb language sql as $$
  select pg_temp.call(uid, format('public.asset_timeline(%L::jsonb)', p))
$$;
-- ids of the rows of a search answer
create or replace function pg_temp.ids(r jsonb) returns text[] language sql as $$
  select coalesce(array_agg(x->>'id' order by x->>'id'), '{}') from jsonb_array_elements(r->'rows') x
$$;
\set ADMIN '00000000-0000-0000-0000-00000000000a'
\set BM1 '00000000-0000-0000-0000-0000000000b1'
\set RF1 '00000000-0000-0000-0000-0000000000c1'
\set RF3 '00000000-0000-0000-0000-0000000000c3'
\set AC1 '00000000-0000-0000-0000-0000000000d1'
\set MM1 '00000000-0000-0000-0000-0000000000e1'
begin;
select id as zra from public.zones where code = 'ZR-A' \gset
select id as a3 from public.assets where store_code = 'RA1' and type_code = 'RE' and number = 3 \gset
select id as b3 from public.assets where store_code = 'RA2' and type_code = 'RE' and number = 3 \gset
select id as rb1 from public.assets where store_code = 'RB1' and type_code = 'RE' and number = 1 \gset
select id as ac1 from public.assets where store_code = 'RA1' and type_code = 'AC' and number = 1 \gset
select id as bm1 from public.staff where auth_user_id = :'BM1' \gset
select id as rf1 from public.staff where auth_user_id = :'RF1' \gset
update public.assets set serial_no = 'SN-ZX-77', name = 'Dairy fridge' where id = :'a3';

-- history of RA1 RE-3 (a3): faults over time (two within 30 days = a repeat), events, a repair, maintenance,
-- a weekly audit (old table) and a checklist audit (new table). RA2 RE-3 (b3) gets one fault of its own.
insert into public.asset_faults(id, fault_code, client_id, asset_id, store_code, zone_id, asset_label, type_code, description, reporter_name, reported_by,
                                status, reported_at, resolved_at, resolution_notes, assigned_to, assigned_by)
values ('f3800000-0000-4000-8000-000000000001', 'RF-T38-1', gen_random_uuid(), :'a3', 'RA1', :'zra', 'RE-3', 'RE', 'compressor noise', 'BM1', :'bm1',
        'resolved', now() - interval '90 days', now() - interval '89 days', 'fixed the fan', :'rf1', (select id from public.staff where auth_user_id = :'ADMIN')),
       ('f3800000-0000-4000-8000-000000000002', 'RF-T38-2', gen_random_uuid(), :'a3', 'RA1', :'zra', 'RE-3', 'RE', 'not cooling', 'BM1', :'bm1',
        'resolved', now() - interval '80 days', now() - interval '79 days', 'gas refill', null, null),
       ('f3800000-0000-4000-8000-000000000003', 'RF-T38-3', gen_random_uuid(), :'a3', 'RA1', :'zra', 'RE-3', 'RE', 'door seal torn', 'BM1', :'bm1',
        'open', now() - interval '2 days', null, null, null, null),
       ('f3800000-0000-4000-8000-0000000000b3', 'RF-T38-B', gen_random_uuid(), :'b3', 'RA2', :'zra', 'RE-3', 'RE', 'RA2 own fault', 'someone', null,
        'open', now() - interval '1 day', null, null, null, null);
insert into public.asset_fault_events(fault_id, kind, from_status, to_status, note, actor_name, actor_role, at)
values ('f3800000-0000-4000-8000-000000000001', 'reported', null, 'open', null, 'BM1', 'branch_manager', now() - interval '90 days'),
       ('f3800000-0000-4000-8000-000000000001', 'note', null, null, 'checked the fan, ordering a part', 'Fridge tech 1', 'refrigeration_tech', now() - interval '90 days' + interval '1 hour');
insert into public.asset_maintenance(id, client_id, asset_id, store_code, kind, fault_id, notes, performer_name, performed_at)
values ('a3800000-0000-4000-8000-000000000001', gen_random_uuid(), :'a3', 'RA1', 'corrective', 'f3800000-0000-4000-8000-000000000001', 'new fan motor', 'Fridge tech 1', now() - interval '89 days'),
       ('a3800000-0000-4000-8000-000000000002', gen_random_uuid(), :'a3', 'RA1', 'periodic', null, 'coil cleaning', 'Fridge tech 1', now() - interval '40 days');
insert into public.asset_photos(path, asset_id, record_kind, record_id) values
  ('RA1/' || :'a3' || '/t38-fault.jpg', :'a3', 'fault', 'f3800000-0000-4000-8000-000000000001'),
  ('RA1/' || :'a3' || '/t38-repair.jpg', :'a3', 'maintenance', 'a3800000-0000-4000-8000-000000000001');
insert into public.asset_audits(client_id, asset_id, store_code, zone_id, asset_label, week_start, condition, temp_reading, digital_reading, cleaning_notes,
                                performer_name, performed_at)
values (gen_random_uuid(), :'a3', 'RA1', :'zra', 'RE-3', public.cairo_today() - ((extract(dow from public.cairo_today())::int + 1) % 7) - 56,
        'ok', '4.38', '4.2', 'clean', 'Fridge tech 1', now() - interval '56 days');
insert into public.checklist_audits(client_id, audit_code, template_name_ar, template_name_en, items, asset_id, store_code, zone_id, asset_label, category, type_code,
                                    status, result, performer_name, started_at, submitted_at)
values (gen_random_uuid(), 'AU-T38-1', 'فحص', 'Check', '[]', :'a3', 'RA1', :'zra', 'RE-3', 'refrigeration', 'RE', 'submitted', 'ok', 'Fridge tech 1',
        now() - interval '10 days', now() - interval '10 days'),
       (gen_random_uuid(), 'AU-T38-D', 'مسودة', 'Draft', '[]', :'a3', 'RA1', :'zra', 'RE-3', 'refrigeration', 'RE', 'draft', null, 'Fridge tech 1',
        now() - interval '1 day', null);

-- ════ 1. search by branch code ════
select pg_temp.expect(not has_function_privilege('anon', 'public.search_equipment(jsonb)', 'execute')
                  and not has_function_privilege('anon', 'public.asset_timeline(jsonb)', 'execute')
                  and not has_function_privilege('anon', 'public.asset_overview(uuid)', 'execute'), 'anon cannot call the search or history functions');
select pg_temp.expect((select bool_and(x->>'store_code' = 'RA1') and count(*) = (select count(*) from public.assets where store_code = 'RA1')
                         from jsonb_array_elements(pg_temp.search(:'ADMIN', '{"store":"ra1","limit":100}')->'rows') x),
  'branch code (any letter case, exact): every unit of RA1 and nothing else');
select pg_temp.expect((pg_temp.search(:'ADMIN', '{"store":"ra1","limit":100}')->>'total')::int = (select count(*) from public.assets where store_code = 'RA1'),
  'the total counts every match, not only the page');
select pg_temp.expect((select bool_and(x->>'store_code' like 'RA%') and count(distinct x->>'store_code') = 2
                         from jsonb_array_elements(pg_temp.search(:'ADMIN', '{"store":"RA","limit":100}')->'rows') x),
  'a code that is no branch matches by prefix (RA → RA1, RA2)');
select pg_temp.expect((select bool_and(x ? 'store_name' and x ? 'label' and x ? 'type_code' and x ? 'active' and x ? 'open_faults' and x ? 'serial_no')
                         from jsonb_array_elements(pg_temp.search(:'ADMIN', '{"store":"RA1"}')->'rows') x),
  'a result carries branch code and name, unit label / number / serial, type and current status');

-- ════ 2. search by name or number ════
select pg_temp.expect(pg_temp.ids(pg_temp.search(:'ADMIN', '{"q":"RE-3"}')) = (select array_agg(id::text order by id::text) from public.assets where type_code = 'RE' and number = 3),
  'label RE-3 finds RE-3 of both branches');
select pg_temp.expect(pg_temp.ids(pg_temp.search(:'ADMIN', '{"q":"re 3"}')) = pg_temp.ids(pg_temp.search(:'ADMIN', '{"q":"RE-3"}')), '"re 3" finds the same as "RE-3"');
select pg_temp.expect(pg_temp.ids(pg_temp.search(:'ADMIN', '{"q":"dairy"}')) = array[:'a3'::text], 'by unit name');
select pg_temp.expect(pg_temp.ids(pg_temp.search(:'ADMIN', '{"q":"zx-77"}')) = array[:'a3'::text], 'by serial number');
select pg_temp.expect(pg_temp.ids(pg_temp.search(:'ADMIN', jsonb_build_object('q', :'a3'))) = array[:'a3'::text], 'by unit id (the QR value)');
select pg_temp.expect((select bool_and((x->>'number')::int = 1 or x->>'label' like '%1%') from jsonb_array_elements(pg_temp.search(:'ADMIN', '{"q":"1","limit":100}')->'rows') x),
  'a bare number matches unit numbers / labels');
select pg_temp.expect((select bool_and(x->>'type_code' = 'AC') and count(*) > 0 from jsonb_array_elements(pg_temp.search(:'ADMIN', '{"type":"AC","limit":100}')->'rows') x),
  'by equipment type');
select pg_temp.expect((pg_temp.search(:'ADMIN', '{"q":"%"}')->>'total')::int = 0 and (pg_temp.search(:'ADMIN', '{"q":"_"}')->>'total')::int = 0,
  'LIKE wildcards typed by the user are plain text');

-- ════ 3. branch code + name / number ════
select pg_temp.expect(pg_temp.ids(pg_temp.search(:'ADMIN', '{"store":"RA2","q":"RE-3"}')) = array[:'b3'::text], 'RA2 + RE-3 → only the RA2 unit');
select pg_temp.expect(pg_temp.ids(pg_temp.search(:'ADMIN', '{"store":"RA1","q":"RE-3","type":"RE"}')) = array[:'a3'::text], 'RA1 + RE-3 + type → only the RA1 unit');
select pg_temp.expect((pg_temp.search(:'ADMIN', '{"store":"RB1","q":"dairy"}')->>'total')::int = 0, 'branch + a name from another branch → nothing');

-- pagination of the search: pages do not overlap and cover everything
select pg_temp.expect((select count(distinct id) = (pg_temp.search(:'ADMIN', '{"limit":100}')->>'total')::int from (
    select x->>'id' id from generate_series(0, 20) o, jsonb_array_elements(pg_temp.search(:'ADMIN', jsonb_build_object('limit', 5, 'offset', o * 5))->'rows') x) q),
  'search pages of 5 cover every unit once');
select pg_temp.expect((pg_temp.search(:'ADMIN', '{"limit":100000}')->>'limit')::int = 100, 'a page is at most 100');
select pg_temp.expect(pg_temp.search(:'ADMIN', '{"active":"maybe"}')->>'error' = 'INVALID_INPUT'
                  and pg_temp.search(:'ADMIN', jsonb_build_object('q', repeat('x', 81)))->>'error' = 'INVALID_INPUT'
                  and pg_temp.search(:'ADMIN', '{"limit":"ten"}')->>'error' = 'INVALID_INPUT', 'bad input is refused');

-- ════ 6. scope: nobody finds units outside what they may see ════
select pg_temp.expect((select bool_and(x->>'store_code' = 'RA1') from jsonb_array_elements(pg_temp.search(:'BM1', '{"limit":100}')->'rows') x)
                  and (pg_temp.search(:'BM1', '{"store":"RA2"}')->>'total')::int = 0
                  and (pg_temp.search(:'BM1', '{"store":"RB1"}')->>'total')::int = 0
                  and pg_temp.ids(pg_temp.search(:'BM1', '{"q":"RE-3"}')) = array[:'a3'::text],
  'branch manager of RA1: RA1 only, even when searching RA2 / RB1 by code or a label both branches have');
select pg_temp.expect((select bool_and(x->>'category' = 'refrigeration' and x->>'store_code' in ('RA1', 'RA2')) from jsonb_array_elements(pg_temp.search(:'RF1', '{"limit":100}')->'rows') x)
                  and (pg_temp.search(:'RF1', '{"store":"RB1"}')->>'total')::int = 0 and (pg_temp.search(:'RF1', '{"type":"AC"}')->>'total')::int = 0,
  'refrigeration technician of zone A: refrigeration units of zone A only (no zone B, no AC)');
select pg_temp.expect((select bool_and(x->>'store_code' = 'RB1') from jsonb_array_elements(pg_temp.search(:'RF3', '{"limit":100}')->'rows') x)
                  and (pg_temp.search(:'RF3', '{"store":"RA1"}')->>'total')::int = 0, 'refrigeration technician of zone B: zone B only');
select pg_temp.expect((select bool_and(x->>'type_code' = 'AC') from jsonb_array_elements(pg_temp.search(:'AC1', '{"limit":100}')->'rows') x),
  'AC technician: AC units only');
select pg_temp.expect((pg_temp.search(:'MM1', '{"store":"RA2"}')->>'total')::int = 0 and (pg_temp.search(:'MM1', '{"store":"RA1"}')->>'total')::int > 0,
  'maintenance manager with a DENY on RA2: RA2 is not found');
select pg_temp.expect((pg_temp.call(:'ADMIN', 'public.search_equipment(''{}''::jsonb)')->>'total')::int = (select count(*) from public.assets), 'the admin sees every unit');
insert into auth.users values ('00000000-0000-0000-0000-0000000038ff', 'nobody38@fs.local') on conflict do nothing;
select pg_temp.expect(pg_temp.search('00000000-0000-0000-0000-0000000038ff', '{}')->>'error' = 'NOT_AUTHORIZED', 'a signed-in account without a staff row is refused');

-- ════ 4. same label, two branches: histories never mix ════
select pg_temp.expect((select bool_and(x->'data'->>'code' like 'RF-T38-_' and x->'data'->>'code' <> 'RF-T38-B')
                         from jsonb_array_elements(pg_temp.tl(:'ADMIN', jsonb_build_object('asset', :'a3', 'kinds', '["fault"]'::jsonb))->'entries') x),
  'RA1 RE-3 history has none of RA2 RE-3''s faults');
select pg_temp.expect((select bool_or(x->'data'->>'code' = 'RF-T38-B') and not bool_or(coalesce(x->'data'->>'code', '') in ('RF-T38-1', 'RF-T38-2', 'RF-T38-3', 'AU-T38-1'))
                         from jsonb_array_elements(pg_temp.tl(:'ADMIN', jsonb_build_object('asset', :'b3', 'limit', 50))->'entries') x),
  'RA2 RE-3 history has its own fault and none of RA1 RE-3''s records');

-- ════ 5. complete history: old and new records, chronological, details ════
select pg_temp.tl(:'ADMIN', jsonb_build_object('asset', :'a3', 'limit', 50)) as h \gset
select pg_temp.expect((select array_agg(x->>'kind' order by o) from jsonb_array_elements(:'h'::jsonb->'entries') with ordinality j(x, o)
                         where x->'data'->>'code' like '%T38%' or x->'data'->>'notes' = 'coil cleaning' or x->'data'->>'temp' = '4.38')
                       = array['fault', 'checklist', 'maintenance', 'audit', 'fault', 'fault']
                  and (select bool_and(at_ >= coalesce(nxt, at_)) from (select (x->>'at')::timestamptz at_, lead((x->>'at')::timestamptz) over (order by o) nxt
                         from jsonb_array_elements(:'h'::jsonb->'entries') with ordinality j(x, o)) q),
  'every record, newest first: open fault, checklist audit (new), periodic maintenance, weekly audit (old table), two older faults');
select pg_temp.expect(not exists (select 1 from jsonb_array_elements(:'h'::jsonb->'entries') x where x->'data'->>'code' = 'AU-T38-D'), 'drafts are not history');
select pg_temp.expect(not exists (select 1 from jsonb_array_elements(:'h'::jsonb->'entries') x where x->>'kind' = 'maintenance' and x->'data'->>'kind' = 'corrective'),
  'a repair is shown inside its fault, not twice');
select x as f1 from jsonb_array_elements(:'h'::jsonb->'entries') x where x->'data'->>'code' = 'RF-T38-1' \gset
select pg_temp.expect(:'f1'::jsonb->'data'->>'assigned_to' = 'Fridge tech 1' and :'f1'::jsonb->'data'->>'assigned_by' is not null
                  and :'f1'::jsonb->'data'->>'resolution_notes' = 'fixed the fan' and jsonb_array_length(:'f1'::jsonb->'data'->'events') = 2
                  and :'f1'::jsonb->'data'->'repairs'->0->>'notes' = 'new fan motor'
                  and :'f1'::jsonb->'data'->'photos'->>0 like '%t38-fault.jpg' and :'f1'::jsonb->'data'->'repairs'->0->'photos'->>0 like '%t38-repair.jpg',
  'a fault carries its technician, who assigned it, every comment, the repair, the resolution and the photos');
select pg_temp.expect((select array_agg(x->'data'->>'code' order by x->'data'->>'code') from jsonb_array_elements(pg_temp.tl(:'ADMIN', jsonb_build_object('asset', :'a3', 'fault_status', 'recurring'))->'entries') x)
                       = array['RF-T38-2'], 'recurring: the fault 10 days after the previous one');
select pg_temp.expect((select array_agg(x->'data'->>'code') from jsonb_array_elements(pg_temp.tl(:'ADMIN', jsonb_build_object('asset', :'a3', 'fault_status', 'open'))->'entries') x)
                       = array['RF-T38-3'], 'open faults only');
select pg_temp.expect((select count(*) = 2 and bool_and(x->'data'->>'status' = 'resolved') from jsonb_array_elements(pg_temp.tl(:'ADMIN', jsonb_build_object('asset', :'a3', 'fault_status', 'resolved'))->'entries') x),
  'resolved faults only');
select pg_temp.expect((pg_temp.call(:'ADMIN', format('public.asset_overview(%L)', :'a3'))->'counts') = jsonb_build_object('fault', 3, 'maintenance', 1, 'audit', (select count(*) from public.asset_audits where asset_id = :'a3'), 'checklist', 1, 'transfer', 0)
                  and (pg_temp.call(:'ADMIN', format('public.asset_overview(%L)', :'a3'))->'stats'->>'repeats_30d')::int = 1,
  'overview counts every kind and the repeats');

-- moved unit: faults recorded at the old branch stay in its history, the move is listed
update public.asset_faults set status = 'resolved', resolved_at = now(), resolution_notes = 'test close' where id = 'f3800000-0000-4000-8000-000000000003';
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select public.transfer_asset(jsonb_build_object('asset_id', :'a3', 'to_store', 'RB1', 'number', 9, 'reason', 'moved for test 38'));
reset role;
select pg_temp.tl(:'ADMIN', jsonb_build_object('asset', :'a3', 'limit', 50)) as h2 \gset
select pg_temp.expect((select count(*) filter (where x->>'kind' = 'fault') = 3 and count(*) filter (where x->>'kind' = 'transfer') = 1
                              and bool_and(x->>'kind' <> 'fault' or x->'data'->>'store_code' = 'RA1')
                         from jsonb_array_elements(:'h2'::jsonb->'entries') x),
  'after a move to RB1: all three RA1 faults are still in the unit''s history, with their branch, and the move is listed');
select pg_temp.expect(pg_temp.ids(pg_temp.search(:'ADMIN', '{"store":"RB1","q":"9"}')) @> array[:'a3'::text], 'the moved unit is found in its new branch');

-- ════ pagination of the history: no gaps, no duplicates, stable order ════
select pg_temp.tl(:'ADMIN', jsonb_build_object('asset', :'a3', 'limit', 2)) as p1 \gset
select pg_temp.tl(:'ADMIN', jsonb_build_object('asset', :'a3', 'limit', 2) || (:'p1'::jsonb->'next')) as p2 \gset
select pg_temp.tl(:'ADMIN', jsonb_build_object('asset', :'a3', 'limit', 2) || (:'p2'::jsonb->'next')) as p3 \gset
select pg_temp.tl(:'ADMIN', jsonb_build_object('asset', :'a3', 'limit', 2) || (:'p3'::jsonb->'next')) as p4 \gset
select pg_temp.expect((:'p1'::jsonb->>'has_more')::boolean and (:'p3'::jsonb->>'has_more')::boolean and not (:'p4'::jsonb->>'has_more')::boolean
                  and (select array_agg(x->>'rid' order by o) from (
                        select x, p * 10 + o o from (values (1, :'p1'::jsonb), (2, :'p2'::jsonb), (3, :'p3'::jsonb), (4, :'p4'::jsonb)) v(p, j),
                          jsonb_array_elements(j->'entries') with ordinality e(x, o)) q)
                      = (select array_agg(x->>'rid' order by o) from jsonb_array_elements(:'h2'::jsonb->'entries') with ordinality e(x, o)),
  'pages of 2 give exactly the full history in the same order');
select pg_temp.expect(pg_temp.tl(:'ADMIN', jsonb_build_object('asset', :'a3', 'before_at', now())) ->>'error' = 'INVALID_INPUT'
                  and pg_temp.tl(:'ADMIN', jsonb_build_object('asset', :'a3', 'kinds', '["issues"]'::jsonb))->>'error' = 'INVALID_INPUT'
                  and pg_temp.tl(:'ADMIN', '{"asset":"not-a-uuid"}')->>'error' = 'INVALID_INPUT'
                  and pg_temp.tl(:'ADMIN', jsonb_build_object('asset', gen_random_uuid()))->>'error' = 'ASSET_NOT_FOUND', 'bad history input is refused');

-- ════ 6. history: unauthorized users get nothing ════
select pg_temp.expect(pg_temp.tl(:'BM1', jsonb_build_object('asset', :'b3'))->>'error' = 'NOT_AUTHORIZED'
                  and pg_temp.call(:'BM1', format('public.asset_overview(%L)', :'b3'))->>'error' = 'NOT_AUTHORIZED',
  'branch manager of RA1 cannot open the history of RA2 RE-3 (same label)');
select pg_temp.expect(pg_temp.tl(:'BM1', jsonb_build_object('asset', :'a3'))->>'error' = 'NOT_AUTHORIZED',
  'nor of its own former unit once it moved to RB1');
select pg_temp.expect(pg_temp.tl(:'RF3', jsonb_build_object('asset', :'b3'))->>'error' = 'NOT_AUTHORIZED'
                  and pg_temp.tl(:'AC1', jsonb_build_object('asset', :'b3'))->>'error' = 'NOT_AUTHORIZED'
                  and pg_temp.tl(:'MM1', jsonb_build_object('asset', :'b3'))->>'error' = 'NOT_AUTHORIZED',
  'zone B technician, AC technician and the manager denied RA2 cannot open it');
select pg_temp.expect((select bool_or(x->'data'->>'code' = 'RF-T38-B') from jsonb_array_elements(pg_temp.tl(:'RF1', jsonb_build_object('asset', :'b3', 'limit', 50))->'entries') x),
  'the zone A refrigeration technician can');
select pg_temp.expect(pg_temp.tl('00000000-0000-0000-0000-0000000038ff', jsonb_build_object('asset', :'b3'))->>'error' = 'NOT_AUTHORIZED', 'no staff row: refused');

-- an admin DENY on photos applies inside the history too (the RLS rule of asset_photos)
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select public.set_staff_access(jsonb_build_object('staff_id', (select id from public.staff where auth_user_id = :'RF3'), 'reason', 'no photos for test 38',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'photos.view', 'effect', 'deny'))));
reset role;
select pg_temp.expect((select bool_and(jsonb_array_length(x->'data'->'photos') = 0) and count(*) = 3
                         from jsonb_array_elements(pg_temp.tl(:'RF3', jsonb_build_object('asset', :'a3', 'kinds', '["fault"]'::jsonb))->'entries') x),
  'zone B technician now sees the moved unit''s faults, but no photo paths while photos are denied');

-- read-only: the functions write nothing
select pg_temp.expect(provolatile = 's', 'search_equipment is declared STABLE (read-only)') from pg_proc where proname = 'search_equipment';
select pg_temp.expect(provolatile = 's', 'asset_timeline is declared STABLE (read-only)') from pg_proc where proname = 'asset_timeline';
rollback;
