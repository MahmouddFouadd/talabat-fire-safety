-- Migration 37: moving a unit between branches keeps its id (QR), its records and their original branch.
-- positive: admin and a scoped editor move units; numbers kept or chosen; append-only log; audit with reason.
-- negative: no reason, outside the scope (where it is or where it goes), DENY-less built-in roles, open fault,
-- same / unknown branch, taken or out-of-range number, direct writes, editing or deleting the log, anon. Rolled back.
\set ON_ERROR_STOP 1
reset role; reset request.jwt.claim.sub; reset request.jwt.claim.role;
create or replace function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claim.role','authenticated', false); end $$;
create or replace function pg_temp.expect(ok boolean, msg text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'TEST FAILED: %', msg; end if; raise notice 'ok - %', msg; end $$;
-- run one statement as a signed-in API user; returns 'ok' or the error's first word
create or replace function pg_temp.try_text(uid text, stmt text) returns text language plpgsql as $$
begin
  perform pg_temp.as_user(uid);
  execute 'set local role authenticated';
  begin execute stmt; exception when others then execute 'reset role'; return split_part(split_part(sqlerrm, ':', 1), ' ', 1); end;
  execute 'reset role';
  return 'ok';
end $$;
create or replace function pg_temp.move(uid text, p jsonb) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform pg_temp.as_user(uid);
  execute 'set local role authenticated';
  r := public.transfer_asset(p);
  execute 'reset role';
  return r;
end $$;
\set ADMIN '00000000-0000-0000-0000-00000000000a'
\set BM1 '00000000-0000-0000-0000-0000000000b1'
\set RF1 '00000000-0000-0000-0000-0000000000c1'
\set MV1 '00000000-0000-0000-0000-0000000000f9'
begin;
select id as zra from public.zones where code = 'ZR-A' \gset
select id as re5 from public.assets where store_code = 'RA1' and type_code = 'RE' and number = 5 \gset
select id as re3 from public.assets where store_code = 'RA1' and type_code = 'RE' and number = 3 \gset
select id as re4 from public.assets where store_code = 'RA1' and type_code = 'RE' and number = 4 \gset
select id as ac1 from public.assets where store_code = 'RA1' and type_code = 'AC' and number = 1 \gset
insert into auth.users values (:'MV1', 'r-mv1@fs.local') on conflict do nothing;
insert into public.staff(full_name, username, role, auth_user_id) values ('Unit mover', 'rmv1', 'custom', :'MV1') returning id as mv1 \gset
-- a resolved fault recorded at RA1 before any move (history must keep that branch)
insert into public.asset_faults(fault_code, client_id, asset_id, store_code, zone_id, asset_label, type_code, description, reporter_name, status, resolved_at, resolution_notes)
values ('RF-T37-1', gen_random_uuid(), :'re5', 'RA1', :'zra', 'RE-5', 'RE', 'door seal', 'BM1', 'resolved', now(), 'replaced the seal');

-- ════ who may move ════
select pg_temp.expect(not has_function_privilege('anon', 'public.transfer_asset(jsonb)', 'execute'), 'anon cannot call transfer_asset');
select pg_temp.expect(pg_temp.try_text(:'BM1', format($$select public.transfer_asset(jsonb_build_object('asset_id', '%s', 'to_store', 'RA2', 'reason', 'move it'))$$, :'re5')) = 'NOT_AUTHORIZED',
  'a branch manager cannot move units (no equipment.edit)');
select pg_temp.expect(pg_temp.try_text(:'RF1', format($$select public.transfer_asset(jsonb_build_object('asset_id', '%s', 'to_store', 'RA2', 'reason', 'move it'))$$, :'re5')) = 'NOT_AUTHORIZED',
  'nor a refrigeration technician');
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select (public.save_access_role(jsonb_build_object('code', 'unit_mover', 'name_ar', 'نقل المعدات', 'name_en', 'Unit mover', 'reason', 'moves fridges in zone A',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'equipment.view'), jsonb_build_object('code', 'equipment.edit')),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', 'refrigeration'), jsonb_build_object('kind', 'zone', 'value', :'zra'))))->>'id') as role_mv \gset
select public.set_staff_access(jsonb_build_object('staff_id', :'mv1', 'roles', jsonb_build_array(:'role_mv'), 'reason', 'moves units'));
reset role;
select pg_temp.expect(pg_temp.try_text(:'MV1', format($$select public.transfer_asset(jsonb_build_object('asset_id', '%s', 'to_store', 'RA2'))$$, :'re5')) = 'REASON_REQUIRED',
  'a move needs a reason');

-- ════ a move inside the scope keeps the unit ════
select pg_temp.move(:'MV1', jsonb_build_object('asset_id', :'re5', 'to_store', 'ra2', 'reason', 'RA2 needs a reach-in')) as m1 \gset
select pg_temp.expect((:'m1'::jsonb->>'id') = :'re5' and (:'m1'::jsonb->>'store_code') = 'RA2' and (:'m1'::jsonb->>'number')::int = 5,
  'the unit moves with the same id (the QR still works) and keeps number 5 (free in RA2)');
select pg_temp.expect((select store_code = 'RA2' and number = 5 and label = 'RE-5' from public.assets where id = :'re5'), 'the unit is in RA2 now');
select pg_temp.expect((select count(*) = 1 from public.asset_transfers where asset_id = :'re5' and from_store = 'RA1' and to_store = 'RA2'
                       and from_number = 5 and to_number = 5 and moved_by = :'mv1' and reason = 'RA2 needs a reach-in'), 'the move is logged: who, from, to, numbers, reason');
select pg_temp.expect((select store_code = 'RA1' from public.asset_faults where fault_code = 'RF-T37-1'), 'the fault recorded before the move keeps its branch (RA1)');
select pg_temp.expect(exists (select 1 from public.audit_logs where entity = 'assets' and action = 'update' and detail->'store_code'->>'from' = 'RA1' and detail->'store_code'->>'to' = 'RA2' and detail->>'reason' = 'RA2 needs a reach-in'),
  'the change to the unit is in the audit log with the reason');

-- ════ outside the scope: where it goes, what it is ════
select pg_temp.expect(pg_temp.try_text(:'MV1', format($$select public.transfer_asset(jsonb_build_object('asset_id', '%s', 'to_store', 'RB1', 'reason', 'zone B'))$$, :'re3')) = 'NOT_AUTHORIZED',
  'not to a branch outside the zone');
select pg_temp.expect(pg_temp.try_text(:'MV1', format($$select public.transfer_asset(jsonb_build_object('asset_id', '%s', 'to_store', 'RA2', 'reason', 'AC too'))$$, :'ac1')) = 'NOT_AUTHORIZED',
  'not a unit of another department');
-- (each write and its check are separate statements: a statement does not see its own function's writes)
select pg_temp.try_text(:'MV1', format($$update public.assets set notes = 'checked' where id = '%s'$$, :'re3')) as r_edit \gset
select pg_temp.expect(:'r_edit' = 'ok' and (select notes = 'checked' from public.assets where id = :'re3'), 'the mover can still edit units in their scope directly (control)');
select pg_temp.try_text(:'MV1', format($$update public.assets set store_code = 'RB1' where id = '%s'$$, :'re3')) as r_move \gset
select pg_temp.expect(:'r_move' <> 'ok' and (select store_code = 'RA1' from public.assets where id = :'re3'),
  'nor around the RPC: a direct update to a branch outside the scope is refused (row policy on the new branch)');
select pg_temp.try_text(:'MV1', format($$update public.assets set store_code = 'RA2', number = 9 where id = '%s'$$, :'re4')) as r_move_in \gset
select pg_temp.expect(:'r_move_in' = 'ok' and (select store_code = 'RA2' from public.assets where id = :'re4'),
  'a direct move inside the scope is still possible for an editor (unchanged behaviour) — the RPC adds the log, the reason and the checks');
update public.assets set store_code = 'RA1', number = 4 where id = :'re4';

-- ════ numbers ════
select pg_temp.move(:'ADMIN', jsonb_build_object('asset_id', :'re3', 'to_store', 'RA2', 'reason', 'second fridge')) as m2 \gset
select pg_temp.expect((:'m2'::jsonb->>'number')::int = 1, 'RE-3 is taken in RA2: the first free number is used (1)');
select pg_temp.expect(pg_temp.try_text(:'ADMIN', format($$select public.transfer_asset(jsonb_build_object('asset_id', '%s', 'to_store', 'RA2', 'number', 5, 'reason', 'x y z'))$$, :'re4')) = 'UNIT_NUMBER_TAKEN',
  'a chosen number that is taken is refused');
select pg_temp.expect(pg_temp.try_text(:'ADMIN', format($$select public.transfer_asset(jsonb_build_object('asset_id', '%s', 'to_store', 'RA2', 'number', 999, 'reason', 'x y z'))$$, :'re4')) = 'UNIT_NUMBER_RANGE',
  'a number above the type''s maximum is refused');
select pg_temp.expect(pg_temp.try_text(:'ADMIN', format($$select public.transfer_asset(jsonb_build_object('asset_id', '%s', 'to_store', 'RA1', 'reason', 'x y z'))$$, :'re4')) = 'SAME_STORE',
  'moving to the same branch is refused');
select pg_temp.expect(pg_temp.try_text(:'ADMIN', format($$select public.transfer_asset(jsonb_build_object('asset_id', '%s', 'to_store', 'NOPE9', 'reason', 'x y z'))$$, :'re4')) = 'STORE_NOT_FOUND',
  'an unknown branch is refused');

-- ════ an open fault blocks the move ════
insert into public.asset_faults(fault_code, client_id, asset_id, store_code, zone_id, asset_label, type_code, description, reporter_name)
values ('RF-T37-2', gen_random_uuid(), :'re4', 'RA1', :'zra', 'RE-4', 'RE', 'not cooling', 'BM1');
select pg_temp.expect(pg_temp.try_text(:'ADMIN', format($$select public.transfer_asset(jsonb_build_object('asset_id', '%s', 'to_store', 'RA2', 'reason', 'x y z'))$$, :'re4')) = 'FAULT_OPEN',
  'a unit with an open fault cannot move (the fault is routed to its current branch)');

-- ════ the log is append-only and RPC-only ════
select pg_temp.expect(pg_temp.try_text(:'ADMIN', format($$insert into public.asset_transfers(asset_id, from_store, to_store, from_number, to_number, reason) values ('%s', 'RA1', 'RA2', 1, 1, 'fake')$$, :'re4')) <> 'ok',
  'nobody writes the log directly');
do $$ begin
  begin update public.asset_transfers set reason = 'changed'; raise exception 'TEST FAILED: log updated';
  exception when others then if sqlerrm not like 'HISTORY_IS_APPEND_ONLY%' then raise; end if; end;
  begin delete from public.asset_transfers; raise exception 'TEST FAILED: log deleted';
  exception when others then if sqlerrm not like 'HISTORY_IS_APPEND_ONLY%' then raise; end if; end;
  raise notice 'ok - the move log cannot be edited or deleted, even by the database owner';
end $$;

-- ════ who sees the moves: whoever sees the unit ════
select pg_temp.as_user(:'MV1');
set role authenticated;
select pg_temp.expect((select count(*) from public.asset_transfers where asset_id = :'re5') = 1, 'the mover sees the move of a unit in their scope');
reset role;
select pg_temp.as_user(:'BM1');
set role authenticated;
select pg_temp.expect((select count(*) from public.assets where id = :'re5') = 0 and (select count(*) from public.asset_transfers where asset_id = :'re5') = 0,
  'the old branch manager (RA1) no longer sees the unit, nor where it went');
reset role;
select pg_temp.expect(not has_function_privilege('authenticated', 'public._asset_transfers_append_only()', 'execute'), 'the internal trigger function is not callable');
rollback;
