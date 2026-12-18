-- Refrigeration faults, photos (storage policies), notifications, repairs and equipment history.
-- Runs after 40_roles_zones_assets_tests.sql (uses its zones, stores, users and units).
\set ON_ERROR_STOP 1
reset role; reset request.jwt.claim.sub; reset request.jwt.claim.role;
-- this file tests the direct-close flow (Settings → fault closing: technician closes); approval flows: SQL file 99f
update public.app_settings set value = '"direct"' where key = 'fault_close_policy';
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
select id as re1 from public.assets where store_code = 'RA1' and type_code = 'RE' and number = 1 \gset
select id as re2 from public.assets where store_code = 'RA1' and type_code = 'RE' and number = 2 \gset
select id as rb1 from public.assets where store_code = 'RB1' and type_code = 'RE' and number = 1 \gset
select id as ac1 from public.assets where store_code = 'RA1' and type_code = 'AC' and number = 1 \gset
select set_config('t.re1', :'re1', false), set_config('t.re2', :'re2', false), set_config('t.rb1', :'rb1', false), set_config('t.ac1', :'ac1', false);
select pg_temp.expect((select public = false from storage.buckets where id = 'maintenance'), 'photo bucket exists and is private');

-- ── branch manager uploads photos ──
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
set role authenticated;
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA1/' || current_setting('t.re1') || '/f1.jpg'), ('maintenance', 'RA1/' || current_setting('t.re1') || '/f2.jpg'),
  ('maintenance', 'RA1/' || current_setting('t.re2') || '/g1.jpg'), ('maintenance', 'RA1/' || current_setting('t.re1') || '/orphan.jpg');
select pg_temp.expect(true, 'branch manager uploads photos for units of own branch');
select pg_temp.must_fail(format($$insert into storage.objects(bucket_id, name) values ('maintenance', 'RB1/%s/x.jpg')$$, current_setting('t.rb1')), '42501', 'upload for another branch is refused');
select pg_temp.must_fail(format($$insert into storage.objects(bucket_id, name) values ('maintenance', 'RB1/%s/x.jpg')$$, current_setting('t.re1')), '42501', 'upload path must match the unit''s branch');
select pg_temp.must_fail($$insert into storage.objects(bucket_id, name) values ('maintenance', '../etc/passwd')$$, '42501', 'malformed upload path is refused');

-- ── report validation ──
select pg_temp.must_fail(format($$select public.report_fault('{"client_id":"dddddddd-0000-4000-8000-000000000001","asset_id":"%s","description":"x","photos":[]}')$$, current_setting('t.re1')),
  'PHOTO_REQUIRED', 'a fault needs a photo');
select pg_temp.must_fail(format($$select public.report_fault('{"client_id":"dddddddd-0000-4000-8000-000000000001","asset_id":"%s","description":"  ","photos":["RA1/%s/f1.jpg"]}')$$, current_setting('t.re1'), current_setting('t.re1')),
  'DESCRIPTION_REQUIRED', 'a fault needs a comment');
select pg_temp.must_fail(format($$select public.report_fault('{"client_id":"dddddddd-0000-4000-8000-000000000001","asset_id":"%s","description":"x","photos":["RA1/%s/g1.jpg"]}')$$, current_setting('t.re1'), current_setting('t.re2')),
  'INVALID_PHOTO', 'a photo of another unit cannot be attached');
select pg_temp.must_fail(format($$select public.report_fault('{"client_id":"dddddddd-0000-4000-8000-000000000001","asset_id":"%s","description":"x","photos":["RA1/%s/never.jpg"]}')$$, current_setting('t.re1'), current_setting('t.re1')),
  'PHOTO_NOT_UPLOADED', 'a photo that was not uploaded cannot be attached');
select pg_temp.must_fail(format($$select public.report_fault('{"client_id":"dddddddd-0000-4000-8000-000000000001","asset_id":"%s","description":"x","photos":["RB1/%s/x.jpg"]}')$$, current_setting('t.rb1'), current_setting('t.rb1')),
  'NOT_AUTHORIZED', 'branch manager cannot report for another branch (IDOR)');
select pg_temp.must_fail(format($$select public.report_fault('{"client_id":"dddddddd-0000-4000-8000-000000000001","asset_id":"%s","description":"x","photos":["RA1/%s/x.jpg"]}')$$, current_setting('t.ac1'), current_setting('t.ac1')),
  'PHOTO_NOT_UPLOADED', 'AC units go through the same fault form (migration 22): only the missing photo stops this one');
select pg_temp.must_fail($$insert into public.asset_faults(fault_code, client_id, asset_id, store_code, asset_label, type_code, description, reporter_name)
  values ('X', gen_random_uuid(), current_setting('t.re1')::uuid, 'RA1', 'RE-1', 'RE', 'x', 'forged')$$, '42501', 'direct insert into faults is blocked');

