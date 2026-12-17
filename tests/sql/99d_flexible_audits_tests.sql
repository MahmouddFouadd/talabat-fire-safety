-- Migration 24: flexible checklist audits (templates, drafts, submit, review, fault from audit) and audit settings.
-- Runs after 40/50/60 (uses their zones, stores, users and units): RF1 + RF2 = zone A (RA1, RA2), RF3 = zone B (RB1),
-- AC1 = AC of zone A, BM1 = branch manager of RA1.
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

select id as re2 from public.assets where store_code = 'RA1' and type_code = 'RE' and number = 2 \gset
select id as re3b from public.assets where store_code = 'RA2' and type_code = 'RE' and number = 3 \gset
select id as rb1 from public.assets where store_code = 'RB1' and type_code = 'RE' and number = 1 \gset
select id as ac1 from public.assets where store_code = 'RA1' and type_code = 'AC' and number = 1 \gset
select id as tpl_rf from public.audit_templates where code = 'rf_general' \gset
select id as tpl_ac from public.audit_templates where code = 'ac_general' \gset
select set_config('t.re2', :'re2', false), set_config('t.re3b', :'re3b', false), set_config('t.rb1', :'rb1', false), set_config('t.ac1', :'ac1', false),
       set_config('t.tpl_rf', :'tpl_rf', false), set_config('t.tpl_ac', :'tpl_ac', false);

-- answers for every item of a template: pass_fail = 'pass', number = '4'; over = {sort: {value, note, photos}} overrides
create or replace function pg_temp.answers(tpl uuid, over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('item_id', i.id,
           'value', coalesce(over->(i.sort::text)->>'value', case i.answer when 'number' then '4' when 'pass_fail' then 'pass' when 'choice' then i.choices[1] else 'نص' end),
           'note', over->(i.sort::text)->>'note',
           'photos', coalesce(over->(i.sort::text)->'photos', case when i.photo = 'required' then jsonb_build_array(current_setting('t.ph8')) else '[]'::jsonb end))
         order by i.sort)
    from public.audit_template_items i where i.template_id = tpl
$$;
select set_config('t.ph8', 'RA1/' || :'re2' || '/ca_g1.jpg', false);

-- ── catalogue ──
select pg_temp.expect((select count(*) = 2 from public.audit_templates where code in ('rf_general', 'ac_general') and active), 'two starter templates are installed');
select pg_temp.expect((select count(*) = 8 from public.audit_template_items where template_id = :'tpl_rf'::uuid), 'refrigeration starter template has 8 items');
select pg_temp.expect((select count(*) = 0 from public.audit_template_items where min_value is not null or max_value is not null), 'starter templates invent no temperature limits');
select pg_temp.expect((select value = '"template"' from public.app_settings where key = 'audit_review_mode'), 'audit review mode defaults to per-template');

-- RF2 works zone A too (earlier files left only RF1 there)
insert into public.zone_technicians(zone_id, staff_id, discipline) select z.id, s.id, 'refrigeration' from public.zones z, public.staff s
 where z.code = 'ZR-A' and s.legacy_code = 'RF2' on conflict do nothing;

-- ── refrigeration technician of zone A ──
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
insert into storage.objects(bucket_id, name) select 'maintenance', 'RA1/' || current_setting('t.re2') || '/' || f from unnest(array['ca_g1.jpg', 'ca_f1.jpg', 'ca_g2.jpg', 'ca_g3.jpg']) f;
select pg_temp.expect((select count(*) >= 2 from public.audit_templates), 'technician can read the templates');
select pg_temp.must_fail($$insert into public.audit_templates(name_ar, name_en) values ('x', 'x')$$, '42501', 'technician cannot write templates directly');
select pg_temp.must_fail($$select public.save_audit_template('{"name_ar":"x","name_en":"x","items":[{"label_ar":"a","label_en":"a","answer":"text"}]}')$$, 'NOT_AUTHORIZED', 'technician cannot build templates');

