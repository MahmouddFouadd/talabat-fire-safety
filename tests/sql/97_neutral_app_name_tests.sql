-- Neutral app name (migration 19): only the original fire-safety default is replaced; a custom name is kept.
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
reset role;
select pg_temp.expect((select value from public.app_settings where key = 'app_name_ar') = public.setting_defaults()->'app_name_ar' and (select value #>> '{}' from public.app_settings where key = 'app_name_ar') not like '%الحريق%', 'Arabic default name is no longer fire-safety only');
select pg_temp.expect((select value from public.app_settings where key = 'app_name_en') = public.setting_defaults()->'app_name_en' and (select value #>> '{}' from public.app_settings where key = 'app_name_en') not like '%Fire%', 'English default name is no longer fire-safety only');
select public.setting_defaults()->>'app_name_ar' as dflt_ar \gset
set role anon;
select pg_temp.expect(public.public_settings()->>'app_name_ar' = :'dflt_ar', 'login screen (anon) gets the new name');
reset role;

-- a name the admin chose is never overwritten, even when the migration runs again
begin;
update public.app_settings set value = '"صيانة فروع طلبات"'::jsonb where key = 'app_name_ar';
\i supabase/migrations/20261212000019_neutral_app_name.sql
select pg_temp.expect((select value from public.app_settings where key = 'app_name_ar') = '"صيانة فروع طلبات"'::jsonb, 'custom app name kept when the migration runs again');
-- and the original default is replaced
update public.app_settings set value = '"إدارة السلامة من الحريق"'::jsonb where key = 'app_name_ar';
\i supabase/migrations/20261212000019_neutral_app_name.sql
select pg_temp.expect((select value from public.app_settings where key = 'app_name_ar') = '"إدارة الصيانة والسلامة"'::jsonb, 'original default replaced');
rollback;
select pg_temp.expect((select count(*) from public.app_settings where key in ('app_name_ar','app_name_en')) = 2, 'no setting rows added or removed');