-- ── valid report ──
select public.report_fault(format('{"client_id":"dddddddd-0000-4000-8000-000000000001","asset_id":"%s","description":"التلاجة مش بتبرد","photos":["RA1/%s/f1.jpg","RA1/%s/f2.jpg"]}',
  current_setting('t.re1'), current_setting('t.re1'), current_setting('t.re1'))::jsonb) as r \gset
select pg_temp.expect((:'r'::jsonb->>'code') like 'RF-%' and not (:'r'::jsonb->>'replayed')::boolean, 'fault reported with comment and two photos');
select set_config('t.f1', :'r'::jsonb->>'id', false);
select pg_temp.expect((public.report_fault(format('{"client_id":"dddddddd-0000-4000-8000-000000000001","asset_id":"%s","description":"x","photos":["RA1/%s/f1.jpg"]}',
  current_setting('t.re1'), current_setting('t.re1'))::jsonb)->>'replayed')::boolean, 'retry with the same client id returns the saved report');
select pg_temp.expect((select reporter_name = 'Branch manager A1' and store_code = 'RA1' and asset_label = 'RE-1' and status = 'open'
  and zone_id = (select id from public.zones where code = 'ZR-A') from public.asset_faults where id = current_setting('t.f1')::uuid),
  'report stores branch, zone, unit, reporter (from the login, not the client) and status open');
select pg_temp.expect((select count(*) = 2 from public.asset_photos where record_id = current_setting('t.f1')::uuid), 'both photos linked to the report');
select pg_temp.must_fail(format($$select public.update_fault('%s', 'resolved', 'done')$$, current_setting('t.f1')), 'NOT_AUTHORIZED', 'branch manager cannot change the fault status');
select pg_temp.expect((select count(*) from public.notifications) = 0, 'reporter gets no notification for own report');
reset role;
select pg_temp.expect((select count(*) from public.notifications n join public.staff s on s.id = n.recipient_id where s.legacy_code = 'RF1' and n.kind = 'fault_new'
  and n.body like '%RE-1%' and n.body like '%ZR-A%' and n.body like '%التلاجة مش بتبرد%' and n.body like '%Branch manager A1%') = 1,
  'zone technician notified with branch, zone, unit, issue and reporter');
select pg_temp.expect((select count(*) from public.notifications n join public.staff s on s.id = n.recipient_id where s.role = 'admin' and n.kind = 'fault_new') >= 1, 'administrator notified');
select pg_temp.expect((select count(*) from public.notifications n join public.staff s on s.id = n.recipient_id where s.legacy_code in ('RF2', 'RF3', 'AC1')) = 0,
  'technicians of other zones / removed / AC are not notified');

-- ── refrigeration technician of the zone ──
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
select pg_temp.expect((select count(*) from public.asset_faults) = 1 and (select count(*) from public.asset_fault_events) = 1, 'zone technician sees the report and its log');
select pg_temp.expect((select count(*) from storage.objects where bucket_id = 'maintenance' and name like 'RA1/' || current_setting('t.re1') || '/f%') = 2, 'zone technician can open the fault photos');
select pg_temp.expect((select count(*) from storage.objects where name like '%orphan%') = 0, 'an unattached upload is visible only to its uploader');
select pg_temp.expect((select count(*) from public.notifications where read_at is null) = 1, 'technician inbox shows the new fault');
select pg_temp.expect(public.mark_notifications_read(null) = 1, 'notifications can be marked read');
select pg_temp.expect((select count(*) = 0 from public.notifications where read_at is null) and (select count(*) = 1 from public.notifications), 'read notifications stay in the history');
select public.update_fault(current_setting('t.f1')::uuid, 'in_progress', 'جاري الكشف');
select pg_temp.must_fail(format($$select public.update_fault('%s', 'resolved', null)$$, current_setting('t.f1')), 'RESOLUTION_NOTES_REQUIRED', 'resolving needs repair details');
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA1/' || current_setting('t.re1') || '/repair1.jpg');
select public.add_repair(format('{"client_id":"eeeeeeee-0000-4000-8000-000000000001","fault_id":"%s","notes":"تغيير ريليه الكمبروسر","photos":["RA1/%s/repair1.jpg"]}',
  current_setting('t.f1'), current_setting('t.re1'))::jsonb) as rep \gset
select pg_temp.expect((select kind = 'corrective' and performer_name = 'Fridge tech 1' and asset_id = current_setting('t.re1')::uuid from public.asset_maintenance
  where id = (:'rep'::jsonb->>'id')::uuid), 'repair saved as corrective maintenance by the technician who did it');
select public.update_fault(current_setting('t.f1')::uuid, 'resolved', 'اتصلحت واتجربت');
select pg_temp.expect((select status = 'resolved' and resolved_by = public.current_staff_id() and resolved_at is not null from public.asset_faults where id = current_setting('t.f1')::uuid),
  'technician resolves the fault (who + when recorded)');