-- a draft at any time, without a scheduled task
select public.save_checklist_audit(jsonb_build_object('client_id', 'bbbbbbbb-0000-4000-8000-000000000001', 'template_id', current_setting('t.tpl_rf'),
  'asset_id', current_setting('t.re2'), 'answers', '[]'::jsonb)) as d \gset
select set_config('t.d', :'d'::jsonb->>'id', false);
select pg_temp.expect(:'d'::jsonb->>'status' = 'draft' and :'d'::jsonb->>'code' like 'AU-%', 'technician starts an audit as a draft (code AU-…)');
select pg_temp.expect((select performer_name = 'Fridge tech 1' and zone_id = (select id from public.zones where code = 'ZR-A') and jsonb_array_length(items) = 8
  from public.checklist_audits where id = current_setting('t.d')::uuid), 'audit records the technician (from the login), the zone and a copy of the items');
select pg_temp.must_fail($$select public.save_checklist_audit(jsonb_build_object('client_id', gen_random_uuid(), 'id', current_setting('t.d'), 'submit', true,
  'answers', pg_temp.answers(current_setting('t.tpl_rf')::uuid, '{"1":{"value":""}}')))$$, 'ANSWER_REQUIRED', 'a required item must be answered before sending');
select pg_temp.must_fail($$select public.save_checklist_audit(jsonb_build_object('client_id', gen_random_uuid(), 'id', current_setting('t.d'), 'submit', true,
  'answers', pg_temp.answers(current_setting('t.tpl_rf')::uuid, '{"2":{"value":"fail"}}')))$$, 'FAIL_NOTE_REQUIRED', 'a failed item needs a note');
select pg_temp.must_fail($$select public.save_checklist_audit(jsonb_build_object('client_id', gen_random_uuid(), 'id', current_setting('t.d'), 'submit', true,
  'answers', pg_temp.answers(current_setting('t.tpl_rf')::uuid, '{"2":{"value":"fail","note":"الكاوتش مقطوع"}}')))$$, 'ITEM_PHOTO_REQUIRED', 'a failed item with "photo on fail" needs a photo');
select pg_temp.must_fail($$select public.save_checklist_audit(jsonb_build_object('client_id', gen_random_uuid(), 'id', current_setting('t.d'), 'submit', true,
  'answers', pg_temp.answers(current_setting('t.tpl_rf')::uuid, '{"8":{"photos":[]}}')))$$, 'ITEM_PHOTO_REQUIRED', 'a "photo required" item needs a photo');
select pg_temp.must_fail($$select public.save_checklist_audit(jsonb_build_object('client_id', gen_random_uuid(), 'id', current_setting('t.d'),
  'answers', pg_temp.answers(current_setting('t.tpl_rf')::uuid, '{"1":{"value":"abc"}}')))$$, 'INVALID_NUMBER', 'a reading must be a number');
select pg_temp.must_fail($$select public.save_checklist_audit(jsonb_build_object('client_id', gen_random_uuid(), 'id', current_setting('t.d'),
  'answers', pg_temp.answers(current_setting('t.tpl_rf')::uuid, '{"2":{"value":"maybe"}}')))$$, 'INVALID_ANSWER', 'pass / fail answers are checked');
select pg_temp.must_fail($$select public.save_checklist_audit(jsonb_build_object('client_id', gen_random_uuid(), 'id', current_setting('t.d'), 'submit', true, 'create_fault', true,
  'answers', pg_temp.answers(current_setting('t.tpl_rf')::uuid)))$$, 'NO_FAILED_ITEMS', 'a fault is opened only when an item failed');

-- save the draft again (continue later), then send it with one failed item and open a fault
select pg_temp.expect((public.save_checklist_audit(jsonb_build_object('client_id', 'bbbbbbbb-0000-4000-8000-000000000001', 'id', current_setting('t.d'),
  'answers', pg_temp.answers(current_setting('t.tpl_rf')::uuid, '{"1":{"value":"5.5"}}')))->>'status') = 'draft', 'the draft can be saved again and continued later');
