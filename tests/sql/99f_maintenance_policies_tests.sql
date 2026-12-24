-- Migration 27: plans (units, approval, overrides, basis, change effect), audits counting as service,
-- fault closing policy, maintenance manager scope (deny wins), branch activation.
-- Runs after 40…99e: RF1 + RF2 = refrigeration zone A (RA1, RA2), RF3 = zone B (RB1), AC1 = AC zone A, BM1 = branch RA1.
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
\set ADMIN '00000000-0000-0000-0000-00000000000a'
\set RF1 '00000000-0000-0000-0000-0000000000c1'
\set RF3 '00000000-0000-0000-0000-0000000000c3'
\set BM1 '00000000-0000-0000-0000-0000000000b1'
\set MM1 '00000000-0000-0000-0000-0000000000e1'
\set MM2 '00000000-0000-0000-0000-0000000000e2'
select id as re1 from public.assets where store_code = 'RA1' and type_code = 'RE' and number = 1 \gset
select id as re3b from public.assets where store_code = 'RA2' and type_code = 'RE' and number = 3 \gset
select id as rb1 from public.assets where store_code = 'RB1' and type_code = 'RE' and number = 1 \gset
select id as ac1 from public.assets where store_code = 'RA1' and type_code = 'AC' and number = 1 \gset
select id as za from public.zones where code = 'ZR-A' \gset
select set_config('t.re1', :'re1', false), set_config('t.re3b', :'re3b', false), set_config('t.rb1', :'rb1', false), set_config('t.ac1', :'ac1', false);
update public.app_settings set value = '"manager"' where key = 'fault_close_policy';

-- ── settings ──
select pg_temp.expect((select count(*) = 11 from public.app_settings where key in ('fault_close_policy', 'fault_close_require_photo', 'fault_close_require_before_photo',
  'pm_count_scheduled_audits', 'pm_count_spot_audits', 'pm_count_fault_audits', 'mm_can_review_audits', 'mm_can_approve_fault_close', 'mm_can_reopen_faults',
  'notify_managers_on_fault', 'notify_branch_manager_on_audit_fault')), 'the 11 new settings are installed');
select pg_temp.must_fail($$update public.app_settings set value = '"anyone"' where key = 'fault_close_policy'$$, 'INVALID_SETTING', 'an unknown closing policy is refused');
select pg_temp.must_fail($$update public.app_settings set value = '"yes"' where key = 'pm_count_spot_audits'$$, 'INVALID_SETTING', 'yes/no settings take true / false only');

-- ── a maintenance manager: refrigeration, zone A, but not branch RA2 (deny wins) ──
insert into auth.users values (:'MM1', 'mm1@fs.local'), (:'MM2', 'mm2@fs.local') on conflict do nothing;
set request.jwt.claim.role = 'service_role';
insert into public.staff(legacy_code, full_name, username, role, auth_user_id) values
  ('MM1', 'Maint manager 1', 'mm1', 'maintenance_manager', :'MM1'), ('MM2', 'Maint manager 2', 'mm2', 'maintenance_manager', :'MM2') on conflict (legacy_code) do nothing;
reset request.jwt.claim.role;
select id as mm1 from public.staff where legacy_code = 'MM1' \gset
select id as mm2 from public.staff where legacy_code = 'MM2' \gset
select set_config('t.mm1', :'mm1', false);
select pg_temp.as_user(:'ADMIN');
set role authenticated;
insert into public.manager_scopes(staff_id, kind, value, effect) values
  (:'mm1', 'discipline', 'refrigeration', 'allow'), (:'mm1', 'zone', :'za', 'allow'), (:'mm1', 'store', 'RA2', 'deny'),
  (:'mm2', 'discipline', 'refrigeration', 'allow'), (:'mm2', 'discipline', 'ac', 'allow'), (:'mm2', 'zone', '*', 'allow');
select pg_temp.must_fail(format($$insert into public.manager_scopes(staff_id, kind, value) values (%L, 'discipline', 'electrical')$$,
  (select id from public.staff where legacy_code = 'RF1')), 'ROLE_MISMATCH', 'scopes belong to maintenance managers only');
