-- Migration 42: work-flow fixes. Rolled back.
\set ON_ERROR_STOP 1
reset role; reset request.jwt.claim.sub; reset request.jwt.claim.role;
create or replace function pg_temp.expect(ok boolean, msg text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'TEST FAILED: %', msg; end if; raise notice 'ok - %', msg; end $$;
-- runs one call as a signed-in user and returns its result, or {"error": code}
create or replace function pg_temp.call(uid text, stmt text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claim.role', 'authenticated', false);
  execute 'set local role authenticated';
  begin execute 'select to_jsonb(' || stmt || ')' into r;
  exception when others then execute 'reset role'; return jsonb_build_object('error', split_part(sqlerrm, ':', 1)); end;
  execute 'reset role'; return r;
end $$;
create or replace function pg_temp.err(uid text, stmt text) returns text language sql as $$ select pg_temp.call(uid, stmt) ->> 'error' $$;
create or replace function pg_temp.run(stmt text) returns text language plpgsql as $$
begin execute stmt; return 'ok'; exception when others then return split_part(sqlerrm, ':', 1); end $$;
create or replace function pg_temp.set(k text, v jsonb) returns void language sql as $$ update public.app_settings set value = v where key = k $$;
create or replace function pg_temp.status(f uuid) returns text language sql as $$ select status from public.asset_faults where id = f $$;
create or replace function pg_temp.told(who uuid, f uuid) returns int language sql as $$ select count(*)::int from public.notifications where recipient_id = who and fault_id = f and kind = 'fault_status' $$;
\set ADMIN '00000000-0000-0000-0000-00000000000a'
\set TECH2 '00000000-0000-0000-0000-000000000002'
\set S1 '00000000-0000-0000-0000-0000000042a1'
\set S2 '00000000-0000-0000-0000-0000000042a2'
\set S3 '00000000-0000-0000-0000-0000000042a3'
\set F1 '00000000-0000-0000-0000-0000000042b1'
\set F2 '00000000-0000-0000-0000-0000000042b2'
\set BM '00000000-0000-0000-0000-0000000042b3'
\set C1 '00000000-0000-0000-0000-0000000042c1'
\set C2 '00000000-0000-0000-0000-0000000042c2'
\set C3 '00000000-0000-0000-0000-0000000042c3'
begin;
select id as admin from public.staff where auth_user_id = :'ADMIN' \gset
insert into auth.users select x::uuid, 't42-' || right(x, 2) || '@fs.local' from unnest(array[:'S1', :'S2', :'S3', :'F1', :'F2', :'BM', :'C1', :'C2', :'C3']) x;
insert into public.zones(code, name_ar, name_en, max_refrigeration_techs) values ('T42', 'ز42', 'Z42', 1) returning id as z \gset
insert into public.zones(code, name_ar, name_en) values ('T42X', 'ز42ب', 'Z42X') returning id as zx \gset
insert into public.stores(store_code, name, zone_id) values ('T42A', 'T42 A', :'z'), ('T42B', 'T42 B', :'z'), ('T42M', 'T42 moved', :'z'), ('T42E', 'T42 empty', :'z'), ('T42X', 'T42 X', :'zx');
insert into public.staff(full_name, username, role, auth_user_id) values ('T42 Cold 1', 't42s1', 'refrigeration_tech', :'S1') returning id as s1 \gset
insert into public.staff(full_name, username, role, auth_user_id) values ('T42 Cold 2', 't42s2', 'refrigeration_tech', :'S2') returning id as s2 \gset
insert into public.staff(full_name, username, role, auth_user_id) values ('T42 Cold 3', 't42s3', 'refrigeration_tech', :'S3') returning id as s3 \gset
insert into public.staff(full_name, username, role, auth_user_id) values ('T42 Fire 1', 't42f1', 'technician', :'F1') returning id as f1 \gset
insert into public.staff(full_name, username, role, auth_user_id, zone_id) values ('T42 Fire 2', 't42f2', 'technician', :'F2', :'z') returning id as f2 \gset
insert into public.staff(full_name, username, role, auth_user_id, branch_code) values ('T42 Branch', 't42bm', 'branch_manager', :'BM', 'T42A') returning id as bm \gset
insert into public.assets(store_code, category, type_code, number) values ('T42A', 'refrigeration', 'RE', 1) returning id as a1 \gset
insert into public.assets(store_code, category, type_code, number) values ('T42A', 'refrigeration', 'RE', 7) returning id as a7 \gset
create or replace function pg_temp.fault(code text, a uuid, st text default 'open') returns uuid language sql as $$
  insert into public.asset_faults(fault_code, client_id, asset_id, store_code, zone_id, asset_label, type_code, description, status, reporter_name, resolved_at, resolution_notes)
  select code, gen_random_uuid(), x.id, x.store_code, s.zone_id, x.label, x.type_code, 'd', st, 'x', case when st = 'resolved' then now() end, 'n' from public.assets x join public.stores s using (store_code) where x.id = a returning id $$;

-- ════ 1. dashboard ════
select pg_temp.call(:'ADMIN', format('public.maint_dashboard(%L, null)', :'z')) as d0 \gset
select pg_temp.fault('T42-W', :'a1', 'pending_close') as fw \gset
select pg_temp.call(:'ADMIN', format('public.maint_dashboard(%L, null)', :'z')) as d1 \gset
select pg_temp.expect((:'d0'::jsonb #>> '{faults,pending_close}')::int = 0 and (:'d1'::jsonb #>> '{faults,pending_close}')::int = 1 and (:'d1'::jsonb #>> '{faults,open}')::int = 0,
  'dashboard: a fault waiting for closing approval is counted');
select pg_temp.expect((select sum(v::int) from jsonb_each_text(:'d1'::jsonb #> '{due,refrigeration}') as j(k, v) where k <> 'units') = 2 and :'d1'::jsonb #> '{due,refrigeration}' ? 'unapproved',
  'dashboard: every unit is in one of the due counts, "plan not approved" included');
update public.maintenance_plans set approved = false where type_code = 'RE';
select pg_temp.expect((pg_temp.call(:'ADMIN', format('public.maint_dashboard(%L, null)', :'z')) #>> '{due,refrigeration,unapproved}')::int = 2, 'two units whose plan is not approved are counted');

-- ════ 2. deleting a branch ════
insert into public.assets(store_code, category, type_code, number) values ('T42M', 'refrigeration', 'RE', 1) returning id as am \gset
select pg_temp.fault('T42-M', :'am', 'resolved') as fm \gset
select pg_temp.expect(pg_temp.err(:'ADMIN', $$public.admin_delete_store('T42M')$$) = 'HAS_ASSETS', 'a branch with units is refused as before');
select pg_temp.call(:'ADMIN', format($$public.transfer_asset(%L::jsonb)$$, jsonb_build_object('client_id', gen_random_uuid(), 'asset_id', :'am', 'to_store', 'T42B', 'reason', 'moved for the test'))) as tr \gset
select pg_temp.expect((select store_code = 'T42B' from public.assets where id = :'am'), 'the unit moved to another branch');
select pg_temp.expect(pg_temp.err(:'ADMIN', $$public.admin_delete_store('T42M')$$) = 'HAS_HISTORY', 'its old branch still has its records: refused with the clear reason, not a database error');
delete from public.asset_fault_events where fault_id = :'fm'; delete from public.asset_faults where id = :'fm';
select pg_temp.expect(pg_temp.err(:'ADMIN', $$public.admin_delete_store('T42M')$$) = 'HAS_HISTORY', 'the move alone keeps the branch too');
select pg_temp.call(:'ADMIN', $$public.admin_delete_store('T42E')$$) as x \gset
select pg_temp.expect(not exists (select 1 from public.stores where store_code = 'T42E') and exists (select 1 from public.stores where store_code = 'T42M'), 'an empty branch is still deleted');

-- ════ 3. zone technicians and deactivated people ════
insert into public.zone_technicians(zone_id, staff_id, discipline) values (:'z', :'s1', 'refrigeration');
select pg_temp.expect(pg_temp.run(format($$insert into public.zone_technicians(zone_id, staff_id, discipline) values (%L, %L, 'refrigeration')$$, :'z', :'s2')) = 'ZONE_TECH_LIMIT', 'the zone is full (limit 1)');
update public.staff set active = false where id = :'s1';
select pg_temp.expect(pg_temp.run(format($$insert into public.zone_technicians(zone_id, staff_id, discipline) values (%L, %L, 'refrigeration')$$, :'z', :'s2')) = 'ok', 'a deactivated technician takes no place');
select pg_temp.expect(pg_temp.run(format('update public.staff set active = true where id = %L', :'s1')) = 'ZONE_TECH_LIMIT', 'coming back is refused while the place is taken');
select pg_temp.expect(pg_temp.run(format('update public.zones set max_refrigeration_techs = 2 where id = %L', :'z')) = 'ok' and pg_temp.run(format('update public.staff set active = true where id = %L', :'s1')) = 'ok', 'and allowed when there is a place');
select pg_temp.expect(pg_temp.run(format('update public.zones set max_refrigeration_techs = 1 where id = %L', :'z')) <> 'ok', 'the limit cannot go below the active technicians');
update public.staff set active = false where id = :'s1';
select pg_temp.expect(pg_temp.run(format('update public.zones set max_refrigeration_techs = 1 where id = %L', :'z')) = 'ok', 'a deactivated one does not hold the limit up');
select pg_temp.expect((select o = '["T42 Cold 2"]'::jsonb from (select pg_temp.call(:'ADMIN', format('public.asset_overview(%L)', :'a1')) -> 'technicians' o) x), 'the unit page names the active technician only');

-- ════ 4. one mobile number, one active person ════
update public.staff set phone = '01099942001' where id = :'s1';
select pg_temp.expect(pg_temp.run(format($$update public.staff set phone = '01099942001' where id = %L$$, :'s3')) = 'ok', 'the number of a deactivated person can be given to someone else');
update public.zones set max_refrigeration_techs = 2 where id = :'z';
select pg_temp.expect(pg_temp.run(format('update public.staff set active = true where id = %L', :'s1')) = 'PHONE_TAKEN', 'activating the old owner is refused: two people could not sign in with one number');
update public.staff set phone = '01099942003' where id = :'s3';
select pg_temp.expect(pg_temp.run(format('update public.staff set active = true where id = %L', :'s1')) = 'ok', 'and works once the number is free');
select pg_temp.expect(pg_temp.run(format($$update public.staff set full_name = 'T42 Cold one' where id = %L$$, :'s1')) = 'ok', 'other edits are not affected');

-- ════ 5. who a fire issue can be given to ════
insert into public.issues(issue_code, store_code, equipment, description, priority) values ('ISS-T42', 'T42A', 'al', 'x', 'high') returning id as i1 \gset
select pg_temp.expect(pg_temp.err(:'ADMIN', format($$public.update_issue(%L, 'assigned', %L)$$, :'i1', :'s1')) = 'ASSIGNEE_NOT_ELIGIBLE', 'a refrigeration technician is refused');
select pg_temp.expect(pg_temp.err(:'ADMIN', format($$public.update_issue(%L, 'assigned', %L)$$, :'i1', :'bm')) = 'ASSIGNEE_NOT_ELIGIBLE', 'a branch manager too');
select pg_temp.expect(pg_temp.err(:'ADMIN', format($$public.update_issue(%L, 'assigned', %L)$$, :'i1', :'f2')) is null, 'a fire technician is accepted');
select pg_temp.expect((select assigned_to = :'f2' from public.issues where id = :'i1'), 'and has the issue');
update public.staff set active = false where id = :'f2';
select pg_temp.expect(pg_temp.err(:'ADMIN', format($$public.update_issue(%L, 'in_progress', %L)$$, :'i1', :'f2')) is null, 'an issue whose assignee left can still be moved on');
select pg_temp.expect(pg_temp.err(:'ADMIN', format($$public.update_issue(%L, 'assigned', %L)$$, :'i1', :'admin')) is null and pg_temp.err(:'ADMIN', format($$public.update_issue(%L, 'assigned', %L)$$, :'i1', :'f2')) = 'ASSIGNEE_NOT_ELIGIBLE', 'a deactivated person is not a new assignee');
update public.staff set active = true where id = :'f2';
select pg_temp.call(:'ADMIN', format($$array(select jsonb_build_object('id', staff_id, 'role', role, 'covers', covers) from public.issue_assignees(%L))$$, :'i1')) as l \gset
select pg_temp.expect((select bool_and(x ->> 'role' in ('admin', 'technician')) from jsonb_array_elements(:'l') x)
  and :'l'::jsonb @> jsonb_build_array(jsonb_build_object('id', :'f2', 'covers', true), jsonb_build_object('id', :'f1', 'covers', false), jsonb_build_object('id', :'admin', 'covers', true)), 'the list: admins and fire technicians, with who covers the branch');
select pg_temp.expect(pg_temp.err(:'F1', format('array(select staff_id from public.issue_assignees(%L))', :'i1')) = 'NOT_AUTHORIZED', 'only the admin reads the list');

-- ════ 6. reopening ════
select pg_temp.set('fault_close_policy', '"direct"'), pg_temp.set('fault_close_require_photo', 'false'), pg_temp.set('fault_close_require_before_photo', 'false');
select pg_temp.fault('T42-R', :'a1') as fr \gset
select pg_temp.expect(pg_temp.err(:'S1', format($$public.update_fault(%L, 'resolved', 'done')$$, :'fr')) is null and pg_temp.status(:'fr') = 'resolved', 'the technician solved it');
delete from public.notifications where fault_id = :'fr';
select pg_temp.call(:'ADMIN', format($$public.update_fault(%L, 'open', 'came back')$$, :'fr')) as x \gset
select pg_temp.expect(pg_temp.told(:'s1', :'fr') = 1 and pg_temp.told(:'s2', :'fr') = 1 and pg_temp.told(:'s3', :'fr') = 0, 'reopened with nobody assigned: whoever solved it and the zone''s technicians hear, others do not');
update public.asset_faults set assigned_to = :'s3', status = 'resolved', resolved_by = :'s1', resolved_at = now(), resolution_notes = 'n' where id = :'fr'; delete from public.notifications where fault_id = :'fr';
select pg_temp.call(:'ADMIN', format($$public.update_fault(%L, 'open', 'came back')$$, :'fr')) as x \gset
select pg_temp.expect(pg_temp.told(:'s3', :'fr') = 1 and pg_temp.told(:'s1', :'fr') = 1 and pg_temp.told(:'s2', :'fr') = 0, 'reopened with an assignee: the assignee and whoever solved it');

-- roles made in the permissions screen: «reopen» only, «record a repair» only, and «update» only
insert into public.access_roles(code, name_ar, name_en) values ('t42_' || right(gen_random_uuid()::text, 6), 'ر42أ', 'R42a') returning id as r1 \gset
insert into public.access_roles(code, name_ar, name_en) values ('t42_' || right(gen_random_uuid()::text, 6), 'ر42ب', 'R42b') returning id as r2 \gset
insert into public.role_permissions(role_id, permission) values (:'r1', 'faults.view'), (:'r1', 'faults.reopen'), (:'r2', 'faults.view'), (:'r2', 'faults.repair'), (:'r2', 'equipment.view');
insert into public.role_scopes(role_id, kind, value) select r::uuid, k, v from unnest(array[:'r1', :'r2']) r, (values ('dept', 'refrigeration'), ('zone', :'z')) s(k, v);
insert into public.staff(full_name, username, role, auth_user_id) values ('T42 Reopen', 't42c1', 'custom', :'C1') returning id as c1 \gset
insert into public.staff(full_name, username, role, auth_user_id) values ('T42 Repair', 't42c2', 'custom', :'C2') returning id as c2 \gset
insert into public.staff_roles(staff_id, role_id) values (:'c1', :'r1'), (:'c2', :'r2');
insert into public.assets(store_code, category, type_code, number) values ('T42X', 'refrigeration', 'RE', 1) returning id as ax \gset
select pg_temp.fault('T42-RX', :'ax') as frx \gset
update public.asset_faults set status = 'resolved', resolved_by = :'s1', resolved_at = now(), resolution_notes = 'n' where id in (:'fr', :'frx');
select pg_temp.expect(pg_temp.err(:'C1', format($$public.update_fault(%L, 'open', 'again')$$, :'fr')) is null and pg_temp.status(:'fr') = 'open', '«reopen» alone reopens');
select pg_temp.expect(pg_temp.err(:'C1', format($$public.update_fault(%L, 'in_progress')$$, :'fr')) = 'NOT_AUTHORIZED' and pg_temp.err(:'C1', format($$public.update_fault(%L, 'resolved', 'x')$$, :'fr')) = 'NOT_AUTHORIZED'
  and pg_temp.err(:'C1', format($$public.update_fault(%L, null, 'note')$$, :'fr')) = 'NOT_AUTHORIZED', 'and does nothing else');
select pg_temp.expect(pg_temp.err(:'C1', format($$public.update_fault(%L, 'open', 'x')$$, :'frx')) = 'NOT_AUTHORIZED', 'a fault outside its zone is refused');
update public.asset_faults set status = 'resolved', resolved_by = :'s1', resolved_at = now(), resolution_notes = 'n' where id = :'fr';
select pg_temp.expect(pg_temp.err(:'C2', format($$public.update_fault(%L, 'open', 'x')$$, :'fr')) = 'NOT_AUTHORIZED', '«record a repair» does not reopen');
select pg_temp.expect(pg_temp.err(:'S1', format($$public.update_fault(%L, 'open', 'x')$$, :'fr')) = 'INVALID_TRANSITION', 'a technician still cannot');

-- ════ 7. recording a repair on an open fault ════
select pg_temp.fault('T42-P', :'a1') as fp \gset
select pg_temp.call(:'C2', format($$public.add_repair(%L::jsonb)$$, jsonb_build_object('client_id', gen_random_uuid(), 'fault_id', :'fp', 'notes', 'new fan'))) as x \gset
select pg_temp.expect(:'x'::jsonb ->> 'id' is not null and pg_temp.status(:'fp') = 'in_progress' and (select count(*) = 1 from public.asset_maintenance where fault_id = :'fp'), 'saved without «update», and the fault is in progress');
select pg_temp.expect((select from_status = 'open' and to_status = 'in_progress' and actor_id = :'c2' from public.asset_fault_events where fault_id = :'fp' and kind = 'status'), 'the start is in the fault''s history');
select pg_temp.expect(pg_temp.told(:'admin', :'fp') = 1, 'and the admin hears, as before');
select pg_temp.call(:'C2', format($$public.add_repair(%L::jsonb)$$, jsonb_build_object('client_id', gen_random_uuid(), 'fault_id', :'fp', 'notes', 'second visit'))) as x \gset
select pg_temp.expect((select count(*) = 1 from public.asset_fault_events where fault_id = :'fp' and kind = 'status') and pg_temp.told(:'admin', :'fp') = 1, 'a second repair changes nothing in the state');
select pg_temp.expect(pg_temp.err(:'C2', format($$public.update_fault(%L, 'resolved', 'x')$$, :'fp')) = 'NOT_AUTHORIZED', 'closing still needs «update»');

-- ════ 8. performance: only faults that are closed ════
create or replace function pg_temp.solved(who uuid) returns jsonb language sql as $$
  select x from jsonb_array_elements(pg_temp.call('00000000-0000-0000-0000-00000000000a', 'public.tech_performance(public.cairo_today() - 6, public.cairo_today(), null)') -> 'techs') x where x ->> 'staff_id' = who::text $$;
delete from public.notifications where fault_id in (:'fw', :'fr', :'frx');
delete from public.asset_fault_events where fault_id in (:'fw', :'fr', :'fp', :'frx'); delete from public.asset_faults where id in (:'fw', :'fr', :'frx');
select pg_temp.set('fault_close_policy', '"admin"');
select pg_temp.fault('T42-T1', :'a1') as t1 \gset
select pg_temp.fault('T42-T2', :'a1') as t2 \gset
update public.asset_faults set reported_at = now() - interval '10 hours' where id in (:'t1', :'t2');
select pg_temp.call(:'S1', format($$public.update_fault(%L, 'resolved', 'done')$$, :'t1')) as x \gset
select pg_temp.call(:'S1', format($$public.update_fault(%L, 'resolved', 'done')$$, :'t2')) as x \gset
select pg_temp.expect(coalesce((pg_temp.solved(:'s1') ->> 'resolved')::int, 0) = 0, 'two closing requests that wait: nothing solved yet');
select pg_temp.call(:'ADMIN', format($$public.review_fault_close(%L, 'return', 'not yet')$$, :'t1')) as x \gset
select pg_temp.expect(coalesce((pg_temp.solved(:'s1') ->> 'resolved')::int, 0) = 0, 'a returned one does not count');
update public.asset_faults set close_requested_at = now() - interval '4 hours' where id = :'t2';
select pg_temp.call(:'ADMIN', format($$public.review_fault_close(%L, 'approve', null)$$, :'t2')) as x \gset
select pg_temp.expect((pg_temp.solved(:'s1') ->> 'resolved')::int = 1 and (select count(*) = 1 from public.asset_faults where resolved_by = :'s1' and status = 'resolved'), 'an approved one does, the same as the list "solved by"');
select pg_temp.expect((pg_temp.solved(:'s1') ->> 'avg_hours')::numeric between 5.9 and 6.1, 'the time taken ends at the request, not at the approval');
select pg_temp.expect((select sum((w ->> 'resolved')::int) = 1 from jsonb_array_elements(pg_temp.solved(:'s1') -> 'weeks') w), 'and the weeks add up to the same');

-- ════ 9. a returned audit sent again ════
select pg_temp.set('audit_review_mode', '"always"');
insert into public.audit_templates(name_ar, name_en, discipline) values ('ق42', 'T42', 'refrigeration') returning id as tpl \gset
insert into public.audit_template_items(template_id, label_ar, label_en, answer, note_on_fail) values (:'tpl', 'الباب', 'Door', 'pass_fail', false) returning id as q \gset
create or replace function pg_temp.audit(v text, extra jsonb) returns jsonb language sql as $$
  select jsonb_build_object('answers', jsonb_build_array(jsonb_build_object('item_id', (select id from public.audit_template_items where label_ar = 'الباب' and label_en = 'Door' order by id limit 1), 'value', v)), 'submit', true) || extra $$;
delete from public.audit_template_items where label_ar = 'الباب' and label_en = 'Door' and id <> :'q';
select pg_temp.call(:'S1', format('public.save_checklist_audit(%L::jsonb)', pg_temp.audit('fail', jsonb_build_object('client_id', gen_random_uuid(), 'asset_id', :'a1', 'template_id', :'tpl', 'create_fault', true)))) as x \gset
select :'x'::jsonb ->> 'id' as au \gset
select pg_temp.expect(:'x'::jsonb ->> 'result' = 'fault' and :'x'::jsonb ->> 'fault_id' is not null, 'an audit that opened a fault');
select pg_temp.call(:'ADMIN', format($$public.review_checklist_audit(%L, 'return', 'photo please')$$, :'au')) as x \gset
select pg_temp.expect((select status = 'returned' and review_note = 'photo please' from public.checklist_audits where id = :'au'), 'returned with its reason');
select pg_temp.call(:'S1', format('public.save_checklist_audit(%L::jsonb)', pg_temp.audit('fail', jsonb_build_object('client_id', gen_random_uuid(), 'id', :'au')))) as x \gset
select pg_temp.expect((select status = 'submitted' and result = 'fault' and fault_id is not null and review_note is null from public.checklist_audits where id = :'au'), 'sent again: the result is still «fault» and the old note is gone');
select pg_temp.expect((select count(*) = 1 from public.asset_faults where source_audit_id = :'au'), 'without a second fault report');
select pg_temp.expect(exists (select 1 from public.checklist_audit_events where audit_id = :'au' and note = 'photo please'), 'the return reason stays in the history');

-- ════ 10. unit numbers, 11. names ════
select pg_temp.expect(pg_temp.run($$update public.asset_types set max_number = 6 where code = 'RE'$$) = 'TYPE_MAX_BELOW_UNITS', 'the largest number cannot go below a registered unit');
select pg_temp.expect(pg_temp.run($$update public.asset_types set max_number = max_number + 1 where code = 'RE'$$) = 'ok' and pg_temp.run($$update public.asset_types set max_number = (select max(number) from public.assets where type_code = 'RE') where code = 'RE'$$) = 'ok', 'raising it, or lowering it to the last unit, is allowed');
select pg_temp.expect(pg_temp.run($$insert into public.equipment_types(code, name_ar, name_en, has_quantity, kind) values ('t42x', '  ', 'X', true, 'count')$$) like '%equipment_types_names_check%'
  and pg_temp.run($$insert into public.equipment_types(code, name_ar, name_en, has_quantity, kind) values ('t42x', 'س', 'X', true, 'count')$$) = 'ok' and pg_temp.run($$update public.equipment_types set name_en = '' where code = 't42x'$$) like '%equipment_types_names_check%', 'a fire type needs both names');

-- ════ 12. two interval changes before the service ════
create or replace function pg_temp.iv(a uuid) returns text language sql as $$ select interval_value || interval_unit from public.maintenance_due('refrigeration') where asset_id = a $$;
create or replace function pg_temp.plan(v int, u text, eff text) returns void language sql as $$
  update public.maintenance_plans set interval_value = v, interval_unit = u, change_effect = eff, approved = true, approved_at = clock_timestamp() where type_code = 'RE' $$;
select set_config('request.jwt.claim.sub', :'ADMIN', false);
delete from public.maintenance_plans where type_code = 'RE';
insert into public.maintenance_plans(type_code, interval_days, interval_value, interval_unit, approved) values ('RE', 90, 3, 'month', true);
update public.departments set unit_check = 'both' where code = 'refrigeration';
insert into public.asset_maintenance(client_id, asset_id, store_code, kind, performed_by, performer_name, performed_at) values
  (gen_random_uuid(), :'a1', 'T42A', 'periodic', :'s1', 'x', now() - interval '20 days');
select pg_temp.expect((select last_service is not null from public.maintenance_due('refrigeration') where asset_id = :'a1') and pg_temp.iv(:'a1') = '3month', 'serviced under the first interval');
select pg_temp.plan(2, 'month', 'next_cycle'); update public.maintenance_plans set interval_history = jsonb_set(interval_history, '{0,until}', to_jsonb(now() - interval '5 days')) where type_code = 'RE';
insert into public.asset_maintenance(client_id, asset_id, store_code, kind, performed_by, performer_name, performed_at) values (gen_random_uuid(), :'a7', 'T42A', 'periodic', :'s1', 'x', now() - interval '2 days');
select pg_temp.expect(pg_temp.iv(:'a1') = '3month' and pg_temp.iv(:'a7') = '2month', 'after one change: the first unit finishes its 3 months, the one serviced later has 2');
select pg_temp.plan(1, 'month', 'next_cycle');
select pg_temp.expect(pg_temp.iv(:'a1') = '3month' and pg_temp.iv(:'a7') = '2month', 'after a second change each unit still finishes the cycle it is really in');
insert into public.asset_maintenance(client_id, asset_id, store_code, kind, performed_by, performer_name, performed_at) values (gen_random_uuid(), :'a1', 'T42A', 'periodic', :'s1', 'x', now() + interval '1 minute');
select pg_temp.expect(pg_temp.iv(:'a1') = '1month' and pg_temp.iv(:'a7') = '2month', 'and the newest interval starts with the next service');
select pg_temp.plan(6, 'week', 'immediate');
select pg_temp.expect(pg_temp.iv(:'a7') = '6week' and (select interval_history = '[]' from public.maintenance_plans where type_code = 'RE'), 'a change that applies at once applies to every unit');
update public.maintenance_plans set interval_history = null, change_effect = 'next_cycle', prev_interval_value = 5, prev_interval_unit = 'week', changed_at = now() where type_code = 'RE';
select pg_temp.expect(pg_temp.iv(:'a7') = '5week', 'a plan changed before this migration behaves as it did');

-- ════ 13. the plans screen inside a scope ════
insert into public.access_roles(code, name_ar, name_en) values ('t42_' || right(gen_random_uuid()::text, 6), 'ر42ج', 'R42c') returning id as r3 \gset
insert into public.role_permissions(role_id, permission) values (:'r3', 'maintenance.plans');
insert into public.role_scopes(role_id, kind, value) values (:'r3', 'dept', 'refrigeration'), (:'r3', 'zone', '*');
insert into public.staff(full_name, username, role, auth_user_id) values ('T42 Plans', 't42c3', 'custom', :'C3') returning id as c3 \gset
insert into public.staff_roles(staff_id, role_id) values (:'c3', :'r3');
select pg_temp.call(:'C3', 'public.my_plan_types()') as ty \gset
select pg_temp.expect(:'ty'::jsonb ? 'RE' and not exists (select 1 from jsonb_array_elements_text(:'ty') x join public.asset_types t on t.code = x where t.department <> 'refrigeration'), 'only the types of their department');
select pg_temp.expect(pg_temp.err(:'C3', $$public.save_maintenance_plan('{"type_code":"RE","interval_value":4,"interval_unit":"week","approved":true}')$$) is null
  and pg_temp.err(:'C3', $$public.save_maintenance_plan('{"type_code":"AC","interval_value":4,"interval_unit":"week","approved":true}')$$) = 'NOT_AUTHORIZED', 'which are the ones the server lets them save');
select pg_temp.expect((select h ->> 'actor_name' = 'T42 Plans' and not (h -> 'detail' ? 'interval_history') from jsonb_array_elements(pg_temp.call(:'C3', $$array(select h from public.maintenance_plan_history('RE') h)$$)) with ordinality j(h, o) where o = 1), 'they see who changed the plan');
select pg_temp.expect(pg_temp.err(:'C3', $$array(select id from public.maintenance_plan_history('AC'))$$) = 'NOT_AUTHORIZED' and pg_temp.err(:'S1', $$array(select id from public.maintenance_plan_history('RE'))$$) = 'NOT_AUTHORIZED', 'not another department''s, and nobody without the permission');
select pg_temp.expect(jsonb_array_length(pg_temp.call(:'ADMIN', 'public.my_plan_types()')) = (select count(*) from public.asset_types where kind = 'type'), 'the admin has every type');

-- ════ 14. fire technicians: one meaning of «done» ════
select pg_temp.set('tech_store_scope', '"assigned"');
update public.stores set assigned_tech_id = :'f1' where store_code in ('T42A', 'T42B');
create or replace function pg_temp.insp(s text, t uuid) returns void language sql as $$
  insert into public.inspections(client_id, store_code, tech_id, week_start, inspection_date, store_name_snapshot, zone_snapshot, tech_name_snapshot, overall_status)
  values (gen_random_uuid(), s, t, public.week_start_of(public.cairo_today()), public.cairo_today(), 'x', 'x', 'x', 'ok') $$;
select pg_temp.insp('T42A', :'f1'), pg_temp.insp('T42B', :'f2'), pg_temp.insp('T42X', :'f1');
create or replace function pg_temp.wk(who uuid) returns text language sql as $$ select done || '/' || by_me || '/' || total from public._week_rows(public.week_start_of(public.cairo_today())) where staff_id = who and discipline = 'fire' $$;
create or replace function pg_temp.dash(who uuid) returns text language sql as $$
  select (x ->> 'done') || '/' || (x ->> 'stores') from jsonb_array_elements(pg_temp.call('00000000-0000-0000-0000-00000000000a', 'public.dashboard_summary(null)') -> 'techs') x where x ->> 'id' = who::text $$;
select pg_temp.expect(pg_temp.wk(:'f1') = '2/1/2', 'weekly: both branches are done, one by the technician; a branch outside the list is not added');
select pg_temp.expect(pg_temp.dash(:'f1') = '2/2', 'the dashboard says the same');
select pg_temp.expect(pg_temp.wk(:'f2') = '0/0/0', 'helping in someone else''s branch is not "0 done of 0" plus one');
select pg_temp.set('tech_store_scope', '"zone"');
select pg_temp.expect(pg_temp.wk(:'f2') = '2/1/3' and pg_temp.dash(:'f2') = '2/3' and pg_temp.wk(:'f1') = '2/1/2', 'covering the whole zone: every branch of the zone, in both places');

-- a late one into a week that is archived
select pg_temp.set('tech_store_scope', '"assigned"');
insert into public.weekly_snapshots(week_start, staff_id, discipline, staff_name, done, by_me, total) values (public.week_start_of(public.cairo_today()) - 7, :'f1', 'fire', 'x', 1, 1, 2);
select set_config('t.pl', '{"p6":{"good":0,"dmg":0,"miss":0},"co2":{"good":0,"dmg":0,"miss":0},"fs":{"good":0,"dmg":0,"miss":0},"hc":{"ok":0},"al":{"battery":"good","detectors":"good","mcp":"good","sounders":"working"},"fp":{"available":false},"offline_seconds":604800}', false);
insert into public.store_equipment(store_code, p6_qty) values ('T42A', 0);
select pg_temp.call(:'F1', format('public.submit_inspection(%L::jsonb)', current_setting('t.pl')::jsonb || jsonb_build_object('client_id', gen_random_uuid(), 'store_code', 'T42A'))) as x \gset
select pg_temp.expect((select done = 2 and by_me = 2 and total = 2 from public.weekly_snapshots where staff_id = :'f1' and discipline = 'fire' and week_start = public.week_start_of(public.cairo_today()) - 7), 'an archived week counts the branch, never more than the total');
select pg_temp.expect((select p6_status = 'na' and co2_status = 'na' and fs_status = 'na' from public.inspections where store_code = 'T42A' and inspection_date < public.cairo_today()), 'a quantity of 0 is saved as «not there», not «healthy»');

-- ════ 15. who changed the quantities ════
select pg_temp.call(:'ADMIN', $$public.save_store_quantities('[{"store_code":"T42A","type_code":"p6","from":0,"to":3}]')$$) as x \gset
select pg_temp.expect((select updated_by = :'admin' and p6_qty = 3 from public.store_equipment where store_code = 'T42A'), 'the person is kept with the quantities');

-- ════ 16. photos before the repair ════
insert into public.asset_photos(path, asset_id, record_kind, record_id, slot) select 't42/' || s, :'a1', 'maintenance', (select id from public.asset_maintenance where fault_id = :'fp' order by performed_at, id limit 1), s from unnest(array['before', 'main']) s;
select pg_temp.expect((select r -> 'before' = '["t42/before"]' and jsonb_array_length(r -> 'photos') = 2
  from jsonb_array_elements(pg_temp.call(:'ADMIN', format('public.asset_timeline(%L::jsonb)', jsonb_build_object('asset', :'a1', 'limit', 50))) -> 'entries') e, jsonb_array_elements(e #> '{data,repairs}') r where jsonb_array_length(r -> 'photos') > 0),
  'the history separates them; «photos» still has both for older apps');

-- ════ 17. grants ════
select pg_temp.expect(not has_function_privilege('anon', f, 'execute') and has_function_privilege('authenticated', f, 'execute'), 'signed-in people only: ' || f)
  from unnest(array['public.issue_assignees(uuid)', 'public.my_plan_types()', 'public.maintenance_plan_history(text)']) f;
select pg_temp.expect(not has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'), 'internal: ' || f)
  from unnest(array['public._repair_starts_fault(public.asset_faults, public.staff)', 'public._plan_history(public.maintenance_plans)', 'public._staff_back_guard()', 'public._quantity_editor()']) f;
rollback;
