-- End-to-end operating scenario, each step as the role that does it in real life, through the same RPCs the app calls:
-- admin adds a unit → technician audits it → branch manager reports a fault (photo) → technician starts and repairs
-- (before/after photos) → asks to close → admin approves → the unit's history and the technician's performance show it.
-- Runs after 99f (users RF1 / BM1 / admin, zone A with RA1). Everything is rolled back.
\set ON_ERROR_STOP 1
reset role; reset request.jwt.claim.sub; reset request.jwt.claim.role;
create or replace function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claim.role','authenticated', false); end $$;
create or replace function pg_temp.expect(ok boolean, msg text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'TEST FAILED: %', msg; end if; raise notice 'ok - %', msg; end $$;
\set ADMIN '00000000-0000-0000-0000-00000000000a'
\set RF1 '00000000-0000-0000-0000-0000000000c1'
\set BM1 '00000000-0000-0000-0000-0000000000b1'
begin;
update public.app_settings set value = '"manager"' where key = 'fault_close_policy';
update public.app_settings set value = 'false' where key = 'fault_close_require_photo';
select id as rf1 from public.staff where auth_user_id = :'RF1' \gset

-- 1. admin registers a new unit at branch RA1
select pg_temp.as_user(:'ADMIN');
set role authenticated;
insert into public.assets(store_code, type_code, number) values ('RA1', 'RE', 15) returning id as u \gset
reset role;
select set_config('t.u', :'u', false);
select pg_temp.expect((select category = 'refrigeration' and active from public.assets where id = :'u'), '1. admin adds a unit (a new RE unit at RA1)');

-- 2. the zone's refrigeration technician audits it
select id as tpl from public.audit_templates where code = 'rf_general' \gset
select pg_temp.as_user(:'RF1');
set role authenticated;
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA1/' || :'u' || '/aud.jpg');
select public.save_checklist_audit(jsonb_build_object('client_id', gen_random_uuid(), 'template_id', :'tpl', 'asset_id', :'u', 'submit', true,
  'answers', (select jsonb_agg(jsonb_build_object('item_id', i.id, 'value', case i.answer when 'number' then '4' else 'pass' end,
    'photos', case when i.photo = 'required' then jsonb_build_array('RA1/' || :'u' || '/aud.jpg') else '[]'::jsonb end)) from public.audit_template_items i where i.template_id = :'tpl'))) as a \gset
reset role;
select pg_temp.expect((select status in ('submitted', 'closed', 'approved') from public.checklist_audits where id = (:'a'::jsonb->>'id')::uuid), '2. the technician submits an audit of the unit');

-- 3. the branch manager reports a fault with a photo
select pg_temp.as_user(:'BM1');
set role authenticated;
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA1/' || :'u' || '/flt.jpg');
select public.report_fault(jsonb_build_object('client_id', gen_random_uuid(), 'asset_id', :'u', 'description', 'صوت عالي وبتفصل',
  'photos', jsonb_build_array('RA1/' || :'u' || '/flt.jpg'))) as f \gset
reset role;
select set_config('t.f', :'f'::jsonb->>'id', false);
select pg_temp.expect((select status = 'open' from public.asset_faults where id = current_setting('t.f')::uuid), '3. the branch manager reports a fault');
select pg_temp.expect(exists (select 1 from public.notifications where fault_id = current_setting('t.f')::uuid and recipient_id = :'rf1'::uuid),
  '   … and the zone technician is notified');

-- 4–6. the technician starts, repairs with before/after photos, and asks to close
select pg_temp.as_user(:'RF1');
set role authenticated;
select public.update_fault(current_setting('t.f')::uuid, 'in_progress', 'رايح الفرع');
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA1/' || :'u' || '/b.jpg'), ('maintenance', 'RA1/' || :'u' || '/a.jpg');
select public.add_repair(jsonb_build_object('client_id', gen_random_uuid(), 'fault_id', current_setting('t.f'), 'notes', 'غيرت مروحة المكثف',
  'before_photos', jsonb_build_array('RA1/' || :'u' || '/b.jpg'), 'photos', jsonb_build_array('RA1/' || :'u' || '/a.jpg'))) is not null as rep \gset
select public.update_fault(current_setting('t.f')::uuid, 'resolved', 'غيرت مروحة المكثف واتجربت');
reset role;
select pg_temp.expect((select status = 'pending_close' from public.asset_faults where id = current_setting('t.f')::uuid),
  '4–6. the technician starts, repairs (before/after photos) and asks to close');

-- 7. the admin approves
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select public.review_fault_close(current_setting('t.f')::uuid, 'approve', null) as rv \gset
reset role;
select pg_temp.expect((select status = 'resolved' and resolved_by = :'rf1'::uuid and approved_by is not null from public.asset_faults where id = current_setting('t.f')::uuid),
  '7. the admin approves; the repair is credited to the technician');
select pg_temp.expect((select count(*) >= 4 from public.asset_fault_events where fault_id = current_setting('t.f')::uuid), '   … every step is in the fault''s timeline');

-- 8. history and reports
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select public.asset_history_full(:'u')::text as h \gset
select public.tech_performance(public.cairo_today() - 1, public.cairo_today(), 'refrigeration') as p \gset
reset role;
select pg_temp.expect(:'h' like '%' || (:'f'::jsonb->>'code') || '%' and :'h' like '%غيرت مروحة المكثف%', '8. the unit''s history shows the fault and the repair');
select pg_temp.expect((select (e->>'resolved')::int >= 1 from jsonb_array_elements(:'p'::jsonb->'techs') e where (e->>'staff_id')::uuid = :'rf1'::uuid),
  '   … and the technician''s performance counts the resolution');
select pg_temp.expect((select count(*) >= 3 from public.audit_logs where entity_id in (:'u', current_setting('t.f')) or entity = 'asset_faults'),
  '   … with an audit trail');
rollback;
