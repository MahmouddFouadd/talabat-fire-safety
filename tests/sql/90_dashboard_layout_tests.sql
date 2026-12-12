-- Customizable dashboard: per-user views, isolation, validation, and no effect on operational data.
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

-- fingerprint of every operational table before any layout work
create temp table ops_before as
select 'stores' t, md5(coalesce(string_agg(x::text, ',' order by x::text), '')) h from public.stores x union all
select 'inspections', md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.inspections x union all
select 'issues', md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.issues x union all
select 'assets', md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.assets x union all
select 'asset_faults', md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.asset_faults x union all
select 'asset_maintenance', md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.asset_maintenance x union all
select 'asset_audits', md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.asset_audits x union all
select 'notifications', md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.notifications x union all
select 'staff', md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.staff x;
select count(*) as audit_before from public.audit_logs \gset
grant select on ops_before to authenticated;

-- ── admin creates views ──
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select public.save_dashboard_layout(null, 'Main', '[{"w":"fire_completion","size":"l","hidden":false},{"w":"faults_kpis","size":"m","hidden":false}]'::jsonb, false) as v1 \gset
select pg_temp.expect((select is_default from public.dashboard_layouts where id = :'v1'), 'first view becomes the default');
select public.save_dashboard_layout(null, 'Refrigeration', '[{"w":"faults_by_zone","size":"m","hidden":false}]'::jsonb, false) as v2 \gset
select pg_temp.expect((select not is_default from public.dashboard_layouts where id = :'v2'), 'second view is not the default unless asked');
select public.set_default_dashboard_layout(:'v2');
select pg_temp.expect((select count(*) = 1 from public.dashboard_layouts where is_default), 'exactly one default view');
select pg_temp.expect((select is_default from public.dashboard_layouts where id = :'v2'), 'default switched');
select public.save_dashboard_layout(:'v1', 'Main', '[{"w":"faults_kpis","size":"s","hidden":false},{"w":"fire_completion","size":"l","hidden":true}]'::jsonb, false);
select pg_temp.expect((select layout->0->>'w' = 'faults_kpis' and (layout->1->>'hidden')::boolean from public.dashboard_layouts where id = :'v1'),
  'reorder / resize / hide are saved');
select pg_temp.must_fail($$select public.save_dashboard_layout(null, 'Main', '[]'::jsonb)$$, 'NAME_TAKEN', 'view names are unique per user');
select pg_temp.must_fail($$select public.save_dashboard_layout(null, '  ', '[]'::jsonb)$$, 'NAME_REQUIRED', 'a view needs a name');
select pg_temp.must_fail($$select public.save_dashboard_layout(null, 'x', '{"w":"a"}'::jsonb)$$, 'INVALID_LAYOUT', 'layout must be a list');
select pg_temp.must_fail($$select public.save_dashboard_layout(null, 'x', '[{"w":"a","size":"xl"}]'::jsonb)$$, 'INVALID_LAYOUT', 'size must be s/m/l');
select pg_temp.must_fail($$select public.save_dashboard_layout(null, 'x', '[{"w":"A; drop","size":"s"}]'::jsonb)$$, 'INVALID_LAYOUT', 'widget ids are plain identifiers');
select pg_temp.must_fail($$select public.save_dashboard_layout(null, 'x', '[{"w":"a","size":"s"},{"w":"a","size":"m"}]'::jsonb)$$, 'INVALID_LAYOUT', 'a widget appears once');
select pg_temp.must_fail($$select public.save_dashboard_layout(null, 'x', '[{"w":"a","size":"s","sql":"x","hidden":false}]'::jsonb)$$, 'INVALID_LAYOUT', 'no extra keys in a widget');
select pg_temp.must_fail($$insert into public.dashboard_layouts(staff_id, name, layout) values (public.current_staff_id(), 'direct', '[]')$$, '42501', 'no direct insert');
select pg_temp.must_fail($$update public.dashboard_layouts set name = 'direct'$$, '42501', 'no direct update');
reset role;