select pg_temp.must_fail(format($$insert into public.manager_scopes(staff_id, kind, value) values (%L, 'discipline', 'plumbing')$$, :'mm1'), 'INVALID_SETTING', 'unknown section refused');
reset role;
select pg_temp.as_user(:'MM1');
set role authenticated;
select pg_temp.expect((select count(*) > 0 and bool_and(store_code = 'RA1' and category = 'refrigeration') from public.assets),
  'manager sees refrigeration units of zone A only — not AC, not zone B, not the denied branch RA2');
select pg_temp.expect((select count(*) = 0 from public.assets where store_code = 'RA2'), 'deny wins: branch RA2 is hidden although zone A is allowed');
select pg_temp.expect((select count(*) = 0 from public.manager_scopes where staff_id <> current_setting('t.mm1')::uuid), 'manager reads only their own scope');
select pg_temp.must_fail(format($$insert into public.manager_scopes(staff_id, kind, value) values (%L, 'zone', '*')$$, :'mm1'), '42501', 'manager cannot widen their own scope');
select pg_temp.expect((select count(*) = 2 and bool_and(role = 'refrigeration_tech') from public.my_team()), 'my_team lists the refrigeration technicians of zone A');
update public.app_settings set value = '"direct"' where key = 'fault_close_policy';   -- RLS: no row is writable
select pg_temp.must_fail($$insert into public.staff(full_name, role) values ('x', 'admin')$$, '42501', 'manager cannot create users (or admins)');
update public.staff set role = 'admin' where auth_user_id = auth.uid();
select pg_temp.must_fail($$select public.save_maintenance_plan('{"type_code":"RE","interval_value":7,"approved":true}')$$, 'NOT_AUTHORIZED', 'manager cannot change maintenance plans');
select pg_temp.must_fail($$select public.admin_set_store_active('RA1', false, 'x')$$, 'NOT_AUTHORIZED', 'manager cannot switch branches off');
select pg_temp.must_fail($$select public.admin_reset_settings(null)$$, 'NOT_AUTHORIZED', 'manager cannot reset settings');
-- (managers may read the performance report inside their scope: migration 28, checked at the end of this file)
reset role;
select pg_temp.expect((select value = '"manager"' from public.app_settings where key = 'fault_close_policy') and
  (select role::text = 'maintenance_manager' from public.staff where legacy_code = 'MM1'), 'the manager''s write attempts changed nothing (role, settings)');

-- ── fault closing: technician asks, manager approves; returns need a reason; nobody approves their own ──
select pg_temp.as_user(:'BM1');
set role authenticated;
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA1/' || current_setting('t.re1') || '/pc1.jpg');
select public.report_fault(jsonb_build_object('client_id', 'cccccccc-0000-4000-8000-000000000001', 'asset_id', current_setting('t.re1'),
  'description', 'مش بتبرد', 'photos', jsonb_build_array('RA1/' || current_setting('t.re1') || '/pc1.jpg'))) as f \gset
select set_config('t.f', :'f'::jsonb->>'id', false);
reset role;
select pg_temp.expect((select count(*) = 1 from public.notifications where recipient_id = :'mm1'::uuid and fault_id = current_setting('t.f')::uuid and kind = 'fault_new'),
  'the manager of the zone is told about the new fault');
select pg_temp.expect((select count(*) = 1 from public.notifications where recipient_id = :'mm2'::uuid and fault_id = current_setting('t.f')::uuid), 'a manager of all zones too');
select pg_temp.as_user(:'RF1');
set role authenticated;
select public.update_fault(current_setting('t.f')::uuid, 'resolved', 'غيرت الثرموستات');
select pg_temp.expect((select status = 'pending_close' and resolved_at is null and close_requested_by = public.current_staff_id() from public.asset_faults where id = current_setting('t.f')::uuid),
  'policy "manager": the technician''s "resolved" becomes a closing request');
select pg_temp.must_fail(format($$select public.review_fault_close(%L, 'approve')$$, current_setting('t.f')), 'NOT_AUTHORIZED', 'a technician cannot approve closings');
select pg_temp.must_fail(format($$select public.update_fault(%L, 'resolved', 'again')$$, current_setting('t.f')), 'CLOSE_PENDING', 'no second request while one is pending');
select pg_temp.must_fail(format($$select public.add_repair(jsonb_build_object('client_id', gen_random_uuid(), 'fault_id', %L, 'notes', 'x'))$$, current_setting('t.f')),
  'INVALID_TRANSITION', 'no repairs while the closing is being decided');
