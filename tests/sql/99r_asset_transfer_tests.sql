-- Migration 37: moving a unit between branches keeps its id (QR), its records and their original branch.
-- positive: admin and a scoped editor move units; numbers kept or chosen; append-only log; audit with reason.
-- negative: no reason, outside the scope (where it is or where it goes), DENY-less built-in roles, open fault,
-- same / unknown branch, taken or out-of-range number, direct writes, editing or deleting the log, anon.
-- integrity: a unit changes branch only with its log row (same transaction) — every bypass is refused for every
-- caller (scoped editor with rights in both branches, admin, the database owner, upsert, forged/stale log rows);
-- a branch-code rename still cascades; DENY wins. Access after a move is pinned role by role. Rolled back.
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
select coalesce(max(id), 0) as audit0 from public.audit_logs \gset
select coalesce(max(id), 0) as move0 from public.asset_transfers \gset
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
select pg_temp.try_text(:'MV1', format($$update public.assets set number = 12 where id = '%s'$$, :'re5')) as r_num \gset
select pg_temp.expect(:'r_num' = 'ok' and (select store_code = 'RA2' and number = 12 from public.assets where id = :'re5'), 'renumbering inside the same branch stays an ordinary edit (control)');
update public.assets set number = 5 where id = :'re5';

-- ════ integrity: no branch change without its log row ════
select count(*) as moves_before from public.asset_transfers \gset
select pg_temp.try_text(:'MV1', format($$update public.assets set store_code = 'RB1' where id = '%s'$$, :'re3')) as r_move \gset
select pg_temp.expect(:'r_move' <> 'ok' and (select store_code = 'RA1' from public.assets where id = :'re3'),
  'bypass 1: a direct update to a branch outside the scope is refused');
select pg_temp.try_text(:'MV1', format($$update public.assets set store_code = 'RA2', number = 9 where id = '%s'$$, :'re4')) as r_move_in \gset
select pg_temp.expect(:'r_move_in' = 'TRANSFER_REQUIRED' and (select store_code = 'RA1' and number = 4 from public.assets where id = :'re4'),
  'bypass 2: an editor with equipment.edit in BOTH branches (RA1 and RA2, zone A) cannot move a unit by a direct update');
select pg_temp.try_text(:'MV1', format($$update public.assets set store_code = 'RA2' where id = '%s'$$, :'re4')) as r_move_same_no \gset
select pg_temp.expect(:'r_move_same_no' = 'TRANSFER_REQUIRED', 'bypass 3: nor keeping the number');
select pg_temp.try_text(:'MV1', format($$update public.assets set store_code = 'RA2' where store_code = 'RA1' and type_code = 'RE' and id <> '%s'$$, :'re4')) as r_bulk \gset
select pg_temp.expect(:'r_bulk' = 'TRANSFER_REQUIRED' and not exists (select 1 from public.assets where store_code = 'RA2' and id in (:'re3', :'re4')),
  'bypass 4: nor a bulk update of many units');
select pg_temp.try_text(:'MV1', format($$insert into public.assets(id, store_code, type_code, number) values ('%s', 'RA2', 'RE', 4) on conflict (id) do update set store_code = excluded.store_code$$, :'re4')) as r_upsert \gset
select pg_temp.expect(:'r_upsert' <> 'ok' and (select store_code = 'RA1' from public.assets where id = :'re4'), 'bypass 5: nor an upsert (insert … on conflict do update)');
select pg_temp.try_text(:'ADMIN', format($$update public.assets set store_code = 'RA2', number = 9 where id = '%s'$$, :'re4')) as r_admin \gset
select pg_temp.expect(:'r_admin' = 'TRANSFER_REQUIRED' and (select store_code = 'RA1' from public.assets where id = :'re4'),
  'bypass 6: an admin cannot either — admins move through transfer_asset too');
do $$ begin
  update public.assets set store_code = 'RA2', number = 9 where store_code = 'RA1' and type_code = 'RE' and number = 4;
  raise exception 'TEST FAILED: the database owner moved a unit without a log row';
exception when others then if sqlerrm not like 'TRANSFER_REQUIRED%' then raise; end if;
  raise notice 'ok - bypass 7: nor the database owner / service role (no JWT)';
end $$;
-- a log row that does not belong to this update does not authorise it
insert into public.asset_transfers(asset_id, from_store, to_store, from_number, to_number, reason, tx_id) values (:'re4', 'RA1', 'RA2', 4, 9, 'stale row from another transaction', 0);
do $$ begin
  update public.assets set store_code = 'RA2', number = 9 where store_code = 'RA1' and type_code = 'RE' and number = 4;
  raise exception 'TEST FAILED: a log row from another transaction authorised a move';
