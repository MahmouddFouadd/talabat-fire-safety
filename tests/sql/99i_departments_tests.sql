-- Migration 30: departments registry. Runs after 10 (admin01, TECH002 linked). Rolled back at the end.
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
begin;
select pg_temp.expect((select array_agg(code order by sort) = array['fire', 'refrigeration', 'ac', 'electrical'] from public.departments where builtin),
  'the four built-in departments are installed');
select pg_temp.expect((select source from public.departments where code = 'ac') = 'assets' and (select source from public.departments where code = 'fire') = 'fire',
  'each built-in department knows where its data lives');

select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
set role authenticated;
select pg_temp.expect((select count(*) >= 4 from public.departments), 'every signed-in user can read the list (for the filters)');
select pg_temp.must_fail($$insert into public.departments(code, name_ar, name_en) values ('plumbing', 'سباكة', 'Plumbing')$$, '42501', 'a technician cannot add a department (RLS)');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
insert into public.departments(code, name_ar, name_en, source, builtin) values ('plumbing', 'سباكة', 'Plumbing', 'assets', true);
select pg_temp.expect((select not builtin and source = 'none' from public.departments where code = 'plumbing'),
  'the admin adds a department; it starts without a data source and is not built-in');
update public.departments set name_ar = 'السباكة', sort = 50 where code = 'plumbing';
select pg_temp.expect((select name_ar = 'السباكة' from public.departments where code = 'plumbing'), 'the admin renames and reorders it');
select pg_temp.must_fail($$delete from public.departments where code = 'ac'$$, 'DEPARTMENT_BUILTIN', 'a built-in department cannot be deleted');
select pg_temp.must_fail($$update public.departments set source = 'none' where code = 'ac'$$, 'DEPARTMENT_BUILTIN', 'nor can its data source change');
update public.departments set active = false where code = 'electrical';
select pg_temp.expect((select not active from public.departments where code = 'electrical'), 'built-in departments can be switched off');
delete from public.departments where code = 'plumbing';
select pg_temp.expect(not exists (select 1 from public.departments where code = 'plumbing'), 'an added department can be removed');
reset role;
select pg_temp.expect((select count(*) >= 3 from public.audit_logs where entity = 'departments'), 'every change is in the audit log');
rollback;