reset role;
select pg_temp.expect((select count(*) = 1 from public.notifications where recipient_id = :'mm1'::uuid and fault_id = current_setting('t.f')::uuid and kind = 'fault_close_request'),
  'the manager in scope gets the closing request');
select pg_temp.expect((select count(*) = 0 from public.notifications n join public.staff s on s.id = n.recipient_id where s.legacy_code = 'RF3' and n.kind = 'fault_close_request'),
  'nobody outside the scope gets it');
select pg_temp.as_user(:'MM1');
set role authenticated;
select pg_temp.must_fail(format($$select public.review_fault_close(%L, 'return', ' ')$$, current_setting('t.f')), 'RETURN_REASON_REQUIRED', 'returning needs a reason');
select pg_temp.expect((public.review_fault_close(current_setting('t.f')::uuid, 'return', 'صوّر بعد التشغيل'))->>'status' = 'in_progress', 'manager returns the request with a reason');
reset role;
select pg_temp.as_user(:'RF1');
set role authenticated;
select public.update_fault(current_setting('t.f')::uuid, 'resolved', 'غيرت الثرموستات واتجربت ساعة');
reset role;
select pg_temp.as_user(:'MM1');
set role authenticated;
select pg_temp.expect((public.review_fault_close(current_setting('t.f')::uuid, 'approve', null))->>'status' = 'resolved', 'manager approves the closing');
reset role;
select pg_temp.expect((select resolved_by = (select id from public.staff where legacy_code = 'RF1') and approved_by = :'mm1'::uuid and approver_name = 'Maint manager 1'
  and resolution_notes like '%ساعة' from public.asset_faults where id = current_setting('t.f')::uuid),
  'resolved by the technician, approved by the manager, both with time');
select pg_temp.expect((select string_agg(coalesce(from_status, '') || '>' || to_status, ',' order by id) = '>open,open>pending_close,pending_close>in_progress,in_progress>pending_close,pending_close>resolved'
  from public.asset_fault_events where fault_id = current_setting('t.f')::uuid and kind in ('reported', 'status')), 'every request, return and approval stays in the fault log');
select pg_temp.expect((select count(*) = 1 from public.notifications n join public.staff s on s.id = n.recipient_id
  where s.legacy_code = 'RF1' and n.fault_id = current_setting('t.f')::uuid and n.title like 'اتعتمد%'), 'the technician hears that the closing was approved');

-- a manager outside the zone sees nothing; the admin policy leaves managers out; nobody approves their own request
select pg_temp.as_user(:'BM1');
set role authenticated;
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA1/' || current_setting('t.re1') || '/pc2.jpg');
select public.report_fault(jsonb_build_object('client_id', 'cccccccc-0000-4000-8000-000000000002', 'asset_id', current_setting('t.re1'),
  'description', 'صوت عالي', 'photos', jsonb_build_array('RA1/' || current_setting('t.re1') || '/pc2.jpg'))) as g \gset
select set_config('t.g', :'g'::jsonb->>'id', false);
reset role;
update public.app_settings set value = '"admin"' where key = 'fault_close_policy';
select pg_temp.as_user(:'RF1');
set role authenticated;
select public.update_fault(current_setting('t.g')::uuid, 'resolved', 'ربطت المروحة');
reset role;
select pg_temp.as_user(:'MM1');
set role authenticated;
select pg_temp.must_fail(format($$select public.review_fault_close(%L, 'approve')$$, current_setting('t.g')), 'NOT_AUTHORIZED', 'policy "admin": a manager cannot approve');
reset role;
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select pg_temp.expect((public.review_fault_close(current_setting('t.g')::uuid, 'approve', null))->>'status' = 'resolved', 'policy "admin": the admin approves');
reset role;

-- direct policy + photo rules
update public.app_settings set value = '"direct"' where key = 'fault_close_policy';
update public.app_settings set value = 'true' where key = 'fault_close_require_photo';
select pg_temp.as_user(:'BM1');
set role authenticated;
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA1/' || current_setting('t.re1') || '/pc3.jpg');
select public.report_fault(jsonb_build_object('client_id', 'cccccccc-0000-4000-8000-000000000003', 'asset_id', current_setting('t.re1'),
  'description', 'بتنقط', 'photos', jsonb_build_array('RA1/' || current_setting('t.re1') || '/pc3.jpg'))) as h \gset