exception when others then if sqlerrm not like 'TRANSFER_REQUIRED%' then raise; end if;
  raise notice 'ok - bypass 8: a log row written in another transaction does not authorise a move (replay)';
end $$;
insert into public.asset_transfers(asset_id, from_store, to_store, from_number, to_number, reason) values (:'re4', 'RA1', 'RA2', 4, 7, 'logged with number 7');
do $$ begin
  update public.assets set store_code = 'RA2', number = 8 where store_code = 'RA1' and type_code = 'RE' and number = 4;
  raise exception 'TEST FAILED: a move that differs from its log row went through';
exception when others then if sqlerrm not like 'TRANSFER_REQUIRED%' then raise; end if;
  raise notice 'ok - bypass 9: the update must match its log row exactly (from/to branch and numbers)';
end $$;
do $$ begin
  update public.assets set store_code = 'RB1', number = 7 where store_code = 'RA1' and type_code = 'RE' and number = 4;
  raise exception 'TEST FAILED: a move to another branch than logged went through';
exception when others then if sqlerrm not like 'TRANSFER_REQUIRED%' then raise; end if;
  raise notice 'ok - bypass 10: nor to another branch than the one logged';
end $$;
select pg_temp.expect((select count(*) from public.asset_transfers) = :moves_before + 2 and (select store_code = 'RA1' and number = 4 from public.assets where id = :'re4'),
  'none of the bypasses moved anything (only the two forged rows above exist, written by the owner)');
-- (the two forged rows cannot be deleted — append-only — and are discarded with the rollback; they are excluded below)

-- ════ a scoped editor with rights in two branches of different zones moves through the RPC, logged ════
insert into auth.users values ('00000000-0000-0000-0000-0000000000fa', 'r-mv2@fs.local') on conflict do nothing;
insert into public.staff(full_name, username, role, auth_user_id) values ('Two-branch editor', 'rmv2', 'custom', '00000000-0000-0000-0000-0000000000fa') returning id as mv2 \gset
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select (public.save_access_role(jsonb_build_object('code', 'two_branches', 'name_ar', 'فرعين', 'name_en', 'Two branches', 'reason', 'RA1 and RB1 fridges',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'equipment.view'), jsonb_build_object('code', 'equipment.edit')),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', 'refrigeration'), jsonb_build_object('kind', 'store', 'value', 'RA1'),
                              jsonb_build_object('kind', 'store', 'value', 'RB1'))))->>'id') as role_two \gset
select public.set_staff_access(jsonb_build_object('staff_id', :'mv2', 'roles', jsonb_build_array(:'role_two'), 'reason', 'two branches'));
reset role;
select pg_temp.try_text('00000000-0000-0000-0000-0000000000fa', format($$update public.assets set store_code = 'RB1' where id = '%s'$$, :'re3')) as r_two \gset
select pg_temp.expect(:'r_two' = 'TRANSFER_REQUIRED' and (select store_code = 'RA1' from public.assets where id = :'re3'),
  'bypass 11: an editor of RA1 and RB1 (different zones) cannot move directly either');
select pg_temp.move('00000000-0000-0000-0000-0000000000fa', jsonb_build_object('asset_id', :'re3', 'to_store', 'RB1', 'reason', 'RB1 is short of fridges')) as m_two \gset
select pg_temp.expect((select store_code = 'RB1' from public.assets where id = :'re3')
  and (select count(*) = 1 from public.asset_transfers where asset_id = :'re3' and from_store = 'RA1' and to_store = 'RB1' and moved_by = :'mv2'
       and from_number = 3 and to_number = (:'m_two'::jsonb->>'number')::int and reason = 'RB1 is short of fridges' and moved_at is not null),
  'through transfer_asset the same editor moves it, logged with actor, time, from/to, numbers and reason');
select pg_temp.move(:'ADMIN', jsonb_build_object('asset_id', :'re3', 'to_store', 'RA1', 'number', 3, 'reason', 'back for the next tests')) as m_back \gset

-- ════ DENY wins over the grant, for the RPC and the table ════
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select (public.save_access_role(jsonb_build_object('code', 'not_ra2', 'name_ar', 'بدون RA2', 'name_en', 'Not RA2', 'reason', 'deny RA2',
  'permissions', '[]'::jsonb, 'scopes', jsonb_build_array(jsonb_build_object('kind', 'store', 'value', 'RA2', 'effect', 'deny'))))->>'id') as role_not_ra2 \gset