select pg_temp.must_fail(format($$select public.update_fault('%s', 'open', 'again')$$, current_setting('t.f1')), 'INVALID_TRANSITION', 'technician cannot reopen a resolved fault');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
set role authenticated;
select pg_temp.expect((select count(*) from public.asset_faults) = 0, 'technician of another zone does not see the fault');
select pg_temp.must_fail(format($$select public.update_fault('%s', 'in_progress', 'x')$$, current_setting('t.f1')), 'NOT_AUTHORIZED', 'technician of another zone cannot touch the fault');
select pg_temp.must_fail(format($$select public.asset_history('%s')$$, current_setting('t.re1')), 'NOT_AUTHORIZED', 'technician of another zone cannot open the unit history');
select pg_temp.expect((select count(*) from storage.objects where bucket_id = 'maintenance') = 0, 'technician of another zone cannot open the photos');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
select pg_temp.must_fail(format($$select public.update_fault('%s', 'in_progress', 'x')$$, current_setting('t.f1')), 'NOT_AUTHORIZED', 'AC technician cannot work refrigeration faults');
reset role;

-- ── reporter follows the progress ──
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
set role authenticated;
select pg_temp.expect((select count(*) from public.notifications where kind = 'fault_status') = 2, 'branch manager notified of each status change');
select pg_temp.expect((select status from public.asset_faults where id = current_setting('t.f1')::uuid) = 'resolved', 'branch manager sees the fault is resolved');
do $$ begin
  delete from storage.objects where name like '%orphan%';
  if not found then raise exception 'TEST FAILED: uploader could not remove an unattached photo'; end if; raise notice 'ok - uploader removes an unattached photo (failed submission)';
  delete from storage.objects where name like '%/f1.jpg';
  if found then raise exception 'TEST FAILED: attached photo deleted'; end if; raise notice 'ok - attached photos cannot be deleted';
end $$;
-- a second fault 0 days later = repeated fault
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA1/' || current_setting('t.re1') || '/f3.jpg');
select public.report_fault(format('{"client_id":"dddddddd-0000-4000-8000-000000000002","asset_id":"%s","description":"رجعت تفصل تاني","photos":["RA1/%s/f3.jpg"]}',
  current_setting('t.re1'), current_setting('t.re1'))::jsonb);
select public.asset_history(current_setting('t.re1')::uuid) as h \gset
reset role;
select pg_temp.expect((:'h'::jsonb->'stats'->>'faults')::int = 2 and (:'h'::jsonb->'stats'->>'open')::int = 1 and (:'h'::jsonb->'stats'->>'resolved')::int = 1
  and (:'h'::jsonb->'stats'->>'repeats_30d')::int = 1 and (:'h'::jsonb->'stats'->>'repairs')::int = 1, 'history: 2 faults, 1 open, 1 resolved, 1 repeat, 1 repair');
select pg_temp.expect(jsonb_array_length(:'h'::jsonb->'faults'->1->'events') = 3 and jsonb_array_length(:'h'::jsonb->'faults'->1->'photos') = 2
  and :'h'::jsonb->'store'->>'zone_code' = 'ZR-A' and :'h'::jsonb->'technicians' ? 'Fridge tech 1', 'history: per-fault timeline, photos, branch, zone and technicians');
select pg_temp.expect((:'h'::jsonb->'stats'->>'avg_resolution_hours') is not null, 'history: resolution time measured');

-- ── admin ──
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select public.update_fault(current_setting('t.f1')::uuid, 'open', 'رجعت تاني');
select pg_temp.expect((select status = 'open' and resolved_at is null from public.asset_faults where id = current_setting('t.f1')::uuid)
  and (select count(*) = 4 from public.asset_fault_events where fault_id = current_setting('t.f1')::uuid), 'admin reopens; the earlier resolution stays in the log');
select pg_temp.must_fail(format($$select public.admin_delete_asset('%s')$$, current_setting('t.re1')), 'HAS_HISTORY', 'a unit with history cannot be deleted');
update public.assets set store_code = 'RA2' where id = current_setting('t.re1')::uuid and false;   -- (no-op: moving is covered below)
reset role;
-- move the unit to another branch: its history follows it (with its move-log row — migration 37 refuses a bare update)
begin;
do $$ begin if to_regclass('public.asset_transfers') is not null then   -- (absent in the rollback rehearsal of migration 37)
  insert into public.asset_transfers(asset_id, from_store, to_store, from_number, to_number, reason) values (current_setting('t.re1')::uuid, 'RA1', 'RA2', 1, 9, 'test: history follows');
end if; end $$;
update public.assets set store_code = 'RA2', number = 9 where id = :'re1';
commit;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select pg_temp.expect((public.asset_history(current_setting('t.re1')::uuid)->'stats'->>'faults')::int = 2, 'history follows the unit to its new branch');
reset role;
begin;
do $$ begin if to_regclass('public.asset_transfers') is not null then   -- (absent in the rollback rehearsal of migration 37)
  insert into public.asset_transfers(asset_id, from_store, to_store, from_number, to_number, reason) values (current_setting('t.re1')::uuid, 'RA2', 'RA1', 9, 1, 'test: moved back');
end if; end $$;
update public.assets set store_code = 'RA1', number = 1 where id = :'re1';
commit;
