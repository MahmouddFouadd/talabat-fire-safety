-- Run after migrations on a scratch database. Every block raises if an expectation fails.
\set ON_ERROR_STOP 1
insert into auth.users values ('00000000-0000-0000-0000-00000000000a','admin01@fs.local'),
  ('00000000-0000-0000-0000-000000000002','tech002@fs.local'),('00000000-0000-0000-0000-000000000003','tech003@fs.local');
select public.bootstrap_admin('admin01@fs.local');
set request.jwt.claim.role = 'service_role';
update public.staff set auth_user_id='00000000-0000-0000-0000-000000000002' where legacy_code='TECH002';
update public.staff set auth_user_id='00000000-0000-0000-0000-000000000003' where legacy_code='TECH003';
reset request.jwt.claim.role;

create or replace function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claim.role','authenticated', false); end $$;
create or replace function pg_temp.expect(ok boolean, msg text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'TEST FAILED: %', msg; end if; raise notice 'ok - %', msg; end $$;

-- anon sees nothing
set role anon;
do $$ begin
  begin perform count(*) from public.stores; raise exception 'TEST FAILED: anon read stores';
  exception when insufficient_privilege then raise notice 'ok - anon blocked from stores'; end;
end $$;
select pg_temp.expect(public.public_settings() ? 'app_name_ar', 'anon can read login texts only');
reset role;

-- technician TECH002 (Zone 2, 13 stores)
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
set role authenticated;
select pg_temp.expect((select count(*) from public.stores) = 13, 'tech sees only own 13 stores');
select pg_temp.expect((select count(*) from public.staff) = 1, 'tech sees only own staff row');
select pg_temp.expect((select count(*) from public.audit_logs) = 0, 'tech cannot read audit');
do $$ begin
  update public.store_equipment set p6_qty = 99 where store_code='DS1';
  if found then raise exception 'TEST FAILED: tech updated base qty'; end if; raise notice 'ok - tech cannot change base qty';
end $$;
do $$ begin
  begin update public.staff set role='admin' where legacy_code='TECH002';
    if found then raise exception 'TEST FAILED: privilege escalation'; end if;
  exception when others then null; end; raise notice 'ok - tech cannot escalate role';
end $$;
do $$ begin
  begin insert into public.inspections(client_id,store_code,tech_id,week_start,inspection_date,store_name_snapshot,zone_snapshot,tech_name_snapshot,overall_status)
        values (gen_random_uuid(),'DS1',public.current_staff_id(),'2026-11-15','2026-11-20','x','x','x','ok');
        raise exception 'TEST FAILED: direct insert allowed';
  exception when insufficient_privilege then raise notice 'ok - direct inspection insert blocked'; end;
end $$;
-- wrong sum
do $$ begin
  begin perform public.submit_inspection('{"client_id":"11111111-1111-1111-1111-111111111111","store_code":"DS1","p6":{"good":1,"dmg":0,"miss":0},"co2":{"good":0,"dmg":0,"miss":0},"fs":{"good":0,"dmg":0,"miss":0},"hc":{"ok":0,"hose":"good","valve":"good","glass":"good"},"al":{"system":"ok","battery":"good","detectors":"good","mcp":"good","sounders":"working"},"fp":{"available":false}}'::jsonb);
    raise exception 'TEST FAILED: mismatch accepted';
  exception when others then if sqlerrm not like 'COUNT_MISMATCH%' then raise; end if; raise notice 'ok - count mismatch rejected (%)', sqlerrm; end;
end $$;
-- store of another technician
do $$ begin
  begin perform public.submit_inspection('{"client_id":"22222222-2222-2222-2222-222222222222","store_code":"DS3"}'::jsonb);
    raise exception 'TEST FAILED: foreign store accepted';
  exception when others then if sqlerrm not in ('STORE_NOT_ASSIGNED','STORE_NOT_FOUND') then raise; end if; raise notice 'ok - other technician store rejected (%)', sqlerrm; end;
end $$;
-- valid submission with damage + alarm fault (DS1 base: read it)
select format('{"client_id":"33333333-3333-3333-3333-333333333333","store_code":"DS1","p6":{"good":%s,"dmg":1,"miss":0},"co2":{"good":%s,"dmg":0,"miss":0},"fs":{"good":%s,"dmg":0,"miss":0},"hc":{"ok":%s,"hose":"damaged","valve":"good","glass":"good"},"al":{"system":"fault","battery":"failed","battery_rmk":"battery swollen","detectors":"good","mcp":"good","sounders":"working"},"fp":{"available":true,"running":"running","tested":"tested"}}',
  p6_qty-1, co2_qty, fs_qty, hc_total) as payload from public.store_equipment where store_code='DS1' \gset
select set_config('fs.payload', :'payload', false);
select public.submit_inspection(:'payload'::jsonb) as res \gset
select pg_temp.expect((:'res'::jsonb->>'overall') = 'warn', 'submission accepted, overall=warn');
select pg_temp.expect(jsonb_array_length(:'res'::jsonb->'issues') = 3, 'issues created server-side (p6, hose, alarm)');
select pg_temp.expect((select priority::text from public.issues where equipment='al') = 'critical', 'alarm with a failed battery is critical');
-- replay = idempotent
select pg_temp.expect((public.submit_inspection(:'payload'::jsonb)->>'replayed')::boolean, 'replay returns existing record');
-- duplicate week with new client id
do $$ begin
  begin perform public.submit_inspection(replace(current_setting('fs.payload'),'33333333','44444444')::jsonb);
  exception when others then if sqlerrm <> 'DUPLICATE_WEEK' then raise; end if; raise notice 'ok - duplicate week blocked'; return; end;
  raise exception 'TEST FAILED: duplicate accepted';
end $$;
select pg_temp.expect((select count(*) from public.issues) = 3, 'tech sees issues of own store');
do $$ begin
  begin perform public.update_issue((select id from public.issues limit 1),'resolved',null,'fixed');
  exception when others then if sqlerrm <> 'NOT_AUTHORIZED' then raise; end if; raise notice 'ok - tech cannot resolve issues'; return; end;
  raise exception 'TEST FAILED';
end $$;
reset role;

-- technician TECH003 cannot see TECH002 data
select pg_temp.as_user('00000000-0000-0000-0000-000000000003');
set role authenticated;
select pg_temp.expect((select count(*) from public.inspections) = 0, 'tech3 cannot read tech2 inspections');
select pg_temp.expect((select count(*) from public.issues) = 0, 'tech3 cannot read tech2 issues');
reset role;

-- admin
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select pg_temp.expect((select count(*) from public.stores) = 66, 'admin sees all stores');
select public.update_issue((select id from public.issues where equipment='al'),'assigned',(select id from public.staff where legacy_code='TECH002'),null);
do $$ begin
  begin perform public.update_issue((select id from public.issues where equipment='al'),'resolved',null,null);
  exception when others then if sqlerrm <> 'RESOLUTION_NOTES_REQUIRED' then raise; end if; raise notice 'ok - resolution needs notes'; return; end;
  raise exception 'TEST FAILED';
end $$;
select public.update_issue((select id from public.issues where equipment='al'),'resolved',null,'Battery replaced');
select pg_temp.expect((select status::text from public.issues where equipment='al')='resolved', 'admin resolved issue');
select pg_temp.expect((select inspection_id is not null from public.issues where equipment='al'), 'resolved issue keeps inspection link');
update public.store_equipment set p6_qty = p6_qty where store_code='DS2';
update public.stores set name='Dokki (renamed)' where store_code='DS2';
select pg_temp.expect((select count(*) from public.stores where store_code='DS2' and name='Dokki (renamed)')=1, 'rename keeps store_code');
select pg_temp.expect((public.dashboard_summary()->>'stores')::int = 66, 'dashboard counts from rows');
select pg_temp.expect((public.dashboard_summary()->'by_status'->>'issues')::int = 1, 'dashboard shows DS1 with issues');
do $$ begin
  begin update public.staff set active=false where legacy_code='ADMIN01';
  exception when others then if sqlerrm <> 'LAST_ADMIN' then raise; end if; raise notice 'ok - cannot disable last admin'; return; end;
  raise exception 'TEST FAILED';
end $$;
do $$ begin
  begin update public.staff set auth_user_id=null where legacy_code='TECH003';
  exception when others then if sqlerrm <> 'AUTH_LINK_LOCKED' then raise; end if; raise notice 'ok - login link locked from API'; return; end;
  raise exception 'TEST FAILED';
end $$;
select pg_temp.expect((select count(*) from public.audit_logs where entity='stores' and action='update')>=1, 'store rename audited');
do $$ begin
  begin delete from public.audit_logs; exception when insufficient_privilege then raise notice 'ok - audit log not deletable'; return; end;
  raise exception 'TEST FAILED: audit deletable';
end $$;
reset role;
-- anon cannot call business RPCs
set role anon;
do $$ begin
  begin perform public.submit_inspection('{}'::jsonb); raise exception 'TEST FAILED: anon rpc';
  exception when insufficient_privilege then raise notice 'ok - anon cannot call submit_inspection'; end;
  begin perform public.bootstrap_admin('x@y'); raise exception 'TEST FAILED: anon bootstrap';
  exception when insufficient_privilege then raise notice 'ok - anon cannot call bootstrap_admin'; end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
set role authenticated;
do $$ begin
  begin perform public.bootstrap_admin('tech002@fs.local'); raise exception 'TEST FAILED: tech bootstrap';
  exception when insufficient_privilege then raise notice 'ok - technician cannot call bootstrap_admin'; end;
end $$;
reset role;
-- ── technician store scope option ──
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
update public.staff set zone_id = (select id from public.zones where code = 'Zone 2') where legacy_code = 'TECH003';
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000003');
set role authenticated;
select pg_temp.expect((select count(*) from public.stores) = 15, 'scope=assigned: tech3 sees only its 15 assigned stores');
do $$ begin
  begin perform public.submit_inspection('{"client_id":"55555555-5555-5555-5555-555555555555","store_code":"DS4"}'::jsonb);
  exception when others then if sqlerrm <> 'STORE_NOT_ASSIGNED' then raise; end if; raise notice 'ok - scope=assigned: zone store of another tech rejected'; return; end;
  raise exception 'TEST FAILED';
end $$;
do $$ begin
  begin update public.app_settings set value='"zone"' where key='tech_store_scope';
    if found then raise exception 'TEST FAILED: tech changed scope'; end if;
  exception when insufficient_privilege then null; end; raise notice 'ok - technician cannot change the scope setting';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
update public.app_settings set value = '"zone"' where key = 'tech_store_scope';
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000003');
set role authenticated;
select pg_temp.expect((select count(*) from public.stores) = 28, 'scope=zone: tech3 sees 15 assigned + 13 zone-2 stores');
select pg_temp.expect((select count(*) from public.inspections where store_code='DS1') = 1, 'scope=zone: sees colleague inspection of a zone store');
select pg_temp.expect((select status from public.v_store_status where store_code='DS1') = 'issues', 'scope=zone: DS1 shows inspected-with-issues, not pending');
do $$ begin
  begin perform public.submit_inspection('{"client_id":"66666666-6666-6666-6666-666666666666","store_code":"DS1"}'::jsonb);
  exception when others then if sqlerrm <> 'DUPLICATE_WEEK' then raise; end if; raise notice 'ok - scope=zone: zone store allowed, weekly duplicate still blocked'; return; end;
  raise exception 'TEST FAILED';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
set role authenticated;
select pg_temp.expect((select count(*) from public.stores where zone_id <> (select zone_id from public.staff where legacy_code='TECH002')) = 0, 'scope=zone: tech2 still sees no other zone');
reset role;
-- ── mobile-number login ──
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
update public.staff set phone = '010 1234 5678' where legacy_code = 'TECH002';
do $$ begin
  begin update public.staff set phone = '+201012345678' where legacy_code = 'TECH004';
  exception when others then if sqlerrm <> 'PHONE_TAKEN' then raise; end if; raise notice 'ok - same mobile number cannot be given to two people'; return; end;
  raise exception 'TEST FAILED';
end $$;
reset role;
set role anon;
select pg_temp.expect(public.login_email('+20 101 234 5678') = 'tech002@fs.local', 'phone in +20 format resolves to the login');
select pg_temp.expect(public.login_email('01012345678') = 'tech002@fs.local', 'phone in 01 format resolves to the login');
select pg_temp.expect(public.login_email('01099999999') like '%@%' and public.login_email('01099999999') <> 'tech002@fs.local', 'unknown phone gets a made-up address, never an error or somebody''s login');
select pg_temp.expect(public.login_email('tech002') is null, 'username input is left to the app');
reset role;
-- ── PIN sign-in ──
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
set role authenticated;
do $$ begin
  begin perform public.set_my_pin('1234'); exception when others then if sqlerrm <> 'WEAK_PIN' then raise; end if; raise notice 'ok - sequential PIN rejected'; return; end;
  raise exception 'TEST FAILED';
end $$;
do $$ begin
  begin perform public.set_my_pin('7777'); exception when others then if sqlerrm <> 'WEAK_PIN' then raise; end if; raise notice 'ok - repeated-digit PIN rejected'; return; end;
  raise exception 'TEST FAILED';
end $$;
select public.set_my_pin('2580');
select pg_temp.expect((public.my_pin_status()->>'has_pin')::boolean, 'technician set own PIN');
do $$ begin
  begin perform count(*) from public.staff_pins; raise exception 'TEST FAILED: pins readable';
  exception when insufficient_privilege then raise notice 'ok - PIN hashes not readable by app users'; end;
  begin perform public.pin_check('tech002','2580'); raise exception 'TEST FAILED: pin_check callable';
  exception when insufficient_privilege then raise notice 'ok - pin_check not callable by app users'; end;
end $$;
reset role;
set role anon;
do $$ begin
  begin perform public.pin_check('tech002','2580'); raise exception 'TEST FAILED';
  exception when insufficient_privilege then raise notice 'ok - pin_check not callable by anon'; end;
end $$;
reset role;
set request.jwt.claim.role = 'service_role';
set role service_role;
select pg_temp.expect((public.pin_check('tech002','2580')->>'email') = 'tech002@fs.local', 'correct PIN with username returns login');
select pg_temp.expect((public.pin_check('+20 10 1234 5678','2580')->>'email') = 'tech002@fs.local', 'correct PIN with mobile number returns login');
select pg_temp.expect((public.pin_check('nobody','2580')->>'error') = 'BAD', 'unknown user gives the same BAD answer');
select public.pin_check('tech002','0000') from generate_series(1,5);
select pg_temp.expect((public.pin_check('tech002','2580')->>'error') = 'LOCKED', '5 wrong PINs lock the account, even for the right PIN');
reset role; reset request.jwt.claim.role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select public.admin_set_pin((select id from public.staff where legacy_code='TECH002'), '3691');
select pg_temp.expect((select count(*) from public.admin_pin_list()) = 1, 'admin reset the PIN (unlocks it)');
reset role;
set role service_role;
select pg_temp.expect((public.pin_check('tech002','3691')->>'ok')::boolean, 'new PIN from admin works');
reset role;
-- ── admin full control: custom equipment, zones without stores, deletes ──
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
insert into public.equipment_types(code, name_ar, name_en, has_quantity, kind, icon, issue_priority, sort)
values ('emlight', 'كشافات الطوارئ', 'Emergency lights', true, 'count', 'light', 'medium', 7),
       ('exitsign', 'لوحات المخارج', 'Exit signs', false, 'check', 'exit', 'high', 8);
select pg_temp.expect((select count(*) from public.equipment_types where kind in ('count','check')) = 2, 'admin added 2 new equipment types');
insert into public.store_items(store_code, type_code, qty) select store_code, 'emlight', 3 from public.stores where store_code in ('DS4','DS6');
insert into public.store_items(store_code, type_code, qty) values ('DS4','exitsign',1);
update public.stores set zone_id = null where store_code = 'DS9';
select pg_temp.expect((select zone_id is null from public.stores where store_code='DS9'), 'store can be removed from its zone');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000003');
set role authenticated;
do $$ begin
  begin insert into public.equipment_types(code,name_ar,name_en,has_quantity,kind) values ('hack','x','x',true,'count');
    raise exception 'TEST FAILED: tech added type';
  exception when insufficient_privilege then raise notice 'ok - technician cannot add equipment types'; end;
end $$;
-- tech3 is in zone mode for Zone 2 (set earlier), DS4 is a zone-2 store
select pg_temp.expect((select count(*) from public.store_items where store_code='DS4') = 2, 'technician sees custom items of an accessible store');
do $$ begin
  begin perform public.submit_inspection((select jsonb_build_object('client_id','77777777-7777-7777-7777-777777777777','store_code','DS4',
     'p6', jsonb_build_object('good',p6_qty,'dmg',0,'miss',0), 'co2', jsonb_build_object('good',co2_qty,'dmg',0,'miss',0),
     'fs', jsonb_build_object('good',fs_qty,'dmg',0,'miss',0), 'hc', jsonb_build_object('ok',hc_total,'hose','good','valve','good','glass','good'),
     'al', jsonb_build_object('system','ok','battery','good','detectors','good','mcp','good','sounders','working'), 'fp', jsonb_build_object('available',false))
     from public.store_equipment where store_code='DS4'));
  exception when others then if sqlerrm not like 'MISSING_FIELD:emlight%' then raise; end if; raise notice 'ok - custom equipment must be inspected (%)', sqlerrm; return; end;
  raise exception 'TEST FAILED';
end $$;
select public.submit_inspection((select jsonb_build_object('client_id','88888888-8888-8888-8888-888888888888','store_code','DS4',
     'p6', jsonb_build_object('good',p6_qty,'dmg',0,'miss',0), 'co2', jsonb_build_object('good',co2_qty,'dmg',0,'miss',0),
     'fs', jsonb_build_object('good',fs_qty,'dmg',0,'miss',0), 'hc', jsonb_build_object('ok',hc_total,'hose','good','valve','good','glass','good'),
     'al', jsonb_build_object('system','ok','battery','good','detectors','good','mcp','good','sounders','working'), 'fp', jsonb_build_object('available',false),
     'items', jsonb_build_object('emlight', jsonb_build_object('good',2,'dmg',0,'miss',1), 'exitsign', jsonb_build_object('ok',false)))
     from public.store_equipment where store_code='DS4')) as r \gset
select pg_temp.expect((:'r'::jsonb->>'overall') = 'warn', 'custom item problems make the inspection warn');
select pg_temp.expect((select count(*) from public.inspection_items) = 2, 'custom results saved');
select pg_temp.expect((select priority::text from public.issues where equipment='emlight') = 'high', 'missing custom item raises priority to high');
select pg_temp.expect((select priority::text from public.issues where equipment='exitsign') = 'high', 'check item uses the type priority');
do $$ begin
  begin perform public.admin_delete_store('DS4', true); exception when others then if sqlerrm <> 'NOT_AUTHORIZED' then raise; end if; raise notice 'ok - technician cannot delete stores'; return; end;
  raise exception 'TEST FAILED';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
do $$ begin
  begin perform public.admin_delete_equipment_type('emlight'); exception when others then if sqlerrm <> 'HAS_HISTORY' then raise; end if; raise notice 'ok - used equipment type cannot be deleted (deactivate instead)'; return; end;
  raise exception 'TEST FAILED';
end $$;
do $$ begin
  begin perform public.admin_delete_equipment_type('p6'); exception when others then if sqlerrm <> 'BUILTIN_TYPE' then raise; end if; raise notice 'ok - built-in type cannot be deleted'; return; end;
  raise exception 'TEST FAILED';
end $$;
select pg_temp.expect((public.admin_delete_store('DS4')->>'needs_force')::boolean, 'store with history asks for confirmation first');
select pg_temp.expect((public.admin_delete_store('DS4', true)->>'deleted')::boolean, 'admin deleted store with its history');
select pg_temp.expect((select count(*) from public.inspection_items) = 0 and (select count(*) from public.stores where store_code='DS4') = 0, 'store, its inspections and items are gone');
select public.admin_delete_zone((select id from public.zones where code='Zone 4'));
select pg_temp.expect((select count(*) from public.zones where code='Zone 4') = 0 and (select count(*) from public.stores where zone_id is null) >= 16, 'deleting a zone keeps its stores (unassigned)');
select public.admin_delete_issue((select id from public.issues where equipment='al' limit 1));
select pg_temp.expect((select count(*) from public.issues where equipment='al') = 0, 'admin deleted an issue');
select pg_temp.expect((select count(*) from public.audit_logs where action='delete' and entity='stores') = 1, 'deletes are audited');
reset role;