select public.save_checklist_audit(jsonb_build_object('client_id', 'bbbbbbbb-0000-4000-8000-000000000001', 'id', current_setting('t.d'), 'submit', true, 'create_fault', true,
  'answers', pg_temp.answers(current_setting('t.tpl_rf')::uuid, jsonb_build_object('2', jsonb_build_object('value', 'fail', 'note', 'الكاوتش مقطوع',
     'photos', jsonb_build_array('RA1/' || current_setting('t.re2') || '/ca_f1.jpg')))))) as s \gset
select pg_temp.expect(:'s'::jsonb->>'status' = 'submitted' and :'s'::jsonb->>'result' = 'fault' and :'s'::jsonb->>'fault_code' like 'RF-%',
  'sent: waits for review, result "fault", a refrigeration fault was opened');
select set_config('t.f', :'s'::jsonb->>'fault_id', false);
select pg_temp.expect((public.save_checklist_audit(jsonb_build_object('client_id', 'bbbbbbbb-0000-4000-8000-000000000001', 'id', current_setting('t.d'), 'submit', true, 'create_fault', true,
  'answers', pg_temp.answers(current_setting('t.tpl_rf')::uuid)))->>'replayed')::boolean, 'sending the same audit twice is not duplicated');
select pg_temp.expect((select count(*) = 1 from public.asset_faults where source_audit_id = current_setting('t.d')::uuid), 'only one fault for the audit');
select pg_temp.must_fail($$select public.save_checklist_audit(jsonb_build_object('client_id', gen_random_uuid(), 'id', current_setting('t.d'),
  'answers', pg_temp.answers(current_setting('t.tpl_rf')::uuid)))$$, 'AUDIT_LOCKED', 'a sent audit cannot be edited');
select pg_temp.expect((select f.asset_id = current_setting('t.re2')::uuid and f.store_code = 'RA1' and f.status = 'open' and f.description like '%الكاوتش%'
  from public.asset_faults f where f.id = current_setting('t.f')::uuid), 'the fault is on the same unit and branch and names the failed item');
select pg_temp.expect((select count(*) = 2 from public.asset_photos where record_kind = 'checklist' and record_id = current_setting('t.d')::uuid),
  'the item photos are linked to the audit');
select pg_temp.expect((select string_agg(action, ',' order by id) = 'created,saved,submitted,fault_opened' from public.checklist_audit_events where audit_id = current_setting('t.d')::uuid),
  'every step is in the audit''s history');
select pg_temp.must_fail($$update public.checklist_audit_events set note = 'x'$$, '42501', 'technician cannot change the audit history');
select pg_temp.must_fail($$insert into public.checklist_audits(client_id, audit_code, template_name_ar, template_name_en, items, asset_id, store_code, asset_label, category, type_code, performer_name)
  values (gen_random_uuid(), 'X', 'x', 'x', '[]', current_setting('t.re2')::uuid, 'RA1', 'RE-2', 'refrigeration', 'RE', 'forged')$$, '42501', 'direct insert into audits is blocked');
select pg_temp.must_fail($$select public.save_checklist_audit(jsonb_build_object('client_id', gen_random_uuid(), 'template_id', current_setting('t.tpl_rf'),
  'asset_id', current_setting('t.re2'), 'answers', jsonb_build_array(jsonb_build_object('item_id', (select id from public.audit_template_items where template_id = current_setting('t.tpl_rf')::uuid and sort = 8),
  'value', 'pass', 'photos', jsonb_build_array('RA1/' || current_setting('t.re2') || '/ca_f1.jpg')))))$$, 'INVALID_PHOTO', 'a photo of another record cannot be reused');