select set_config('t.h', :'h'::jsonb->>'id', false);
reset role;
select pg_temp.as_user(:'RF1');
set role authenticated;
select pg_temp.must_fail(format($$select public.update_fault(%L, 'resolved', 'سلكت المصرف')$$, current_setting('t.h')), 'REPAIR_PHOTO_REQUIRED', 'Settings: no closing without a repair photo');
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA1/' || current_setting('t.re1') || '/rb.jpg'), ('maintenance', 'RA1/' || current_setting('t.re1') || '/ra.jpg');
select public.add_repair(jsonb_build_object('client_id', 'cccccccc-0000-4000-8000-0000000000a1', 'fault_id', current_setting('t.h'), 'notes', 'سلكت المصرف',
  'before_photos', jsonb_build_array('RA1/' || current_setting('t.re1') || '/rb.jpg'), 'photos', jsonb_build_array('RA1/' || current_setting('t.re1') || '/ra.jpg'))) is not null as rep \gset
select public.update_fault(current_setting('t.h')::uuid, 'resolved', 'سلكت المصرف');
select pg_temp.expect((select status = 'resolved' and approved_by is null from public.asset_faults where id = current_setting('t.h')::uuid), 'policy "direct": the technician closes at once');
select pg_temp.expect((select string_agg(slot, ',' order by slot) = 'before,main' from public.asset_photos p join public.asset_maintenance m on m.id = p.record_id
  where m.fault_id = current_setting('t.h')::uuid), 'repair photos before and after are kept');
reset role;
update public.app_settings set value = 'false' where key = 'fault_close_require_photo';
update public.app_settings set value = '"manager"' where key = 'fault_close_policy';

-- ── plans: not approved → no dates; units; override; next cycle; schedule ──
delete from public.maintenance_plans;   -- test 60 left plans; start clean (the app never deletes them)
insert into public.maintenance_plans(type_code, interval_days) values ('RE', 1), ('AC', 1);
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select pg_temp.expect((select bool_and(status = 'unapproved' and due_date is null) from public.maintenance_due('refrigeration') where type_code = 'RE'),
  'a plan nobody approved (like today''s 1-day values) gives no due dates — shown as "needs approval"');
select public.save_maintenance_plan('{"type_code":"RE","interval_value":2,"interval_unit":"week","approved":true}');
select pg_temp.expect((select bool_and(status <> 'unapproved' and interval_value = 2 and interval_unit = 'week') from public.maintenance_due('refrigeration') where type_code = 'RE'),
  'approved: 2 weeks');
select pg_temp.expect((select approved_by = public.current_staff_id() and approved_at is not null from public.maintenance_plans where type_code = 'RE'), 'who approved and when');
select pg_temp.expect((select due_date = (last_service at time zone 'Africa/Cairo')::date + 14 from public.maintenance_due('refrigeration') where asset_id = current_setting('t.re1')::uuid
  and last_service is not null) is not false, 'due = last service + 2 weeks (calendar)');
select public.save_maintenance_plan('{"type_code":"AC","interval_value":3,"interval_unit":"month","approved":true}');
select pg_temp.expect((select due_date = ((last_service at time zone 'Africa/Cairo')::date + interval '3 months')::date from public.maintenance_due('ac')
  where asset_id = current_setting('t.ac1')::uuid), 'months are calendar months (AC: last service + 3 months)');
select pg_temp.must_fail($$select public.save_maintenance_plan('{"type_code":"RE","interval_value":40,"interval_unit":"month","approved":true}')$$, 'INVALID_SETTING', 'limits per unit (max 36 months)');
-- an override for one unit
insert into public.asset_plan_overrides(asset_id, interval_value, interval_unit, reason) values (current_setting('t.re1')::uuid, 10, 'day', 'كمبروسر قديم');
select pg_temp.expect((select plan_source = 'asset' and interval_value = 10 and interval_unit = 'day' from public.maintenance_due('refrigeration') where asset_id = current_setting('t.re1')::uuid),
  'one unit can have its own interval');
