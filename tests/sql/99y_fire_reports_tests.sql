-- Migration 44: fire problems reported between inspections, one issue for one defect, photos of fire issues. Rolled back.
\set ON_ERROR_STOP 1
reset role; reset request.jwt.claim.sub; reset request.jwt.claim.role;
create or replace function pg_temp.expect(ok boolean, msg text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'TEST FAILED: %', msg; end if; raise notice 'ok - %', msg; end $$;
create or replace function pg_temp.call(uid text, stmt text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claim.role', 'authenticated', false);
  execute 'set local role authenticated';
  begin execute 'select to_jsonb((' || stmt || '))' into r;
  exception when others then execute 'reset role'; return jsonb_build_object('error', split_part(sqlerrm, ':', 1)); end;
  execute 'reset role'; return r;
end $$;
create or replace function pg_temp.work(uid text, client text, kind text, h numeric, body jsonb) returns jsonb language sql as $$
  select pg_temp.call(uid, format('public.submit_work(%L::jsonb)', jsonb_build_object('client_id', client, 'kind', kind, 'offline_seconds', h * 3600, 'body', body))) $$;
create or replace function pg_temp.pic(store text, n text, uid text) returns jsonb language plpgsql as $$
begin insert into storage.objects(bucket_id, name, owner) values ('maintenance', store || '/fire/' || n || '.jpg', uid::uuid); return jsonb_build_array(store || '/fire/' || n || '.jpg'); end $$;
create or replace function pg_temp.report(uid text, store text, eq text, txt text, photos jsonb, extra jsonb default '{}') returns jsonb language sql as $$
  select pg_temp.call(uid, format('public.report_fire_issue(%L::jsonb)', jsonb_build_object('store_code', store, 'equipment', eq, 'description', txt, 'photos', photos) || extra)) $$;
-- a weekly inspection of a branch with two 6 kg extinguishers, d of them damaged; the alarm battery is weak when asked
create or replace function pg_temp.inspect(uid text, client text, d int, extra jsonb default '{}') returns jsonb language sql as $$
  select pg_temp.call(uid, format('public.submit_inspection(%L::jsonb)', jsonb_build_object('client_id', client, 'store_code', 'T44A', 'p6', jsonb_build_object('good', 2 - d, 'dmg', d, 'miss', 0),
    'co2', '{"good":0,"dmg":0,"miss":0}'::jsonb, 'fs', '{"good":0,"dmg":0,"miss":0}'::jsonb, 'hc', '{"ok":0}'::jsonb,
    'al', '{"battery":"good","detectors":"good","mcp":"good","sounders":"working"}'::jsonb, 'fp', '{"available":false}'::jsonb) || extra)) $$;
-- an inspection is accepted once a week: move this week's to an earlier week that is free, and what is open gets older
create or replace function pg_temp.older() returns void language sql as $$
  update public.inspections i set week_start = week_start - 7 * n, inspection_date = inspection_date - 7 * n from (select count(*)::int n from public.inspections where store_code = 'T44A') c
   where store_code = 'T44A' and week_start = public.week_start_of(public.cairo_today());
  update public.issues set created_at = created_at - interval '1 day' where store_code = 'T44A' $$;
\set ADMIN '00000000-0000-0000-0000-00000000000a'
\set F1 '00000000-0000-0000-0000-0000000044a1'
\set F2 '00000000-0000-0000-0000-0000000044a2'
\set BM '00000000-0000-0000-0000-0000000044a3'
\set BM2 '00000000-0000-0000-0000-0000000044a4'
\set AC '00000000-0000-0000-0000-0000000044a5'
begin;
insert into public.zones(code, name_ar, name_en) values ('ZR-T44', 'ت٤٤', 'T44') returning id as z \gset
insert into auth.users select x::uuid, x || '@fs.local' from unnest(array[:'F1', :'F2', :'BM', :'BM2', :'AC']) x;
insert into public.staff(full_name, username, role, auth_user_id) values ('T44 Fire', 't44f1', 'technician', :'F1') returning id as f1 \gset
insert into public.staff(full_name, username, role, auth_user_id) values ('T44 Other fire', 't44f2', 'technician', :'F2') returning id as f2 \gset
insert into public.stores(store_code, name, zone_id, assigned_tech_id) values ('T44A', 'T44 A', :'z', :'f1');
insert into public.stores(store_code, name, zone_id) values ('T44B', 'T44 B', :'z');
insert into public.staff(full_name, username, role, auth_user_id, branch_code) values ('T44 Branch', 't44bm', 'branch_manager', :'BM', 'T44A') returning id as bm \gset
insert into public.staff(full_name, username, role, auth_user_id, branch_code) values ('T44 Branch 2', 't44bm2', 'branch_manager', :'BM2', 'T44B') returning id as bm2 \gset
insert into public.staff(full_name, username, role, auth_user_id) values ('T44 AC', 't44ac', 'ac_tech', :'AC') returning id as ac \gset
insert into public.store_equipment(store_code, p6_qty) values ('T44A', 2) on conflict (store_code) do update set p6_qty = 2, co2_qty = 0, fs_qty = 0, hc_total = 0;

-- ════ who may report, and what is asked ════
select pg_temp.report(:'BM', 'T44A', 'p6', 'empty extinguisher', pg_temp.pic('T44A', 'a1', :'BM')) as r \gset
select :'r'::jsonb ->> 'id' as i \gset
select pg_temp.expect((select code_ok and created_by = :'bm' and status = 'open' and inspection_id is null and description = 'empty extinguisher' from (select *, issue_code like 'FIR-%' as code_ok from public.issues where id = :'i') x), 'the branch manager reports a fire problem of their branch between inspections');
select pg_temp.expect((select count(*) = 2 from public.notifications n join public.staff s on s.id = n.recipient_id where n.issue_id = :'i' and (s.id = :'f1' or s.auth_user_id = :'ADMIN')), 'the technician of the branch and the admin are told');
select pg_temp.expect(pg_temp.report(:'BM', 'T44B', 'p6', 'x', pg_temp.pic('T44B', 'a2', :'BM')) ->> 'error' = 'NOT_AUTHORIZED', 'not for another branch');
select pg_temp.expect(pg_temp.report(:'F2', 'T44A', 'p6', 'x', pg_temp.pic('T44A', 'a3', :'F2')) ->> 'error' = 'NOT_AUTHORIZED', 'nor by a technician who does not cover it');
select pg_temp.expect(pg_temp.report(:'AC', 'T44A', 'p6', 'x', pg_temp.pic('T44A', 'a4', :'AC')) ->> 'error' = 'NOT_AUTHORIZED', 'nor by an AC technician');
select pg_temp.expect(pg_temp.report(:'F1', 'T44A', 'al', 'siren is silent', pg_temp.pic('T44A', 'a5', :'F1'), '{"urgent":true}') ? 'code', 'the technician who covers the branch reports too');
select pg_temp.expect(pg_temp.report(:'BM', 'T44A', 'p6', ' ', pg_temp.pic('T44A', 'a6', :'BM')) ->> 'error' = 'DESCRIPTION_REQUIRED' and pg_temp.report(:'BM', 'T44A', 'p6', 'x', '[]') ->> 'error' = 'PHOTO_REQUIRED'
  and pg_temp.report(:'BM', 'T44A', 'zz', 'x', pg_temp.pic('T44A', 'a7', :'BM')) ->> 'error' = 'INVALID_EQUIPMENT', 'a report needs its text, a photo and a known equipment');
select pg_temp.expect(pg_temp.report(:'BM', 'T44A', 'p6', 'x', '["T44B/fire/a2.jpg"]') ->> 'error' = 'INVALID_PHOTO' and pg_temp.report(:'BM', 'T44A', 'p6', 'x', '["T44A/fire/a1.jpg"]') ->> 'error' = 'INVALID_PHOTO'
  and pg_temp.report(:'BM', 'T44A', 'p6', 'x', '["T44A/fire/none.jpg"]') ->> 'error' = 'PHOTO_NOT_UPLOADED', 'a photo of another branch, of another report or never uploaded is refused');
insert into public.staff_permissions(staff_id, permission, effect) values (:'bm2', 'faults.report', 'deny');
select pg_temp.expect(pg_temp.report(:'BM2', 'T44B', 'p6', 'x', pg_temp.pic('T44B', 'b1', :'BM2')) ->> 'error' = 'NOT_AUTHORIZED', 'a branch manager who was denied "report faults" cannot');

-- ════ the same problem again ════
select pg_temp.report(:'BM', 'T44A', 'p6', 'still empty', pg_temp.pic('T44A', 'a8', :'BM'), jsonb_build_object('issue_id', :'i', 'urgent', true)) as r \gset
select pg_temp.expect(:'r'::jsonb ->> 'id' = :'i' and :'r'::jsonb ->> 'same' = 'true' and (select seen_count = 2 and priority in ('critical', 'high') from public.issues where id = :'i')
  and (select count(*) = 1 from public.issue_events where issue_id = :'i' and note = 'still empty') and (select count(*) = 2 from public.issue_photos where issue_id = :'i'), 'the same problem is written on its open issue, with its photo, and urgent raises it');

-- ════ inspections: one issue for one defect ════
select count(*) as n0 from public.issues where store_code = 'T44A' \gset
select pg_temp.inspect(:'F1', '44000000-0000-4000-8000-0000000000a1', 1) as r \gset
select pg_temp.expect(:'r'::jsonb #>> '{issues,0,same}' = 'true' and (select count(*) = :n0 from public.issues where store_code = 'T44A') and (select seen_count = 3 from public.issues where id = :'i')
  and (select count(*) = 1 from public.issue_events where issue_id = :'i' and inspection_id = (:'r'::jsonb ->> 'id')::uuid), 'an inspection that finds it again opens no second issue (also from an app that does not ask)');
select pg_temp.expect(pg_temp.inspect(:'F1', '44000000-0000-4000-8000-0000000000a1', 1) ->> 'replayed' = 'true' and (select seen_count = 3 from public.issues where id = :'i'), 'the same inspection sent twice counts once');
select pg_temp.older();
select pg_temp.inspect(:'F1', '44000000-0000-4000-8000-0000000000a2', 1, '{"new_issues":["p6"]}') as r2 \gset
select pg_temp.expect(:'r2'::jsonb #>> '{issues,0,same}' = 'false' and (select count(*) = :n0 + 1 from public.issues where store_code = 'T44A'), 'the technician can say it is another defect');
select id as i2 from public.issues where inspection_id = (:'r2'::jsonb ->> 'id')::uuid \gset
select pg_temp.older();
select pg_temp.inspect(:'F1', '44000000-0000-4000-8000-0000000000a3', 1) as r3 \gset
select pg_temp.expect((select seen_count = 2 from public.issues where id = :'i2') and (select count(*) = :n0 + 1 from public.issues where store_code = 'T44A'), 'next week it is written on the newest open one');

-- ════ deleting the inspection that opened an issue ════
select pg_temp.call(:'ADMIN', format('public.admin_delete_inspection(%L::uuid)::text', :'r2'::jsonb ->> 'id'));
select pg_temp.expect((select seen_count = 1 and inspection_id = (:'r3'::jsonb ->> 'id')::uuid from public.issues where id = :'i2'), 'an issue a later inspection found again stays, on that inspection');
select pg_temp.call(:'ADMIN', format('public.admin_delete_inspection(%L::uuid)::text', :'r3'::jsonb ->> 'id'));
select pg_temp.expect(not exists (select 1 from public.issues where id = :'i2'), 'when no inspection found it any more it goes with the inspection, as before');
select pg_temp.expect(exists (select 1 from public.issues where id = :'i'), 'a reported problem never goes with an inspection');

-- ════ solved, then found again ════
select pg_temp.call(:'ADMIN', format('public.update_issue(%L::uuid, ''assigned'', %L::uuid, null)::text', :'i', :'f1'));
select jsonb_build_object('issue_id', :'i', 'status', 'in_progress', 'note', 'started') as body \gset
select pg_temp.work(:'F1', '44000000-0000-4000-8000-0000000000b1', 'issue', 3, :'body');
select jsonb_build_object('issue_id', :'i', 'status', 'resolved', 'note', 'refilled', 'photos', pg_temp.pic('T44A', 'r1', :'F1')) as body \gset
select pg_temp.work(:'F1', '44000000-0000-4000-8000-0000000000b2', 'issue', 1, :'body') as r \gset
select pg_temp.expect((select status = 'resolved' and resolution_notes = 'refilled' from public.issues where id = :'i') and (select count(*) = 1 from public.issue_photos where issue_id = :'i' and slot = 'repair'), 'the repair keeps its photo');
select pg_temp.work(:'F1', '44000000-0000-4000-8000-0000000000b2', 'issue', 1, :'body') as r \gset
select pg_temp.expect(:'r'::jsonb ->> 'replayed' = 'true' and (select count(*) = 1 from public.issue_photos where issue_id = :'i' and slot = 'repair'), 'sent twice it is saved once');
select pg_temp.report(:'BM', 'T44A', 'p6', 'empty again', pg_temp.pic('T44A', 'a9', :'BM'), jsonb_build_object('issue_id', :'i')) as r \gset
select pg_temp.expect(:'r'::jsonb ->> 'same' = 'false' and :'r'::jsonb ->> 'id' <> :'i', 'a problem that comes back after it was solved opens a new issue');

-- ════ reported without internet ════
select jsonb_build_object('store_code', 'T44A', 'equipment', 'fp', 'description', 'pump does not start', 'photos', pg_temp.pic('T44A', 'o1', :'BM')) as body \gset
select pg_temp.work(:'BM', '44000000-0000-4000-8000-0000000000c1', 'fire', 6, :'body') as r \gset
select pg_temp.work(:'BM', '44000000-0000-4000-8000-0000000000c1', 'fire', 8, :'body') as r2 \gset
select pg_temp.expect(:'r2'::jsonb ->> 'replayed' = 'true' and :'r'::jsonb ->> 'id' = :'r2'::jsonb ->> 'id' and (select count(*) = 1 and bool_and(abs(extract(epoch from now() - interval '6 hours' - created_at)) < 2) from public.issues where store_code = 'T44A' and equipment = 'fp'),
  'a report written without internet is saved once, with the time it was written');

-- ════ reading ════
select pg_temp.call(:'BM', 'public.fire_branch(''T44A'')') as r \gset
select pg_temp.expect((:'r'::jsonb -> 'equipment') ? 'p6' and not (:'r'::jsonb -> 'equipment') ? 'co2' and jsonb_array_length(:'r'::jsonb -> 'issues') = 4
  and exists (select 1 from jsonb_array_elements(:'r'::jsonb -> 'issues') x where x ->> 'id' = :'i' and x ->> 'status' = 'resolved' and jsonb_array_length(x -> 'photos') = 3 and x ->> 'reporter' = 'T44 Branch'), 'the branch manager follows the problems of the branch with photos and history');
select pg_temp.expect(pg_temp.call(:'BM', 'public.fire_branch(''T44B'')') ->> 'error' = 'NOT_AUTHORIZED' and pg_temp.call(:'AC', 'public.fire_branch(''T44A'')') ->> 'error' = 'NOT_AUTHORIZED', 'others do not');
select pg_temp.expect(pg_temp.call(:'BM', 'select count(*) from public.issue_photos')::int = 6 and pg_temp.call(:'AC', 'select count(*) from public.issue_photos')::int = 0 and pg_temp.call(:'BM2', 'select count(*) from public.issue_photos')::int = 0, 'photo records follow the same rule');
select pg_temp.expect(pg_temp.call(:'BM', 'public.can_view_fire_photo(''T44A/fire/a1.jpg'', '''')')::boolean and not pg_temp.call(:'AC', 'public.can_view_fire_photo(''T44A/fire/a1.jpg'', '''')')::boolean, 'and so do the files');
select pg_temp.expect(pg_temp.call(:'BM', 'public.can_upload_fire_photo(''T44A/fire/n.jpg'')')::boolean and not pg_temp.call(:'BM', 'public.can_upload_fire_photo(''T44B/fire/n.jpg'')')::boolean
  and not pg_temp.call(:'AC', 'public.can_upload_fire_photo(''T44A/fire/n.jpg'')')::boolean and not pg_temp.call(:'BM', 'public.can_upload_fire_photo(''T44A/fire/../n.jpg'')')::boolean, 'a photo goes only under the own branch');
select pg_temp.expect(pg_temp.call(:'BM', 'select count(*) from storage.objects where name in (''T44A/fire/a1.jpg'', ''T44A/fire/r1.jpg'')')::int = 2 and pg_temp.call(:'AC', 'select count(*) from storage.objects where name = ''T44A/fire/a1.jpg''')::int = 0,
  'the storage itself answers the same way');
select pg_temp.expect((select count(*) = 4 from pg_policies where schemaname = 'storage' and policyname in ('fire_photo_insert', 'fire_photo_select', 'maint_photo_delete', 'maint_photo_select')) and public.photo_in_use('T44A/fire/a1.jpg') and not public.photo_in_use('T44A/fire/a3.jpg'),
  'a photo of a saved report cannot be deleted by who uploaded it');
rollback;