-- scope: other zone, other section, template for another section
select pg_temp.must_fail($$select public.save_checklist_audit(jsonb_build_object('client_id', gen_random_uuid(), 'template_id', current_setting('t.tpl_rf'), 'asset_id', current_setting('t.rb1')))$$,
  'NOT_AUTHORIZED', 'technician cannot audit a unit outside their zones');
select pg_temp.must_fail($$select public.save_checklist_audit(jsonb_build_object('client_id', gen_random_uuid(), 'template_id', current_setting('t.tpl_ac'), 'asset_id', current_setting('t.ac1')))$$,
  'NOT_AUTHORIZED', 'refrigeration technician cannot audit an AC unit');
select pg_temp.must_fail($$select public.save_checklist_audit(jsonb_build_object('client_id', gen_random_uuid(), 'template_id', current_setting('t.tpl_ac'), 'asset_id', current_setting('t.re2')))$$,
  'TEMPLATE_NOT_APPLICABLE', 'an AC template cannot be used on a refrigerator');
select pg_temp.must_fail($$select public.review_checklist_audit(current_setting('t.d')::uuid, 'approve')$$, 'NOT_AUTHORIZED', 'technician cannot approve audits');
reset role;

-- ── another technician of the same zone sees the fault notification; zone B does not see the audit ──
select pg_temp.expect((select count(*) = 1 from public.notifications n join public.staff s on s.id = n.recipient_id where s.legacy_code = 'RF2' and n.fault_id = current_setting('t.f')::uuid),
  'the zone''s other refrigeration technician is notified of the fault');
select pg_temp.expect((select count(*) = 1 from public.notifications n join public.staff s on s.id = n.recipient_id where s.legacy_code = 'BM1' and n.fault_id = current_setting('t.f')::uuid),
  'the branch manager is notified of the fault found in the audit');
select pg_temp.expect((select count(*) = 0 from public.notifications n join public.staff s on s.id = n.recipient_id where s.legacy_code = 'RF1' and n.fault_id = current_setting('t.f')::uuid),
  'the technician who found it is not notified of their own fault');
select pg_temp.expect((select count(*) >= 1 from public.notifications n join public.staff s on s.id = n.recipient_id
  where s.role = 'admin' and n.kind = 'audit_review' and n.audit_id = current_setting('t.d')::uuid), 'admins are notified that the audit needs review');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
set role authenticated;
select pg_temp.expect((select count(*) = 0 from public.checklist_audits where id = current_setting('t.d')::uuid), 'a technician of another zone does not see the audit');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
set role authenticated;
select pg_temp.expect((select count(*) = 1 from public.checklist_audits where id = current_setting('t.d')::uuid), 'the branch manager sees audits of their branch');
select pg_temp.expect((select count(*) = 4 from public.checklist_audit_events where audit_id = current_setting('t.d')::uuid), 'the branch manager sees the audit''s history');
select pg_temp.must_fail($$select public.save_checklist_audit(jsonb_build_object('client_id', gen_random_uuid(), 'template_id', current_setting('t.tpl_rf'), 'asset_id', current_setting('t.re2')))$$,
  'NOT_AUTHORIZED', 'branch manager cannot perform technical audits');
reset role;

-- ── admin review: return with a reason, technician fixes and resends, admin approves ──
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select pg_temp.must_fail($$select public.review_checklist_audit(current_setting('t.d')::uuid, 'return', ' ')$$, 'RETURN_REASON_REQUIRED', 'returning needs a reason');
select pg_temp.expect((public.review_checklist_audit(current_setting('t.d')::uuid, 'return', 'صوّر الكاوتش من قريب'))->>'status' = 'returned', 'admin returns the audit with a reason');
select pg_temp.must_fail($$select public.review_checklist_audit(current_setting('t.d')::uuid, 'approve')$$, 'INVALID_TRANSITION', 'a returned audit cannot be approved before it is sent again');
reset role;
select pg_temp.expect((select count(*) = 1 from public.notifications n join public.staff s on s.id = n.recipient_id
  where s.legacy_code = 'RF1' and n.kind = 'audit_returned' and n.audit_id = current_setting('t.d')::uuid), 'the technician is notified that the audit came back');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