select pg_temp.expect((select plan_source = 'type' from public.maintenance_due('refrigeration') where asset_id <> current_setting('t.re1')::uuid and type_code = 'RE' limit 1),
  'other units keep their type''s interval');
-- a change "from the next cycle": units serviced before the change keep the old interval
update public.maintenance_plans set change_effect = 'next_cycle' where type_code = 'AC';
select public.save_maintenance_plan('{"type_code":"AC","interval_value":1,"interval_unit":"month","approved":true,"change_effect":"next_cycle"}');
select pg_temp.expect((select interval_value = 3 and interval_unit = 'month' from public.maintenance_due('ac') where asset_id = current_setting('t.ac1')::uuid),
  '"from the next cycle": the serviced unit keeps 3 months until its next service');
select public.save_maintenance_plan('{"type_code":"AC","interval_value":6,"interval_unit":"week","approved":true,"change_effect":"immediate"}');
select pg_temp.expect((select interval_value = 6 and interval_unit = 'week' from public.maintenance_due('ac') where asset_id = current_setting('t.ac1')::uuid), '"immediately": the new interval applies now');
-- a fixed schedule
select public.save_maintenance_plan(jsonb_build_object('type_code', 'AC', 'interval_value', 1, 'interval_unit', 'week', 'approved', true, 'due_basis', 'schedule',
  'anchor_date', (public.cairo_today() - 21)::text));
select pg_temp.expect((select due_date > public.cairo_today() - 21 and (due_date - (public.cairo_today() - 21)) % 7 = 0 from public.maintenance_due('ac') where asset_id = current_setting('t.ac1')::uuid),
  'fixed schedule: the due date falls on the plan''s weekly slots');
reset role;
-- changing the number without approving again needs a new approval
update public.maintenance_plans set interval_value = 3 where type_code = 'RE';
select pg_temp.expect((select not approved from public.maintenance_plans where type_code = 'RE'), 'changing an approved interval without approving again sets it back to "needs approval"');
select pg_temp.expect((select count(*) >= 3 from public.audit_logs where entity = 'maintenance_plans'), 'plan changes are in the audit log (old → new, who)');
select pg_temp.as_user(:'RF1');
set role authenticated;
select pg_temp.must_fail($$insert into public.asset_plan_overrides(asset_id, interval_value, interval_unit) values (current_setting('t.re3b')::uuid, 5, 'day')$$, '42501', 'technician cannot set an override');
reset role;

-- ── audits counting as preventive service ──
update public.maintenance_plans set approved = true where type_code = 'RE';
update public.app_settings set value = '"never"' where key = 'audit_review_mode';
select id as tpl from public.audit_templates where code = 'rf_general' \gset
select pg_temp.as_user(:'RF1');
set role authenticated;
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA2/' || current_setting('t.re3b') || '/pm1.jpg'), ('maintenance', 'RA2/' || current_setting('t.re3b') || '/pm2.jpg');
select public.save_checklist_audit(jsonb_build_object('client_id', 'dddddddd-0000-4000-8000-000000000001', 'template_id', :'tpl', 'asset_id', current_setting('t.re3b'), 'submit', true,
  'answers', (select jsonb_agg(jsonb_build_object('item_id', i.id, 'value', case i.answer when 'number' then '4' else 'pass' end,
    'photos', case when i.photo = 'required' then jsonb_build_array('RA2/' || current_setting('t.re3b') || '/pm1.jpg') else '[]'::jsonb end)) from public.audit_template_items i where i.template_id = :'tpl'))) as s1 \gset
reset role;
select pg_temp.expect((select not pm_counted and pm_reason like 'not counted: spot%' from public.checklist_audits where id = (:'s1'::jsonb->>'id')::uuid),
  'a spot audit does not count as service by default, and the reason is stored');
update public.app_settings set value = 'true' where key = 'pm_count_spot_audits';
select pg_temp.as_user(:'RF1');
set role authenticated;
select public.save_checklist_audit(jsonb_build_object('client_id', 'dddddddd-0000-4000-8000-000000000002', 'template_id', :'tpl', 'asset_id', current_setting('t.re3b'), 'submit', true,
  'answers', (select jsonb_agg(jsonb_build_object('item_id', i.id, 'value', case i.answer when 'number' then '4' else 'pass' end,
    'photos', case when i.photo = 'required' then jsonb_build_array('RA2/' || current_setting('t.re3b') || '/pm2.jpg') else '[]'::jsonb end)) from public.audit_template_items i where i.template_id = :'tpl'))) as s2 \gset