select public.set_staff_access(jsonb_build_object('staff_id', :'mv1', 'roles', jsonb_build_array(:'role_mv', :'role_not_ra2'), 'reason', 'deny RA2'));
reset role;
select pg_temp.expect(pg_temp.try_text(:'MV1', format($$select public.transfer_asset(jsonb_build_object('asset_id', '%s', 'to_store', 'RA2', 'reason', 'denied'))$$, :'re3')) = 'NOT_AUTHORIZED',
  'a DENY on the destination branch refuses the move although the zone grants it');
select pg_temp.expect(pg_temp.try_text(:'MV1', format($$update public.assets set store_code = 'RA2' where id = '%s'$$, :'re3')) <> 'ok'
  and (select store_code = 'RA1' from public.assets where id = :'re3'), 'and the direct path stays refused');
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select public.set_staff_access(jsonb_build_object('staff_id', :'mv1', 'roles', jsonb_build_array(:'role_mv'), 'reason', 'deny lifted'));
reset role;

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
select pg_temp.expect(not has_function_privilege('authenticated', 'public._asset_transfers_append_only()', 'execute')
  and not has_function_privilege('authenticated', 'public._asset_store_guard()', 'execute'), 'the internal trigger functions are not callable');

-- ════ invariant: every branch change of a unit in this test has exactly one log row ════
select pg_temp.expect(
  (select count(*) from public.audit_logs l where l.id > :audit0 and l.entity = 'assets' and l.action = 'update' and l.detail ? 'store_code')
  = (select count(*) from public.asset_transfers t where t.id > :move0 and t.tx_id <> 0 and t.reason <> 'logged with number 7'),
  'every branch change in the audit log has its move-log row (and no move-log row lacks its change)');
select pg_temp.expect(not exists (select 1 from public.asset_transfers t where t.id > :move0 and t.reason not like 'logged with%' and t.tx_id <> 0
                                   and (t.moved_by is null or t.moved_at is null or length(trim(t.reason)) < 3)),
  'every logged move carries actor, time and reason');

-- ════ a branch-code rename still cascades (it is not a move) ════
select count(*) as n_ra2 from public.assets where store_code = 'RA2' \gset
select count(*) as n_log from public.asset_transfers \gset
select pg_temp.try_text(:'ADMIN', $$update public.stores set store_code = 'RA2X' where store_code = 'RA2'$$) as r_ren \gset
select pg_temp.expect(:'r_ren' = 'ok' and (select count(*) from public.assets where store_code = 'RA2X') = :n_ra2 and not exists (select 1 from public.assets where store_code = 'RA2'),
  'renaming a branch code carries its units along (FK cascade), without TRANSFER_REQUIRED');
select pg_temp.expect((select count(*) from public.asset_transfers) = :n_log and exists (select 1 from public.asset_transfers where to_store = 'RA2X')
  and not exists (select 1 from public.asset_transfers where to_store = 'RA2' or from_store = 'RA2'),
  'the move log follows the rename (only the branch code is relabelled, no row added or removed)');
select pg_temp.expect((select store_code = 'RA2X' from public.assets where id = :'re5'), 'the moved unit is in the renamed branch');
do $$ begin
  update public.asset_transfers set to_store = 'RB1' where to_store = 'RA2X';
  raise exception 'TEST FAILED: the log was re-pointed to another existing branch';
exception when others then if sqlerrm not like 'HISTORY_IS_APPEND_ONLY%' then raise; end if;
  raise notice 'ok - only a real rename may relabel the log; re-pointing it to another branch is refused';
end $$;
select pg_temp.try_text(:'ADMIN', $$update public.stores set store_code = 'RA2' where store_code = 'RA2X'$$) as r_ren2 \gset
select pg_temp.expect(:'r_ren2' = 'ok' and (select store_code = 'RA2' from public.assets where id = :'re5'), 'and renaming it back works too');