select pg_temp.expect((public.save_checklist_audit(jsonb_build_object('client_id', 'bbbbbbbb-0000-4000-8000-000000000002', 'id', current_setting('t.d'), 'submit', true,
  'answers', pg_temp.answers(current_setting('t.tpl_rf')::uuid, jsonb_build_object('2', jsonb_build_object('value', 'fail', 'note', 'الكاوتش مقطوع — صورة أقرب',
     'photos', jsonb_build_array('RA1/' || current_setting('t.re2') || '/ca_f1.jpg', 'RA1/' || current_setting('t.re2') || '/ca_g2.jpg')))))))->>'status' = 'submitted',
  'technician edits the returned audit and sends it again');
select pg_temp.expect((select count(*) = 1 from public.asset_faults where source_audit_id = current_setting('t.d')::uuid), 'resending does not open a second fault');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select pg_temp.expect((public.review_checklist_audit(current_setting('t.d')::uuid, 'approve', null))->>'status' = 'approved', 'admin approves the audit');
select pg_temp.expect((select reviewer_name is not null and reviewed_at is not null from public.checklist_audits where id = current_setting('t.d')::uuid), 'reviewer and time are recorded');
select pg_temp.expect((select string_agg(action, ',' order by id) = 'created,saved,submitted,fault_opened,returned,submitted,approved'
  from public.checklist_audit_events where audit_id = current_setting('t.d')::uuid), 'the full return / resend / approve path is in the history');

-- admin performs an audit and may not approve their own work (segregation of duties)
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA1/' || current_setting('t.ac1') || '/ca_a1.jpg');
select set_config('t.ph8', 'RA1/' || current_setting('t.ac1') || '/ca_a1.jpg', false);
select public.save_checklist_audit(jsonb_build_object('client_id', 'bbbbbbbb-0000-4000-8000-000000000003', 'template_id', current_setting('t.tpl_ac'),
  'asset_id', current_setting('t.ac1'), 'submit', true, 'answers', pg_temp.answers(current_setting('t.tpl_ac')::uuid))) as aa \gset
select pg_temp.expect(:'aa'::jsonb->>'status' = 'submitted' and :'aa'::jsonb->>'result' = 'ok', 'a clean audit is sent with result "ok"');
select pg_temp.must_fail(format($$select public.review_checklist_audit(%L::uuid, 'approve')$$, :'aa'::jsonb->>'id'), 'SELF_REVIEW', 'nobody approves their own audit');

-- settings: validated, admin only, reset to defaults
select pg_temp.must_fail($$update public.app_settings set value = '"sometimes"' where key = 'audit_review_mode'$$, 'INVALID_SETTING', 'an invalid review mode is refused');
select pg_temp.must_fail($$update public.app_settings set value = '0' where key = 'audit_max_photos'$$, 'INVALID_SETTING', 'photo limit must be 1–10');
select pg_temp.must_fail($$update public.app_settings set value = '"x"' where key = 'overdue_days'$$, 'INVALID_SETTING', 'existing settings are validated too');
select pg_temp.must_fail($$update public.app_settings set value = '""' where key = 'app_name_ar'$$, 'INVALID_SETTING', 'the app name cannot be empty');
update public.app_settings set value = '"never"' where key = 'audit_review_mode';
update public.app_settings set value = 'false' where key = 'audit_allow_drafts';
reset role;
select pg_temp.expect((select count(*) >= 2 from public.audit_logs where entity = 'app_settings' and entity_id in ('audit_review_mode', 'audit_allow_drafts') and actor_staff is not null), 'setting changes are in the audit log with who made them');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
update public.app_settings set value = '"always"' where key = 'audit_review_mode';   -- RLS: no row is writable for a technician
reset role;
select pg_temp.expect((select value = '"never"' from public.app_settings where key = 'audit_review_mode'), 'the technician''s attempt changed nothing');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
select pg_temp.must_fail($$select public.admin_reset_settings(null)$$, 'NOT_AUTHORIZED', 'a technician cannot reset settings');
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA1/' || current_setting('t.ac1') || '/ca_a2.jpg');
select set_config('t.ph8', 'RA1/' || current_setting('t.ac1') || '/ca_a2.jpg', false);
select pg_temp.must_fail($$select public.save_checklist_audit(jsonb_build_object('client_id', gen_random_uuid(), 'template_id', current_setting('t.tpl_ac'), 'asset_id', current_setting('t.ac1')))$$,
  'DRAFTS_DISABLED', 'with drafts switched off an audit must be sent in one go');