-- ── another user: isolation ──
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
select pg_temp.expect((select count(*) = 0 from public.dashboard_layouts), 'technician cannot read the admin''s views');
select pg_temp.must_fail(format($$select public.save_dashboard_layout(%L, 'Stolen', '[]'::jsonb)$$, :'v1'), 'NOT_FOUND', 'cannot overwrite someone else''s view');
select pg_temp.must_fail(format($$select public.delete_dashboard_layout(%L)$$, :'v1'), 'NOT_FOUND', 'cannot delete someone else''s view');
select pg_temp.must_fail(format($$select public.set_default_dashboard_layout(%L)$$, :'v1'), 'NOT_FOUND', 'cannot change someone else''s default');
select public.save_dashboard_layout(null, 'Main', '[{"w":"my_week","size":"m","hidden":false}]'::jsonb) as v3 \gset
select pg_temp.expect((select count(*) = 1 and bool_and(is_default) from public.dashboard_layouts), 'technician has an own "Main" view, separate from the admin''s');
select pg_temp.must_fail($$select public.maint_dashboard(null)$$, 'NOT_AUTHORIZED', 'technician cannot read the admin maintenance summary');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
set role authenticated;
select pg_temp.must_fail($$select public.maint_dashboard(null)$$, 'NOT_AUTHORIZED', 'branch manager cannot read the admin maintenance summary');
reset role;
-- anonymous: no access at all
set role anon;
select pg_temp.must_fail($$select * from public.dashboard_layouts$$, '42501', 'anon cannot read views');
select pg_temp.must_fail($$select public.save_dashboard_layout(null, 'x', '[]'::jsonb)$$, '42501', 'anon cannot save views');
reset role;
select pg_temp.expect((select layout->0->>'w' = 'faults_kpis' and name = 'Main' from public.dashboard_layouts where id = :'v1'), 'admin view unchanged by the other users');

-- ── admin: limits, delete, default moves ──
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select public.delete_dashboard_layout(:'v2');
select pg_temp.expect((select is_default from public.dashboard_layouts where id = :'v1'), 'deleting the default makes another view the default');
do $$ begin for i in 1..19 loop perform public.save_dashboard_layout(null, 'V' || i, '[]'::jsonb); end loop; end $$;
select pg_temp.must_fail($$select public.save_dashboard_layout(null, 'V20', '[]'::jsonb)$$, 'TOO_MANY_VIEWS', 'at most 20 views per user');

-- ── maint_dashboard: numbers equal the records ──
select public.maint_dashboard(null) as md \gset
select pg_temp.expect((:'md'::jsonb #>> '{faults,open}')::int = (select count(*) from public.asset_faults where status = 'open'), 'open faults = records');
select pg_temp.expect((:'md'::jsonb #>> '{faults,in_progress}')::int = (select count(*) from public.asset_faults where status = 'in_progress'), 'in-progress faults = records');
select pg_temp.expect((select coalesce(sum((e->>'active')::int), 0) from jsonb_array_elements(:'md'::jsonb->'by_zone') e)
  = (select count(*) from public.asset_faults where status <> 'resolved' and zone_id is not null), 'faults by zone add up');
select pg_temp.expect((select coalesce(sum((v->>'units')::int), 0) from jsonb_each(:'md'::jsonb->'due') x(k, v)) = (select count(*) from public.maintenance_due(null)),
  'due counts cover every unit');
select pg_temp.expect(((:'md'::jsonb #>> '{faults,avg_resolution_hours}') is null) = ((:'md'::jsonb #>> '{faults,resolved_90d}')::int = 0),
  'average resolution time is null (not 0) when nothing was resolved');
select pg_temp.expect((:'md'::jsonb #>> '{notifications,sent_7d}')::int = (select count(*) from public.notifications where created_at >= now() - interval '7 days'), 'notifications sent = records');
select pg_temp.expect((select (public.maint_dashboard(z.id) #>> '{faults,open}')::int from public.zones z where z.code = 'ZR-A')
  = (select count(*) from public.asset_faults f join public.zones z on z.id = f.zone_id where z.code = 'ZR-A' and f.status = 'open'), 'zone filter applies');
reset role;

-- ── customization changed nothing else ──
select pg_temp.expect(not exists (
  select 1 from ops_before b join (
    select 'stores' t, md5(coalesce(string_agg(x::text, ',' order by x::text), '')) h from public.stores x union all
    select 'inspections', md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.inspections x union all
    select 'issues', md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.issues x union all
    select 'assets', md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.assets x union all
    select 'asset_faults', md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.asset_faults x union all
    select 'asset_maintenance', md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.asset_maintenance x union all
    select 'asset_audits', md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.asset_audits x union all
    select 'notifications', md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.notifications x union all
    select 'staff', md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.staff x) a using (t)
  where a.h <> b.h), 'saving / deleting views left every operational table unchanged');
select pg_temp.expect((select count(*) from public.audit_logs) = :audit_before, 'no audit entries were created by view changes');
