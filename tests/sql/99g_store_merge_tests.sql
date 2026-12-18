-- supabase/ops/29_merge_citystars2_into_ds72.sql — the one-off merge of DS_CITYSTARS2 into DS72.
-- Everything runs inside a transaction that is rolled back, so later test files see the seed data unchanged.
\set ON_ERROR_STOP 1
reset role; reset request.jwt.claim.sub; reset request.jwt.claim.role;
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
-- the DO block of the script, to run it where an error is expected
\set merge `sed -n '/^do \$merge\$/,/^\$merge\$;/p' supabase/ops/29_merge_citystars2_into_ds72.sql`

begin;
select id as z4 from public.zones order by sort, code limit 1 \gset
select id as z5 from public.zones order by sort desc, code desc limit 1 \gset
update public.stores set zone_id = :'z4', active = true where store_code in ('DS_CITYSTARS2', 'DS72');
delete from public.assets where store_code in ('DS_CITYSTARS2', 'DS72');   -- inside the rolled-back transaction only
insert into public.assets(store_code, type_code, number) values ('DS_CITYSTARS2', 'RE', 1), ('DS_CITYSTARS2', 'RE', 2), ('DS_CITYSTARS2', 'AC', 1);
insert into public.asset_maintenance(client_id, asset_id, store_code, kind, performer_name, notes)
  select gen_random_uuid(), id, store_code, 'corrective', 'Tester', 'test repair' from public.assets where store_code = 'DS_CITYSTARS2' and type_code = 'RE' and number = 1;
create temp table ids as select id from public.assets where store_code = 'DS_CITYSTARS2';

-- guards: nothing changes when something looks wrong
update public.stores set active = false where store_code = 'DS72';
select pg_temp.must_fail(:'merge', 'MERGE_STOPPED', 'stops when DS72 is inactive');
update public.stores set active = true where store_code = 'DS72';
update public.stores set zone_id = :'z5' where store_code = 'DS72';
select pg_temp.must_fail(:'merge', 'MERGE_STOPPED', 'stops when the branches are in different zones');
update public.stores set zone_id = :'z4' where store_code = 'DS72';
insert into public.assets(store_code, type_code, number) values ('DS72', 'RE', 2);
select pg_temp.must_fail(:'merge', 'MERGE_STOPPED', 'stops when the same unit number exists at both');
delete from public.assets where store_code = 'DS72';
select pg_temp.expect((select count(*) from public.assets where store_code = 'DS_CITYSTARS2') = 3, 'a stopped merge moved nothing');

-- the merge
select count(*) as n0 from public.audit_logs where entity = 'assets' and action = 'update' \gset
\i supabase/ops/29_merge_citystars2_into_ds72.sql
select pg_temp.expect((select count(*) from public.assets where store_code = 'DS72' and id in (select id from ids)) = 3, 'all units moved to DS72 with the same ids');
select pg_temp.expect(not exists (select 1 from public.assets where store_code = 'DS_CITYSTARS2'), 'no unit left at DS_CITYSTARS2');
select pg_temp.expect((select store_code from public.asset_maintenance where notes = 'test repair') = 'DS72', 'history moves with the units');
select pg_temp.expect((select not active and notes like '%Merged into DS72%' from public.stores where store_code = 'DS_CITYSTARS2'), 'DS_CITYSTARS2 is kept, inactive, with a note');
select pg_temp.expect((select active and name = 'City Stars 2 Rabwa Mall (DS72)' from public.stores where store_code = 'DS72'), 'DS72 stays active with its name');
select pg_temp.expect((select (detail->'moved'->>'assets')::int = 3 and jsonb_array_length(detail->'asset_ids') = 3
                         from public.audit_logs where action = 'store_merged' and entity_id = 'DS_CITYSTARS2' order by id desc limit 1), 'one store_merged audit row with counts and unit ids');
select pg_temp.expect((select count(*) from public.audit_logs where entity = 'assets' and action = 'update') >= :n0 + 3, 'each unit change is in the audit log');

do $$ declare n int; begin
  if to_regclass('public.asset_transfers') is null then raise notice 'ok - (migration 37 absent: no move log to check)'; return; end if;
  execute $q$select count(*) from public.asset_transfers where asset_id in (select id from ids) and from_store = 'DS_CITYSTARS2' and to_store = 'DS72' and reason like 'Branch merge:%'$q$ into n;
  perform pg_temp.expect(n = 3, 'with migration 37 every merged unit has its move-log row');
end $$;

-- second run: no change
\i supabase/ops/29_merge_citystars2_into_ds72.sql
select pg_temp.expect((select count(*) from public.audit_logs where action = 'store_merged') = 1, 'running it again changes nothing');
rollback;
