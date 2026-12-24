-- Migration 40: quantities are saved change by change, never replaced by values nobody typed. Rolled back.
\set ON_ERROR_STOP 1
reset role; reset request.jwt.claim.sub; reset request.jwt.claim.role;
create or replace function pg_temp.expect(ok boolean, msg text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'TEST FAILED: %', msg; end if; raise notice 'ok - %', msg; end $$;
create or replace function pg_temp.run(uid text, stmt text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claim.role', 'authenticated', false);
  execute 'set local role authenticated';
  begin execute stmt; exception when others then execute 'reset role'; return sqlerrm; end;
  execute 'reset role'; return 'ok';
end $$;
create or replace function pg_temp.save(uid text, c jsonb) returns text language sql as $$ select pg_temp.run(uid, format('select public.save_store_quantities(%L::jsonb)', c)) $$;
create or replace function pg_temp.q(s text) returns text language sql as $$ select p6_qty || ',' || co2_qty || ',' || fs_qty || ',' || hc_total from public.store_equipment where store_code = s $$;
-- volatile functions, so they see what the call just before them in the same statement wrote
create or replace function pg_temp.item(s text, t text) returns int language sql as $$ select qty from public.store_items where store_code = s and type_code = t $$;
create or replace function pg_temp.st(s text) returns text language sql as $$ select name || ',' || active || ',' || flagged from public.stores where store_code = s $$;
\set ADMIN '00000000-0000-0000-0000-00000000000a'
\set TECH2 '00000000-0000-0000-0000-000000000002'
begin;
select id as z from public.zones order by code limit 1 \gset
insert into public.stores(store_code, name, zone_id) values ('T40A', 'T40 A', :'z'), ('T40B', 'T40 B', :'z'), ('T40N', 'T40 none', :'z');
insert into public.store_equipment(store_code, p6_qty, co2_qty, fs_qty, hc_total) values ('T40A', 6, 1, 1, 2), ('T40B', 5, 2, 1, 2);
insert into public.equipment_types(code, name_ar, name_en, has_quantity, kind) values ('t40light', 'كشاف', 'Light', true, 'count');

select pg_temp.expect(pg_temp.save(:'ADMIN', '[{"store_code":"T40A","type_code":"p6","from":6,"to":7}]') = 'ok' and pg_temp.q('T40A') = '7,1,1,2', 'one change keeps the other three quantities');
select pg_temp.expect(pg_temp.save(:'ADMIN', '[{"store_code":"T40A","type_code":"p6","from":6,"to":7}]') = 'ok' and pg_temp.q('T40A') = '7,1,1,2', 'the same request again changes nothing');
select pg_temp.expect(pg_temp.save(:'ADMIN', '[{"store_code":"T40A","type_code":"p6","from":0,"to":9}]') = 'QTY_CHANGED' and pg_temp.q('T40A') = '7,1,1,2', 'a screen that showed 0 instead of 7 cannot save');
select pg_temp.expect(pg_temp.save(:'ADMIN', '[{"store_code":"T40A","type_code":"p6","from":null,"to":9}]') = 'QTY_CHANGED', 'a screen that thought nothing is registered cannot save');
select pg_temp.expect(pg_temp.save(:'ADMIN', '[{"store_code":"T40A","type_code":"co2","from":1,"to":4},{"store_code":"T40B","type_code":"p6","from":9,"to":1}]') = 'QTY_CHANGED'
  and pg_temp.q('T40A') = '7,1,1,2' and pg_temp.q('T40B') = '5,2,1,2', 'one conflict cancels the whole save');
select pg_temp.expect(pg_temp.save(:'ADMIN', '[{"store_code":"T40A","type_code":"co2","from":1,"to":0}]') = 'ok' and pg_temp.q('T40A') = '7,0,1,2', 'a deliberate 0 is saved');
select pg_temp.expect(pg_temp.save(:'ADMIN', '[{"store_code":"T40N","type_code":"p6","from":null,"to":3},{"store_code":"T40N","type_code":"hc","from":null,"to":1}]') = 'ok' and pg_temp.q('T40N') = '3,0,0,1', 'first registration of a branch');
select pg_temp.expect(bool_and(pg_temp.save(:'ADMIN', x::jsonb) = 'INVALID_COUNT'), 'missing, null, negative, decimal, text or too large values are refused')
  from unnest(array['[{"store_code":"T40A","type_code":"p6","from":7}]', '[{"store_code":"T40A","type_code":"p6","from":7,"to":null}]', '[{"store_code":"T40A","type_code":"p6","to":7}]',
    '[{"store_code":"T40A","type_code":"p6","from":7,"to":-1}]', '[{"store_code":"T40A","type_code":"p6","from":7,"to":1.5}]', '[{"store_code":"T40A","type_code":"p6","from":7,"to":"5"}]',
    '[{"store_code":"T40A","type_code":"p6","from":7,"to":10000}]', '[{"store_code":"T40A","type_code":"p6","from":"x","to":1}]']) x;
select pg_temp.expect(pg_temp.save(:'ADMIN', '[{"store_code":"T40A","type_code":"nope","from":0,"to":1}]') = 'INVALID_INPUT', 'unknown type refused');
select pg_temp.expect(pg_temp.save(:'ADMIN', '[{"store_code":"NOPE","type_code":"p6","from":0,"to":1}]') = 'STORE_NOT_FOUND', 'unknown branch refused');
select pg_temp.expect(pg_temp.save(:'ADMIN', '[{"store_code":"T40A","type_code":"p6","from":7,"to":1},{"store_code":"T40A","type_code":"p6","from":7,"to":2}]') = 'INVALID_INPUT', 'the same cell twice refused');
select pg_temp.expect(pg_temp.save(:'TECH2', '[{"store_code":"T40A","type_code":"p6","from":7,"to":1}]') = 'NOT_AUTHORIZED' and pg_temp.q('T40A') = '7,0,1,2', 'a technician cannot save quantities');
select pg_temp.expect(not has_function_privilege('anon', 'public.save_store_quantities(jsonb)', 'execute') and not has_function_privilege('anon', 'public.admin_save_store(jsonb,boolean,jsonb)', 'execute'), 'not callable without sign-in');

-- types added in Settings
select pg_temp.expect(pg_temp.save(:'ADMIN', '[{"store_code":"T40A","type_code":"t40light","from":0,"to":5}]') = 'ok' and pg_temp.item('T40A', 't40light') = 5, 'custom type added');
select pg_temp.expect(pg_temp.save(:'ADMIN', '[{"store_code":"T40A","type_code":"t40light","from":0,"to":8}]') = 'QTY_CHANGED', 'custom type: same protection');
select pg_temp.expect(pg_temp.save(:'ADMIN', '[{"store_code":"T40A","type_code":"t40light","from":5,"to":0}]') = 'ok' and pg_temp.item('T40A', 't40light') is null, 'custom type removed on purpose');

-- the audit log names exactly what changed
select pg_temp.expect((select detail from public.audit_logs where entity = 'store_equipment' and entity_id = 'T40A' and action = 'update' order by id desc limit 1) = '{"co2_qty":{"from":1,"to":0}}', 'audit log: only the changed quantity, with its old value');

-- branch and quantities together
select pg_temp.expect(pg_temp.run(:'ADMIN', format($f$select public.admin_save_store('{"store_code":"T40C","name":"T40 C","zone_id":"%s"}', true, '[{"store_code":"T40C","type_code":"p6","from":null,"to":-1}]')$f$, :'z')) = 'INVALID_COUNT'
  and pg_temp.st('T40C') is null, 'a failed quantity leaves no half-saved branch');
select pg_temp.expect(pg_temp.run(:'ADMIN', format($f$select public.admin_save_store('{"store_code":"T40C","name":"T40 C","zone_id":"%s"}', true, '[{"store_code":"T40C","type_code":"p6","from":null,"to":4}]')$f$, :'z')) = 'ok'
  and pg_temp.q('T40C') = '4,0,0,0' and pg_temp.st('T40C') = 'T40 C,true,false', 'the second try saves both');
select pg_temp.expect(pg_temp.run(:'ADMIN', format($f$select public.admin_save_store('{"store_code":"T40A","name":"T40 A2","zone_id":"%s","flagged":true}', false)$f$, :'z')) = 'ok'
  and pg_temp.q('T40A') = '7,0,1,2' and pg_temp.st('T40A') = 'T40 A2,true,true', 'editing a branch without touching quantities keeps them');
select pg_temp.expect(pg_temp.run(:'ADMIN', format($f$select public.admin_save_store('{"store_code":"T40A","name":"x","zone_id":"%s"}', false, '[{"store_code":"T40B","type_code":"p6","from":5,"to":1}]')$f$, :'z')) = 'INVALID_INPUT', 'quantities of another branch refused');
select pg_temp.expect(pg_temp.run(:'TECH2', format($f$select public.admin_save_store('{"store_code":"T40A","name":"x","zone_id":"%s"}', false)$f$, :'z')) = 'NOT_AUTHORIZED', 'a technician cannot save a branch');

-- older apps write the row directly
select pg_temp.expect(pg_temp.run(:'ADMIN', $f$insert into public.store_equipment(store_code, p6_qty, co2_qty, fs_qty, hc_total) values ('T40B', 6, 0, 0, 0) on conflict (store_code) do update set p6_qty = excluded.p6_qty, co2_qty = excluded.co2_qty, fs_qty = excluded.fs_qty, hc_total = excluded.hc_total$f$) = 'APP_UPDATE_REQUIRED'
  and pg_temp.q('T40B') = '5,2,1,2', 'an older app cannot replace real quantities with zeros');
select pg_temp.expect(pg_temp.run(:'ADMIN', $f$insert into public.store_equipment(store_code, p6_qty, co2_qty, fs_qty, hc_total) values ('T40B', 6, 2, 1, 2) on conflict (store_code) do update set p6_qty = excluded.p6_qty, co2_qty = excluded.co2_qty, fs_qty = excluded.fs_qty, hc_total = excluded.hc_total$f$) = 'ok'
  and pg_temp.q('T40B') = '6,2,1,2', 'an older app can still change a quantity');
reset role;
update public.store_equipment set p6_qty = 0 where store_code = 'T40B';
select pg_temp.expect(pg_temp.q('T40B') = '0,2,1,2', 'server scripts are not affected by the guard');
rollback;