-- ════ who sees what after a move (current behaviour, pinned — see docs/prs/PR_ASSET_TRANSFER_AR.md) ════
-- re5 moved RA1 → RA2 above. Records made before the move keep RA1. To make the zones differ, move it on to RB1 (zone B).
insert into auth.users values ('00000000-0000-0000-0000-0000000000b3', 'r-bmb@fs.local') on conflict do nothing;
insert into public.staff(full_name, username, role, branch_code, auth_user_id) values ('Branch manager B1', 'rbmb', 'branch_manager', 'RB1', '00000000-0000-0000-0000-0000000000b3');
insert into public.asset_maintenance(client_id, asset_id, store_code, kind, performer_name, notes) values (gen_random_uuid(), :'re5', 'RA1', 'corrective', 'Tester', 'repair at RA1');
insert into public.asset_audits(client_id, asset_id, store_code, zone_id, asset_label, week_start, condition, temp_reading, digital_reading, cleaning_notes, performer_name)
values (gen_random_uuid(), :'re5', 'RA1', :'zra', 'RE-5', public.week_start_of(public.cairo_today()), 'ok', '4', '4', 'clean', 'Tester');
insert into public.checklist_audits(client_id, audit_code, template_name_ar, template_name_en, items, asset_id, store_code, zone_id, asset_label, category, type_code, performer_name)
values (gen_random_uuid(), 'CA-T37-1', 'x', 'x', '[]', :'re5', 'RA1', :'zra', 'RE-5', 'refrigeration', 'RE', 'Tester');
insert into storage.objects(bucket_id, name) values ('maintenance', 'RA1/' || :'re5' || '/t37.jpg');
insert into public.asset_photos(path, asset_id, record_kind, record_id) select 'RA1/' || :'re5' || '/t37.jpg', :'re5', 'fault', id from public.asset_faults where fault_code = 'RF-T37-1';
select pg_temp.move(:'ADMIN', jsonb_build_object('asset_id', :'re5', 'to_store', 'RB1', 'reason', 'zone B needs it')) as m_b \gset
create or replace function pg_temp.sees(uid text, a uuid) returns text language plpgsql as $$
declare r text; h text;
begin
  perform pg_temp.as_user(uid); execute 'set local role authenticated';
  begin perform public.asset_history(a); h := 'Y'; exception when others then h := 'n'; end;
  select concat_ws(',', 'unit=' || (select count(*) from public.assets where id = a), 'history=' || h,
    'moves=' || (select count(*) from public.asset_transfers where asset_id = a),
    'faults=' || (select count(*) from public.asset_faults where asset_id = a),
    'maint=' || (select count(*) from public.asset_maintenance where asset_id = a),
    'audits=' || (select count(*) from public.asset_audits where asset_id = a),
    'checklists=' || (select count(*) from public.checklist_audits where asset_id = a),
    'photos=' || (select count(*) from storage.objects where bucket_id = 'maintenance' and name like '%' || a || '%')) into r;
  execute 'reset role';
  return r;
end $$;
select pg_temp.expect(pg_temp.sees(:'ADMIN', :'re5') = 'unit=1,history=Y,moves=2,faults=1,maint=1,audits=1,checklists=1,photos=1', 'admin: the unit and all of its history');
select pg_temp.expect(pg_temp.sees('00000000-0000-0000-0000-0000000000b3', :'re5') = 'unit=1,history=Y,moves=2,faults=1,maint=1,audits=1,checklists=1,photos=1',
  'new branch manager (RB1): the unit and its whole history, including records made at RA1 before it arrived');
select pg_temp.expect(pg_temp.sees('00000000-0000-0000-0000-0000000000c3', :'re5') = 'unit=1,history=Y,moves=2,faults=1,maint=1,audits=1,checklists=1,photos=1',
  'technician of the new zone (B): the same');
select pg_temp.expect(pg_temp.sees(:'BM1', :'re5') = 'unit=0,history=n,moves=0,faults=1,maint=0,audits=0,checklists=0,photos=0',
  'old branch manager (RA1): only the fault reported in RA1 (by its branch); not the unit, its moves, maintenance, audits or photos');
select pg_temp.expect(pg_temp.sees(:'RF1', :'re5') = 'unit=0,history=n,moves=0,faults=1,maint=0,audits=0,checklists=0,photos=0',
  'technician of the old zone (A): the same as the old branch manager');
select pg_temp.expect((select bool_and(store_code = 'RA1') from (select store_code from public.asset_faults where fault_code = 'RF-T37-1'
         union all select store_code from public.asset_maintenance where asset_id = :'re5'
         union all select store_code from public.asset_audits where asset_id = :'re5'
         union all select store_code from public.checklist_audits where asset_id = :'re5') x),
  'every record made before the moves keeps its original branch (RA1): faults, maintenance, fridge audits, checklist audits');
select pg_temp.expect((select count(*) = 1 from storage.objects where name = 'RA1/' || :'re5' || '/t37.jpg'), 'the photo keeps its RA1 path');
rollback;