select pg_temp.expect((select last_service = (select submitted_at from public.checklist_audits where id = (:'s2'::jsonb->>'id')::uuid) from public.maintenance_due('refrigeration')
  where asset_id = current_setting('t.re3b')::uuid), 'when Settings say so, the audit counts: last service moves to it');
reset role;
select pg_temp.expect((select pm_counted and pm_reason like 'counted: spot%' from public.checklist_audits where id = (:'s2'::jsonb->>'id')::uuid), 'its reason says why');
update public.checklist_audits set notes = 'x' where id = (:'s2'::jsonb->>'id')::uuid;
update public.app_settings set value = 'false' where key = 'pm_count_spot_audits';
select pg_temp.expect((select pm_counted from public.checklist_audits where id = (:'s2'::jsonb->>'id')::uuid), 'decided once: a later change of Settings does not re-decide a finished audit');
update public.app_settings set value = '"template"' where key = 'audit_review_mode';

-- ── manager reviews audits only with the capability on ──
update public.app_settings set value = 'false' where key = 'mm_can_review_audits';
select pg_temp.as_user(:'MM1');
set role authenticated;
select pg_temp.must_fail(format($$select public.review_checklist_audit(%L, 'approve')$$, (:'s1'::jsonb->>'id')), 'NOT_AUTHORIZED', 'capability off: a manager cannot review audits');
reset role;
update public.app_settings set value = 'true' where key = 'mm_can_review_audits';

-- ── branch activation ──
select pg_temp.as_user(:'RF1');
set role authenticated;
select pg_temp.must_fail($$select public.admin_set_store_active('RA2', false, 'x')$$, 'NOT_AUTHORIZED', 'technician cannot switch branches');
reset role;
select count(*) as n_assets from public.assets where store_code = 'RA2' \gset
select count(*) as n_hist from public.checklist_audits where store_code = 'RA2' \gset
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select pg_temp.must_fail($$select public.admin_set_store_active('RA2', false, ' ')$$, 'REASON_REQUIRED', 'a reason is required');
select pg_temp.expect((public.admin_set_store_active('RA2', false, 'إغلاق مؤقت للتجديد')->>'changed')::boolean, 'admin switches the branch off with a reason');
select pg_temp.expect((select count(*) = 0 from public.maintenance_due('refrigeration') where store_code = 'RA2'), 'units of an inactive branch leave the due list');
select pg_temp.expect((public.store_impact('RA2')->>'assets')::int = :n_assets, 'impact summary counts the branch''s units');
select (public.admin_set_store_active('RA2', true, 'رجع يشتغل بعد التجديد')) as act \gset
select pg_temp.expect((:'act'::jsonb->>'changed')::boolean and (:'act'::jsonb->>'active')::boolean, 'admin reactivates the same branch (no new branch)');
select pg_temp.expect((select count(*) = :n_assets from public.assets where store_code = 'RA2') and (select count(*) = :n_hist from public.checklist_audits where store_code = 'RA2'),
  'every unit and its history is still linked to the branch');
select pg_temp.expect((select count(*) > 0 from public.maintenance_due('refrigeration') where store_code = 'RA2'), 'its units are back in the due list under their plans');
reset role;
select pg_temp.expect((select count(*) = 2 from public.audit_logs where entity = 'stores' and entity_id = 'RA2' and action in ('store_activated', 'store_deactivated')
  and detail->>'reason' is not null and actor_staff is not null), 'both changes are audit-logged with who and why');

-- ── migration 28: the performance report for managers, inside their scope only ──
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select jsonb_array_length(public.tech_performance(public.cairo_today() - 30, public.cairo_today(), null)->'techs') as n_admin \gset
reset role;
select pg_temp.as_user(:'MM1');
set role authenticated;
select public.tech_performance(public.cairo_today() - 30, public.cairo_today(), null) as perf \gset
select pg_temp.expect((select bool_and(e->>'discipline' = 'refrigeration') and count(*) > 0 and count(*) < :n_admin from jsonb_array_elements(:'perf'::jsonb->'techs') e),
  'manager sees the report for their own technicians only (refrigeration, zone A) — fewer than the admin');