select public.save_checklist_audit(jsonb_build_object('client_id', 'bbbbbbbb-0000-4000-8000-000000000004', 'template_id', current_setting('t.tpl_ac'),
  'asset_id', current_setting('t.ac1'), 'submit', true, 'answers', pg_temp.answers(current_setting('t.tpl_ac')::uuid))) as ac \gset
select pg_temp.expect(:'ac'::jsonb->>'status' = 'closed', 'AC technician audits an AC unit; review mode "never" closes it at once');
select pg_temp.must_fail($$select public.save_checklist_audit(jsonb_build_object('client_id', gen_random_uuid(), 'template_id', current_setting('t.tpl_rf'), 'asset_id', current_setting('t.re2'), 'submit', true))$$,
  'NOT_AUTHORIZED', 'AC technician cannot audit a refrigerator');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
update public.app_settings set value = '"zone"' where key = 'tech_store_scope';
select pg_temp.expect(public.admin_reset_settings(array['audit_review_mode', 'audit_allow_drafts']) = 2, 'admin resets two settings');
select pg_temp.expect((select value = '"template"' from public.app_settings where key = 'audit_review_mode')
  and (select value = 'true' from public.app_settings where key = 'audit_allow_drafts'), 'admin restores audit settings to their defaults');
select pg_temp.expect((select value = '"zone"' from public.app_settings where key = 'tech_store_scope'), 'reset touches only the chosen settings');

-- templates: build, use, edit (old audits keep their copy), delete
select public.save_audit_template(jsonb_build_object('name_ar', 'فحص الغرفة', 'name_en', 'Room check', 'kind', 'custom', 'discipline', 'refrigeration',
  'type_codes', '["WC","WF"]'::jsonb, 'requires_review', false, 'items', jsonb_build_array(
    jsonb_build_object('label_ar', 'حرارة الغرفة', 'label_en', 'Room temp', 'answer', 'number', 'unit', '°C', 'min_value', -2, 'max_value', 8, 'photo', 'none'),
    jsonb_build_object('label_ar', 'حالة الباب', 'label_en', 'Door', 'answer', 'choice', 'choices', '["سليم","يحتاج ضبط","تالف"]'::jsonb, 'photo', 'none')))) as tpl2 \gset
select set_config('t.tpl2', :'tpl2', false);
select pg_temp.must_fail($$select public.save_audit_template('{"name_ar":"x","name_en":"x","items":[]}')$$, 'TEMPLATE_ITEMS_REQUIRED', 'a template needs at least one item');
select pg_temp.must_fail($$select public.save_audit_template('{"name_ar":"x","name_en":"x","discipline":"ac","type_codes":["RE"],"items":[{"label_ar":"a","label_en":"a","answer":"text"}]}')$$,
  'TEMPLATE_TYPE_MISMATCH', 'an AC template cannot be limited to refrigerator types');
select pg_temp.must_fail($$select public.save_audit_template('{"name_ar":"x","name_en":"x","items":[{"label_ar":"a","label_en":"a","answer":"choice"}]}')$$,
  '23514', 'a choice item needs its choices');
