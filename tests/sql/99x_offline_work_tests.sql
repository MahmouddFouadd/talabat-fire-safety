-- Migration 43: work saved without internet and sent later. Rolled back.
\set ON_ERROR_STOP 1
reset role; reset request.jwt.claim.sub; reset request.jwt.claim.role;
create or replace function pg_temp.expect(ok boolean, msg text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'TEST FAILED: %', msg; end if; raise notice 'ok - %', msg; end $$;
create or replace function pg_temp.call(uid text, stmt text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claim.role', 'authenticated', false);
  execute 'set local role authenticated';
  begin execute 'select to_jsonb(' || stmt || ')' into r;
  exception when others then execute 'reset role'; return jsonb_build_object('error', split_part(sqlerrm, ':', 1)); end;
  execute 'reset role'; return r;
end $$;
-- one piece of work, waited h hours on the phone
create or replace function pg_temp.work(uid text, client text, kind text, h numeric, body jsonb) returns jsonb language sql as $$
  select pg_temp.call(uid, format('public.submit_work(%L::jsonb)', jsonb_build_object('client_id', client, 'kind', kind, 'offline_seconds', h * 3600, 'body', body))) $$;
create or replace function pg_temp.pics(a uuid, variadic n text[]) returns jsonb language plpgsql as $$
declare r jsonb := '[]'; x text; p text;
begin
  foreach x in array n loop
    select store_code || '/' || id || '/' || x || '.jpg' into p from public.assets where id = a;
    insert into storage.objects(bucket_id, name) values ('maintenance', p); r := r || to_jsonb(p);
  end loop; return r;
end $$;
create or replace function pg_temp.near(t timestamptz, h numeric) returns boolean language sql as $$ select abs(extract(epoch from (now() - make_interval(secs => (h * 3600)::float8) - t))) < 2 $$;
\set ADMIN '00000000-0000-0000-0000-00000000000a'
\set S1 '00000000-0000-0000-0000-0000000043a1'
\set S2 '00000000-0000-0000-0000-0000000043a2'
\set AC '00000000-0000-0000-0000-0000000043a3'
\set BM '00000000-0000-0000-0000-0000000043b1'
\set F1 '00000000-0000-0000-0000-0000000043c1'
begin;
insert into auth.users select x::uuid, 't43-' || right(x, 2) || '@fs.local' from unnest(array[:'S1', :'S2', :'AC', :'BM', :'F1']) x;
insert into public.zones(code, name_ar, name_en) values ('T43', 'ز43', 'Z43') returning id as z \gset
insert into public.stores(store_code, name, zone_id) values ('T43A', 'T43 A', :'z');
insert into public.staff(full_name, username, role, auth_user_id) values ('T43 Cold 1', 't43s1', 'refrigeration_tech', :'S1') returning id as s1 \gset
insert into public.staff(full_name, username, role, auth_user_id) values ('T43 Cold 2', 't43s2', 'refrigeration_tech', :'S2') returning id as s2 \gset
insert into public.staff(full_name, username, role, auth_user_id) values ('T43 AC', 't43ac', 'ac_tech', :'AC') returning id as ac \gset
insert into public.staff(full_name, username, role, auth_user_id, branch_code) values ('T43 Branch', 't43bm', 'branch_manager', :'BM', 'T43A') returning id as bm \gset
insert into public.staff(full_name, username, role, auth_user_id) values ('T43 Fire', 't43f1', 'technician', :'F1') returning id as f1 \gset
insert into public.zone_technicians(zone_id, staff_id, discipline) values (:'z', :'s1', 'refrigeration'), (:'z', :'s2', 'refrigeration'), (:'z', :'ac', 'ac') on conflict do nothing;
insert into public.assets(store_code, category, type_code, number) values ('T43A', 'refrigeration', 'RE', 1) returning id as a \gset
insert into public.assets(store_code, category, type_code, number) select 'T43A', 'ac', code, 1 from public.asset_types where department = 'ac' and active order by code limit 1 returning id as b \gset
update public.app_settings set value = '"manager"' where key = 'fault_close_policy';
update public.app_settings set value = 'false' where key in ('fault_close_require_photo', 'fault_close_require_before_photo');

-- ════ fault report ════
select jsonb_build_object('asset_id', :'a', 'description', 'not cooling', 'photos', pg_temp.pics(:'a', 'f1')) as body \gset
select pg_temp.work(:'BM', '43000000-0000-4000-8000-000000000001', 'fault', 5, :'body') as r \gset
select :'r'::jsonb ->> 'id' as f \gset
select pg_temp.expect((:'r'::jsonb ->> 'replayed') = 'false' and (:'r'::jsonb ->> 'code') is not null, 'a fault report sent late is saved');
select pg_temp.expect((select pg_temp.near(reported_at, 5) and status = 'open' and reported_by = :'bm' from public.asset_faults where id = :'f'), 'with the time it was written, not the time it arrived');
select pg_temp.expect((select count(*) = 1 and bool_and(pg_temp.near(at, 5)) from public.asset_fault_events where fault_id = :'f'), 'its log line has the same time');
select pg_temp.expect((select count(*) > 0 and bool_and(body like '%وقت البلاغ الفعلي%') from public.notifications where fault_id = :'f'), 'and the notification says the real time');
select count(*) as told from public.notifications where fault_id = :'f' \gset
select pg_temp.work(:'BM', '43000000-0000-4000-8000-000000000001', 'fault', 9, :'body') as r2 \gset
select pg_temp.expect(:'r2'::jsonb ->> 'id' = :'f' and :'r2'::jsonb ->> 'replayed' = 'true' and :'r2'::jsonb ->> 'code' = :'r'::jsonb ->> 'code', 'the same work sent again is answered with the first result');
select pg_temp.expect((select count(*) = 1 from public.asset_faults where asset_id = :'a') and (select count(*) = :told from public.notifications where fault_id = :'f')
  and (select pg_temp.near(reported_at, 5) from public.asset_faults where id = :'f'), 'nothing is added, nobody is told twice, the time stays');
select pg_temp.expect(pg_temp.work(:'S1', '43000000-0000-4000-8000-000000000001', 'fault', 0, :'body') ->> 'error' = 'NOT_AUTHORIZED', 'another person cannot use the same id');
-- sent first by the older function (an older app, or an answer lost before the update)
select jsonb_build_object('client_id', '43000000-0000-4000-8000-000000000002', 'asset_id', :'a', 'description', 'door', 'photos', pg_temp.pics(:'a', 'f2')) as old \gset
select pg_temp.call(:'BM', format('public.report_fault(%L::jsonb)', :'old')) as r \gset
select pg_temp.work(:'BM', '43000000-0000-4000-8000-000000000002', 'fault', 6, :'old') as r2 \gset
select pg_temp.expect(:'r2'::jsonb ->> 'id' = :'r'::jsonb ->> 'id' and :'r2'::jsonb ->> 'replayed' = 'true' and (select pg_temp.near(reported_at, 0) from public.asset_faults where id = (:'r'::jsonb ->> 'id')::uuid),
  'a report the older function already saved is recognised and not changed');
select pg_temp.expect(pg_temp.work(:'BM', '43000000-0000-4000-8000-000000000003', 'fault', 1, jsonb_build_object('asset_id', :'a', 'description', 'x')) ->> 'error' = 'PHOTO_REQUIRED'
  and not exists (select 1 from public.work_receipts where client_id = '43000000-0000-4000-8000-000000000003'), 'the rules are those of the existing function, and a refusal leaves no receipt');

-- ════ note, repair, closing: once each, in order ════
select jsonb_build_object('fault_id', :'f', 'note', 'on my way') as body \gset
select pg_temp.work(:'S1', '43000000-0000-4000-8000-000000000011', 'faultnote', 4, :'body');
select pg_temp.work(:'S1', '43000000-0000-4000-8000-000000000011', 'faultnote', 4, :'body') as r \gset
select pg_temp.expect(:'r'::jsonb ->> 'replayed' = 'true' and (select count(*) = 1 and bool_and(pg_temp.near(at, 4)) from public.asset_fault_events where fault_id = :'f' and kind = 'note'), 'a note sent twice is written once, with its own time');
select pg_temp.work(:'S1', '43000000-0000-4000-8000-000000000012', 'repair', 3, jsonb_build_object('fault_id', :'f', 'asset_id', :'a', 'notes', 'new fan', 'photos', pg_temp.pics(:'a', 'r1'))) as r \gset
select pg_temp.expect((select pg_temp.near(performed_at, 3) and performed_by = :'s1' from public.asset_maintenance where id = (:'r'::jsonb ->> 'id')::uuid)
  and (select status = 'in_progress' from public.asset_faults where id = :'f'), 'a repair has the time it was done and starts the fault');
-- «start work» saved after the repair, on a screen that still said «open»
select pg_temp.work(:'S1', '43000000-0000-4000-8000-000000000016', 'faultnote', 2.5, jsonb_build_object('fault_id', :'f', 'status', 'in_progress')) as r \gset
select pg_temp.expect(:'r'::jsonb ->> 'error' is null and (select count(*) = 1 from public.asset_fault_events where fault_id = :'f' and to_status = 'in_progress'), 'starting a fault the repair already started is not an error and writes nothing');
select pg_temp.expect(pg_temp.work(:'AC', '43000000-0000-4000-8000-000000000017', 'faultnote', 2.5, jsonb_build_object('fault_id', :'f', 'status', 'in_progress')) ->> 'error' = 'NOT_AUTHORIZED', 'but only for whoever may work on it');
select pg_temp.expect(pg_temp.call(:'S2', format('public.submit_work(%L::jsonb)', jsonb_build_object('client_id', '43000000-0000-4000-8000-000000000018', 'staff_id', :'s1', 'kind', 'faultnote', 'body', jsonb_build_object('fault_id', :'f', 'note', 'mine')))) ->> 'error' = 'NOT_AUTHENTICATED'
  and not exists (select 1 from public.asset_fault_events where fault_id = :'f' and note = 'mine'), 'work is never saved under the name of whoever signed in meanwhile');
select pg_temp.work(:'S1', '43000000-0000-4000-8000-000000000013', 'faultnote', 2, jsonb_build_object('fault_id', :'f', 'status', 'resolved', 'note', 'fixed')) as r \gset
select pg_temp.expect((select status = 'pending_close' and pg_temp.near(close_requested_at, 2) and reported_at < close_requested_at from public.asset_faults where id = :'f'), 'the closing request too');
select pg_temp.work(:'S1', '43000000-0000-4000-8000-000000000013', 'faultnote', 2, jsonb_build_object('fault_id', :'f', 'status', 'resolved', 'note', 'fixed')) as r \gset
select pg_temp.expect(:'r'::jsonb ->> 'replayed' = 'true', 'asking to close twice after a lost answer is not an error');
select pg_temp.expect((select array_agg(coalesce(to_status, kind) order by at, id) = array['open', 'note', 'in_progress', 'pending_close'] from public.asset_fault_events where fault_id = :'f'), 'the log reads in the order the work was done');
-- a note older than the last line of the log
select pg_temp.work(:'S2', '43000000-0000-4000-8000-000000000014', 'faultnote', 20, jsonb_build_object('fault_id', :'f', 'note', 'late note'));
select pg_temp.expect((select note = 'late note' from public.asset_fault_events where fault_id = :'f' order by at desc, id desc limit 1), 'a late line never goes before what is already written');
select pg_temp.expect(pg_temp.work(:'S1', '43000000-0000-4000-8000-000000000015', 'repair', 1, jsonb_build_object('fault_id', :'f', 'asset_id', :'a', 'notes', 'again')) ->> 'error' = 'INVALID_TRANSITION', 'a repair after the closing request is refused as before');

-- ════ weekly check and periodic maintenance ════
create or replace function pg_temp.check_body(a uuid, n text) returns jsonb language sql as $$
  select jsonb_build_object('asset_id', a, 'condition', 'ok', 'temp_reading', '3', 'digital_reading', '3', 'cleaning_notes', 'clean',
    'temp_photos', pg_temp.pics(a, n || 't'), 'digital_photos', pg_temp.pics(a, n || 'd'), 'cleaning_photos', pg_temp.pics(a, n || 'c1', n || 'c2')) $$;
select public.week_start_of(public.cairo_today()) as wk \gset
-- last week's archive exists already, with nothing done
insert into public.weekly_snapshots(week_start, staff_id, discipline, staff_name, done, by_me, total) values (:'wk'::date - 7, :'s1', 'refrigeration', 'x', 0, 0, 1), (:'wk'::date - 7, :'s2', 'refrigeration', 'x', 0, 0, 1);
-- done one hour before this week began (only while that is at most 7 days ago: always true)
select extract(epoch from (now() - ((:'wk'::date)::timestamp at time zone 'Africa/Cairo'))) / 3600 + 1 as h \gset
select pg_temp.work(:'S1', '43000000-0000-4000-8000-000000000021', 'audit', :h, pg_temp.check_body(:'a', 'w1')) as r \gset
select case when :h <= 168 then
  pg_temp.expect((select week_start = :'wk'::date - 7 and pg_temp.near(performed_at, :h) from public.asset_audits where id = (:'r'::jsonb ->> 'id')::uuid), 'a weekly check done last week counts in last week') end;
select case when :h <= 168 then
  pg_temp.expect((select done = 1 and by_me = 1 from public.weekly_snapshots where week_start = :'wk'::date - 7 and staff_id = :'s1')
  and (select done = 1 and by_me = 0 from public.weekly_snapshots where week_start = :'wk'::date - 7 and staff_id = :'s2'), 'and in the archive of that week: for both technicians, once') end;
select pg_temp.work(:'S1', '43000000-0000-4000-8000-000000000022', 'audit', 24 * 30, pg_temp.check_body(:'a', 'w2')) as r \gset
select pg_temp.expect((select week_start = :'wk'::date and pg_temp.near(performed_at, 0) from public.asset_audits where id = (:'r'::jsonb ->> 'id')::uuid)
  and (select pg_temp.near(done_at, 24 * 30) and pg_temp.near(received_at, 0) from public.work_receipts where client_id = '43000000-0000-4000-8000-000000000022'),
  'waited more than 7 days: today''s date is used and the claimed time is kept in the receipt');
select pg_temp.work(:'AC', '43000000-0000-4000-8000-000000000023', 'periodic', 1, jsonb_build_object('asset_id', :'b', 'photos', pg_temp.pics(:'b', 'p1'))) as r \gset
select pg_temp.expect((select kind = 'periodic' and pg_temp.near(performed_at, 1) from public.asset_maintenance where id = (:'r'::jsonb ->> 'id')::uuid), 'periodic maintenance has its own time');
select pg_temp.work(:'AC', '43000000-0000-4000-8000-000000000024', 'periodic', 0.01, jsonb_build_object('asset_id', :'b', 'photos', pg_temp.pics(:'b', 'p2'))) as r \gset
select pg_temp.expect((select performed_at = now() from public.asset_maintenance where id = (:'r'::jsonb ->> 'id')::uuid), 'sent at once: the time of arrival');

-- ════ checklist with a fault ════
insert into public.audit_templates(name_ar, name_en, discipline) values ('ق43', 'T43', 'refrigeration') returning id as tpl \gset
insert into public.audit_template_items(template_id, label_ar, label_en, answer, note_on_fail) values (:'tpl', 'باب', 'Door', 'pass_fail', false) returning id as q \gset
select jsonb_build_object('asset_id', :'a', 'template_id', :'tpl', 'answers', jsonb_build_array(jsonb_build_object('item_id', :'q', 'value', 'fail')), 'create_fault', true) as body \gset
select pg_temp.work(:'S1', '43000000-0000-4000-8000-000000000031', 'checklist', 2, :'body') as r \gset
select pg_temp.expect((select pg_temp.near(submitted_at, 2) and started_at <= submitted_at and status <> 'draft' from public.checklist_audits where id = (:'r'::jsonb ->> 'id')::uuid)
  and (select pg_temp.near(reported_at, 2) from public.asset_faults where id = (:'r'::jsonb ->> 'fault_id')::uuid), 'a checklist and the fault it opened have the time it was done');
select pg_temp.work(:'S1', '43000000-0000-4000-8000-000000000031', 'checklist', 2, :'body') as r2 \gset
select pg_temp.expect(:'r2'::jsonb ->> 'fault_id' = :'r'::jsonb ->> 'fault_id' and (select count(*) = 1 from public.checklist_audits where template_id = :'tpl'), 'sent twice: one checklist, one fault');

-- ════ fire issue ════
insert into public.issues(issue_code, store_code, equipment, description, priority, status, assigned_to, created_at) values ('ISS-T43', 'T43A', 'al', 'siren', 'high', 'assigned', :'f1', now() - interval '10 hours') returning id as i \gset
select pg_temp.work(:'F1', '43000000-0000-4000-8000-000000000041', 'issue', 3, jsonb_build_object('issue_id', :'i', 'status', 'in_progress', 'note', 'started'));
select pg_temp.work(:'F1', '43000000-0000-4000-8000-000000000042', 'issue', 2, jsonb_build_object('issue_id', :'i', 'status', 'in_progress', 'note', 'ordered'));
select pg_temp.work(:'F1', '43000000-0000-4000-8000-000000000042', 'issue', 2, jsonb_build_object('issue_id', :'i', 'status', 'in_progress', 'note', 'ordered'));
select pg_temp.work(:'F1', '43000000-0000-4000-8000-000000000043', 'issue', 1, jsonb_build_object('issue_id', :'i', 'status', 'resolved', 'note', 'done'));
select pg_temp.work(:'F1', '43000000-0000-4000-8000-000000000043', 'issue', 1, jsonb_build_object('issue_id', :'i', 'status', 'resolved', 'note', 'done')) as r \gset
select pg_temp.expect(:'r'::jsonb ->> 'replayed' = 'true' and (select array_agg(note order by at, id) = array['started', 'ordered', 'done'] from public.issue_events where issue_id = :'i')
  and (select status = 'resolved' and pg_temp.near(resolved_at, 1) from public.issues where id = :'i'), 'work on a fire issue: each step once, in order, with its time');
select pg_temp.expect(pg_temp.work(:'S1', '43000000-0000-4000-8000-000000000044', 'issue', 0, jsonb_build_object('issue_id', :'i', 'status', 'resolved', 'note', 'x')) ->> 'error' = 'ISSUE_NOT_FOUND', 'somebody else''s issue stays closed to others');

-- ════ who may call and read ════
select pg_temp.expect(pg_temp.work(:'S1', '43000000-0000-4000-8000-000000000051', 'delete', 0, '{}') ->> 'error' = 'INVALID_WORK_KIND', 'an unknown kind is refused');
select pg_temp.expect(pg_temp.work('00000000-0000-0000-0000-00000000dead', '43000000-0000-4000-8000-000000000052', 'faultnote', 0, jsonb_build_object('fault_id', :'f', 'note', 'x')) ->> 'error' = 'NOT_AUTHORIZED', 'an account that is not a user is refused');
select pg_temp.expect(not has_function_privilege('anon', 'public.submit_work(jsonb)', 'execute') and not has_function_privilege('authenticated', 'public._work_done_at(text,uuid,timestamptz)', 'execute'), 'nobody calls the helper, and anonymous calls neither');
select pg_temp.expect((pg_temp.call(:'S2', '(select count(*) from public.work_receipts)'))::int = 1 and (pg_temp.call(:'ADMIN', '(select count(*) from public.work_receipts)'))::int > 5, 'a person reads only their own receipts; the admin reads all');
select pg_temp.expect(not has_table_privilege('authenticated', 'public.work_receipts', 'insert') and not has_table_privilege('authenticated', 'public.work_receipts', 'update') and not has_table_privilege('authenticated', 'public.work_receipts', 'delete'), 'receipts cannot be written by hand');
rollback;