select pg_temp.expect((select count(*) = 0 from jsonb_array_elements(:'perf'::jsonb->'techs') e join public.staff s on s.id = (e->>'staff_id')::uuid
  where s.legacy_code in ('RF3', 'AC1')), 'technicians outside the scope (zone B, AC) are not in the manager''s report');
select pg_temp.expect((select coalesce(sum((e->>'resolved')::int), 0) = case when to_regprocedure('public.issue_assignees(uuid)') is null then (select count(distinct x.fault_id) from public.asset_fault_events x
    join public.asset_faults f on f.id = x.fault_id where x.kind = 'status' and x.to_status in ('resolved', 'pending_close') and f.store_code <> 'RA2'
    and x.at >= (public.cairo_today() - 30)::timestamp at time zone 'Africa/Cairo'
    and x.actor_id in (select (e2->>'staff_id')::uuid from jsonb_array_elements(:'perf'::jsonb->'techs') e2) and f.store_code in ('RA1'))
    else (select count(*) from public.asset_faults f
    where f.status = 'resolved' and f.resolved_at >= (public.cairo_today() - 30)::timestamp at time zone 'Africa/Cairo'
    and f.resolved_by in (select (e2->>'staff_id')::uuid from jsonb_array_elements(:'perf'::jsonb->'techs') e2) and f.store_code in ('RA1')) end
  from jsonb_array_elements(:'perf'::jsonb->'techs') e), 'figures count only work on units in scope (denied branch RA2 excluded)');
reset role;
select pg_temp.as_user(:'RF1');
set role authenticated;
select pg_temp.must_fail($$select public.tech_performance(current_date - 7, current_date, null)$$, 'NOT_AUTHORIZED', 'technicians still cannot read the report');
reset role;

-- ── migration 28: scope by specific technicians ('tech' rows) ──
select id as rf1 from public.staff where legacy_code = 'RF1' \gset
select id as rf3 from public.staff where legacy_code = 'RF3' \gset
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select pg_temp.must_fail(format($$insert into public.manager_scopes(staff_id, kind, value) values (%L, 'tech', %L)$$, :'mm1', :'mm2'), 'INVALID_SETTING', 'a tech row must name a technician');
insert into public.manager_scopes(staff_id, kind, value, effect) values (:'mm1', 'tech', :'rf1', 'deny');
reset role;
select pg_temp.as_user(:'MM1');
set role authenticated;
select pg_temp.expect((select count(*) = 1 from public.my_team()) and not exists (select 1 from public.my_team() where staff_id = :'rf1'::uuid), 'a denied technician leaves the team');
select pg_temp.expect(not exists (select 1 from jsonb_array_elements(public.tech_performance(public.cairo_today() - 30, public.cairo_today(), null)->'techs') e
  where (e->>'staff_id')::uuid = :'rf1'::uuid), 'and is not in the manager''s performance report');
select pg_temp.expect(exists (select 1 from public.assets where store_code = 'RA1'), 'technician rows do not narrow which units the manager sees');
reset role;
select pg_temp.as_user(:'ADMIN');
set role authenticated;
delete from public.manager_scopes where staff_id = :'mm1' and kind = 'tech';
insert into public.manager_scopes(staff_id, kind, value, effect) values (:'mm1', 'tech', :'rf1', 'allow'), (:'mm1', 'tech', :'rf3', 'allow');
reset role;
select pg_temp.as_user(:'MM1');
set role authenticated;
select pg_temp.expect((select array_agg(staff_id) = array[:'rf1'::uuid] from public.my_team()), 'allow rows: only the named technicians, and only inside the manager''s areas (RF3 is zone B)');
select pg_temp.must_fail(format($$insert into public.manager_scopes(staff_id, kind, value) values (%L, 'tech', %L)$$, :'mm1', :'rf3'), '42501', 'manager cannot add technicians to their own scope');
reset role;
select pg_temp.as_user(:'ADMIN');
set role authenticated;
delete from public.manager_scopes where staff_id = :'mm1' and kind = 'tech';
reset role;