reset role;

select id as wc1 from public.assets where store_code = 'RA1' and type_code = 'WC' and number = 1 \gset
select set_config('t.wc1', :'wc1', false);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
select pg_temp.must_fail($$select public.save_checklist_audit(jsonb_build_object('client_id', gen_random_uuid(), 'template_id', current_setting('t.tpl2'), 'asset_id', current_setting('t.re2')))$$,
  'TEMPLATE_NOT_APPLICABLE', 'a template for some unit types is refused on other types');
select pg_temp.must_fail($$select public.save_checklist_audit(jsonb_build_object('client_id', gen_random_uuid(), 'template_id', current_setting('t.tpl2'), 'asset_id', current_setting('t.wc1'),
  'answers', pg_temp.answers(current_setting('t.tpl2')::uuid, '{"2":{"value":"مكسور"}}')))$$, 'INVALID_ANSWER', 'a choice must be one of the template''s choices');
select public.save_checklist_audit(jsonb_build_object('client_id', 'bbbbbbbb-0000-4000-8000-000000000005', 'template_id', current_setting('t.tpl2'), 'asset_id', current_setting('t.wc1'),
  'submit', true, 'answers', pg_temp.answers(current_setting('t.tpl2')::uuid, '{"1":{"value":"12","note":"الحرارة عالية"}}'))) as w \gset
select pg_temp.expect(:'w'::jsonb->>'result' = 'remarks' and :'w'::jsonb->>'status' = 'closed',
  'a reading outside the template''s limits counts as a remark; a template without review closes at once');
select pg_temp.expect((select (answers->0->>'fail')::boolean from public.checklist_audits where id = (:'w'::jsonb->>'id')::uuid), 'the out-of-range item is marked failed');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select public.save_audit_template(jsonb_build_object('id', current_setting('t.tpl2'), 'name_ar', 'فحص الغرفة 2', 'name_en', 'Room check 2', 'discipline', 'refrigeration',
  'items', jsonb_build_array(jsonb_build_object('label_ar', 'بند جديد', 'label_en', 'New', 'answer', 'text')))) is not null as edited \gset
select pg_temp.expect((select jsonb_array_length(items) = 2 and template_name_ar = 'فحص الغرفة' from public.checklist_audits where id = (:'w'::jsonb->>'id')::uuid),
  'editing a template does not change audits already made with it');
select pg_temp.must_fail(format($$select public.delete_audit_template(%L)$$, current_setting('t.tpl2')), 'HAS_HISTORY', 'a used template cannot be deleted (switch it off instead)');
select public.save_audit_template('{"name_ar":"مؤقت","name_en":"Temp","items":[{"label_ar":"a","label_en":"a","answer":"text"}]}') as tmp \gset
select public.delete_audit_template(:'tmp'::uuid);
select pg_temp.expect((select count(*) = 0 from public.audit_templates where id = :'tmp'::uuid), 'an unused template can be deleted');
reset role;

-- inactive branch, inactive user
update public.stores set active = false where store_code = 'RA2';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
select pg_temp.must_fail($$select public.save_checklist_audit(jsonb_build_object('client_id', gen_random_uuid(), 'template_id', current_setting('t.tpl_rf'), 'asset_id', current_setting('t.re3b')))$$,
  'STORE_NOT_FOUND', 'no new audit in an inactive branch');
reset role;
update public.stores set active = true where store_code = 'RA2';
update public.staff set active = false where legacy_code = 'RF2';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
set role authenticated;
select pg_temp.must_fail($$select public.save_checklist_audit(jsonb_build_object('client_id', gen_random_uuid(), 'template_id', current_setting('t.tpl_rf'), 'asset_id', current_setting('t.re2')))$$,
  'NOT_AUTHORIZED', 'a deactivated user cannot audit');
reset role;
update public.staff set active = true where legacy_code = 'RF2';
