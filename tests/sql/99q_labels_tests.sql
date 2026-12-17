-- Migration 36: QR labels (PR #49). Server-side permissions for label data, templates and the resolver address.
-- positive: the admin prints as before; a "labels.print" holder gets exactly the units in their scope;
-- negative: without the permission, outside the scope (left out, never revealed), DENY wins, direct writes refused,
-- invalid templates refused, the resolver address is admin-only and https host only; compatibility: the built-in
-- roles keep what they had (labels were admin-only). Same fixtures as 40/50/60. Rolled back.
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
-- label_data as a signed-in API user (RLS and grants apply)
create or replace function pg_temp.labels(uid text, p_store text, p_ids uuid[] default null) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform pg_temp.as_user(uid);
  execute 'set local role authenticated';
  r := public.label_data(p_store, p_ids);
  execute 'reset role';
  return r;
end $$;
create or replace function pg_temp.ids(j jsonb) returns uuid[] language sql as $$ select coalesce(array_agg((u->>'id')::uuid order by u->>'id'), '{}') from jsonb_array_elements(j->'units') u $$;
-- a valid spec; p_over replaces keys
create or replace function pg_temp.spec(over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('page', 'A4', 'page_w', 210, 'page_h', 297, 'label_w', 60, 'label_h', 40, 'cols', 3, 'rows', 6, 'gap', 4, 'margin', 8,
    'qr', 26, 'title_pt', 14, 'sub_pt', 9, 'logo', false, 'border', true, 'style', 'plain', 'dir', 'rtl', 'lang', 'ar',
    'lines', jsonb_build_array('label', 'store_name', 'type')) || over
$$;
\set ADMIN '00000000-0000-0000-0000-00000000000a'
\set BM1 '00000000-0000-0000-0000-0000000000b1'
\set RF1 '00000000-0000-0000-0000-0000000000c1'
\set LP1 '00000000-0000-0000-0000-0000000000f7'
\set LT1 '00000000-0000-0000-0000-0000000000f8'
begin;
select id as zra from public.zones where code = 'ZR-A' \gset
select id as ac1 from public.assets where store_code = 'RA1' and type_code = 'AC' and number = 1 \gset
select id as re2 from public.assets where store_code = 'RA1' and type_code = 'RE' and number = 2 \gset
select id as rb1 from public.assets where store_code = 'RB1' and type_code = 'RE' and number = 1 \gset
insert into auth.users values (:'LP1', 'q-lp1@fs.local'), (:'LT1', 'q-lt1@fs.local') on conflict do nothing;
insert into public.staff(full_name, username, role, auth_user_id) values ('Label printer', 'qlp1', 'custom', :'LP1') returning id as lp1 \gset
insert into public.staff(full_name, username, role, auth_user_id) values ('Label designer', 'qlt1', 'custom', :'LT1') returning id as lt1 \gset

-- ════ compatibility: who could print before can print now, nobody else ════
select pg_temp.expect(exists (select 1 from public.permissions where code = 'labels.print' and scoped) and exists (select 1 from public.permissions where code = 'labels.templates' and not scoped),
  'the two label permissions are in the catalog (print: scoped; templates: not scoped)');
select pg_temp.expect((select count(*) from public.label_templates where active and is_default) = 1, 'one built-in default template (the steel plate)');
select pg_temp.expect((select resolver_url = 'https://talabat-maintenan.mafsm1133.workers.dev' from public.label_settings), 'the resolver starts at the verified production Worker address');
select pg_temp.labels(:'ADMIN', 'RA1') as a \gset
select pg_temp.expect(jsonb_array_length(:'a'::jsonb->'units') = (select count(*) from public.assets where store_code = 'RA1' and active)
                      and (:'a'::jsonb->>'resolver') = 'https://talabat-maintenan.mafsm1133.workers.dev', 'the admin gets every active unit of the branch, and the resolver address');
select pg_temp.expect((select bool_and(u ? 'type_name_ar' and u ? 'store_name' and u ? 'label') from jsonb_array_elements(:'a'::jsonb->'units') u), 'each unit carries what a label shows');
select pg_temp.must_fail(format($$select pg_temp.labels(%L, 'RA1')$$, :'BM1'), 'NOT_AUTHORIZED', 'a branch manager cannot get label data (labels were admin-only)');
select pg_temp.must_fail(format($$select pg_temp.labels(%L, 'RA1')$$, :'RF1'), 'NOT_AUTHORIZED', 'nor a refrigeration technician');
select pg_temp.must_fail(format($$select pg_temp.labels(%L, 'RA1')$$, :'LP1'), 'NOT_AUTHORIZED', 'nor a custom user before any permission');
select pg_temp.as_user(:'BM1');
set role authenticated;
select pg_temp.expect((select count(*) from public.label_templates) = 0, 'templates are not readable without a label permission');
reset role;

-- ════ scope: refrigeration in zone ZR-A only ════
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select (public.save_access_role(jsonb_build_object('code', 'label_printer', 'name_ar', 'طباعة ملصقات', 'name_en', 'Label printer', 'reason', 'plates for zone A',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'labels.print')),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', 'refrigeration'), jsonb_build_object('kind', 'zone', 'value', :'zra'))))->>'id') as role_lp \gset
select public.set_staff_access(jsonb_build_object('staff_id', :'lp1', 'roles', jsonb_build_array(:'role_lp'), 'reason', 'prints plates'));
reset role;
select pg_temp.labels(:'LP1', 'RA1') as p \gset
select pg_temp.expect(jsonb_array_length(:'p'::jsonb->'units') = (select count(*) from public.assets where store_code = 'RA1' and active and category = 'refrigeration')
                      and not (:'p'::jsonb->'units') @> jsonb_build_array(jsonb_build_object('id', :'ac1')), 'the printer gets the refrigeration units of RA1 only (no AC)');
select pg_temp.expect(jsonb_array_length(pg_temp.labels(:'LP1', 'RB1')->'units') = 0, 'a branch outside the zone returns nothing (no error that reveals it)');
select pg_temp.expect(pg_temp.ids(pg_temp.labels(:'LP1', null, array[:'re2', :'ac1', :'rb1']::uuid[])) = array[:'re2']::uuid[],
  'asking for chosen units returns only those in scope');
select pg_temp.as_user(:'LP1');
set role authenticated;
select pg_temp.expect((select count(*) from public.label_templates) >= 1, 'the printer can read the templates');
select pg_temp.must_fail($$select public.save_label_template(jsonb_build_object('name', 'x', 'spec', pg_temp.spec(), 'reason', 'try it'))$$, 'NOT_AUTHORIZED',
  'printing does not allow editing templates');
select pg_temp.must_fail($$insert into public.label_templates(name, spec) values ('x', pg_temp.spec())$$, '42501', 'no direct insert into templates');
select pg_temp.must_fail($$select public.label_data(null, null)$$, 'STORE_NOT_FOUND', 'a branch or units must be chosen');
update public.label_settings set resolver_url = 'https://evil.example.com';
reset role;
select pg_temp.expect((select resolver_url = 'https://talabat-maintenan.mafsm1133.workers.dev' from public.label_settings), 'a non-admin cannot change the resolver address (RLS: nothing updated)');

-- ════ DENY wins ════
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select public.set_staff_access(jsonb_build_object('staff_id', :'lp1', 'roles', jsonb_build_array(:'role_lp'), 'reason', 'not RA1 for now',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'labels.print', 'effect', 'deny'))));
reset role;
select pg_temp.must_fail(format($$select pg_temp.labels(%L, 'RA1')$$, :'LP1'), 'NOT_AUTHORIZED', 'a user DENY on labels.print wins over the role');
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select public.save_access_role(jsonb_build_object('id', :'role_lp', 'name_ar', 'طباعة ملصقات', 'name_en', 'Label printer', 'reason', 'block RA1',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'labels.print')),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', 'refrigeration'), jsonb_build_object('kind', 'zone', 'value', :'zra'),
                              jsonb_build_object('kind', 'store', 'value', 'RA1', 'effect', 'deny'))));
select public.set_staff_access(jsonb_build_object('staff_id', :'lp1', 'roles', jsonb_build_array(:'role_lp'), 'reason', 'deny removed'));
reset role;
select pg_temp.expect(jsonb_array_length(pg_temp.labels(:'LP1', 'RA1')->'units') = 0 and jsonb_array_length(pg_temp.labels(:'LP1', 'RA2')->'units') >= 1,
  'a role scope DENY on one branch removes that branch only');

-- ════ templates: "labels.templates" through RPCs with a reason ════
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select (public.save_access_role(jsonb_build_object('code', 'label_designer', 'name_ar', 'تصميم ملصقات', 'name_en', 'Label designer', 'reason', 'designs plates',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'labels.templates')), 'scopes', '[]'::jsonb))->>'id') as role_lt \gset
select public.set_staff_access(jsonb_build_object('staff_id', :'lt1', 'roles', jsonb_build_array(:'role_lt'), 'reason', 'designer'));
reset role;
select pg_temp.as_user(:'LT1');
set role authenticated;
select pg_temp.must_fail($$select public.save_label_template(jsonb_build_object('name', 'ملصق صغير', 'spec', pg_temp.spec()))$$, 'REASON_REQUIRED', 'saving a template needs a reason');
select pg_temp.must_fail($$select public.save_label_template(jsonb_build_object('name', 'x', 'spec', pg_temp.spec('{"qr": 8}'), 'reason', 'tiny qr'))$$, 'INVALID_LABEL_SPEC',
  'a QR under 12 mm is refused (not readable)');
select pg_temp.must_fail($$select public.save_label_template(jsonb_build_object('name', 'x', 'spec', pg_temp.spec('{"cols": 4}'), 'reason', 'too wide'))$$, 'INVALID_LABEL_SPEC',
  'labels that do not fit on the page are refused');
select pg_temp.must_fail($$select public.save_label_template(jsonb_build_object('name', 'x', 'spec', pg_temp.spec('{"page_w": 200}'), 'reason', 'not a4'))$$, 'INVALID_LABEL_SPEC',
  'A4 must be 210 × 297 mm');
select pg_temp.must_fail($$select public.save_label_template(jsonb_build_object('name', 'x', 'spec', pg_temp.spec('{"lines": ["password"]}'), 'reason', 'bad line'))$$, 'INVALID_LABEL_SPEC',
  'only known label lines');
select pg_temp.must_fail($$select public.save_label_template(jsonb_build_object('name', 'x', 'spec', pg_temp.spec('{"cols": 1.5}'), 'reason', 'half col'))$$, 'INVALID_LABEL_SPEC',
  'rows and columns are whole numbers');
select public.save_label_template(jsonb_build_object('name', 'ملصق صغير', 'spec', pg_temp.spec(), 'reason', 'small labels for cabinets')) as tsmall \gset
select (public.save_label_template(jsonb_build_object('name', 'حراري 100×70', 'is_default', true, 'reason', 'thermal printer',
  'spec', pg_temp.spec('{"page": "custom", "page_w": 100, "page_h": 70, "label_w": 100, "label_h": 70, "cols": 1, "rows": 1, "gap": 0, "margin": 0, "qr": 40}')))) as tthermal \gset
select pg_temp.must_fail($$select public.save_label_template(jsonb_build_object('name', 'ملصق صغير', 'spec', pg_temp.spec(), 'reason', 'same name'))$$, 'TEMPLATE_NAME_TAKEN',
  'two active templates cannot share a name');
select pg_temp.must_fail($$update public.label_templates set name = 'hack'$$, '42501', 'no direct update of templates');
reset role;
select pg_temp.expect((select count(*) = 1 from public.label_templates where active and is_default) and (select is_default from public.label_templates where id = :'tthermal'),
  'a new default replaces the old one (always exactly one)');
select pg_temp.expect(exists (select 1 from public.audit_logs where entity = 'label_templates' and entity_id = :'tsmall' and action = 'insert' and detail->>'reason' = 'small labels for cabinets'), 'template changes are in the audit log, with the reason');
select pg_temp.as_user(:'LT1');
set role authenticated;
select pg_temp.must_fail(format($$select public.archive_label_template(jsonb_build_object('id', '%s', 'reason', 'old'))$$, :'tthermal'), 'TEMPLATE_IS_DEFAULT',
  'the default template cannot be archived');
select public.archive_label_template(jsonb_build_object('id', :'tsmall', 'reason', 'not needed'));
reset role;
select pg_temp.expect((select not active from public.label_templates where id = :'tsmall'), 'archiving keeps the row (history), hidden from the list');
select pg_temp.must_fail(format($$select pg_temp.labels(%L, 'RA1')$$, :'LT1'), 'NOT_AUTHORIZED', 'designing templates does not allow printing data');

-- ════ resolver address: admin only, https host only ════
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select pg_temp.must_fail($$update public.label_settings set resolver_url = 'http://qr.example.com'$$, '23514', 'the resolver must be https');
select pg_temp.must_fail($$update public.label_settings set resolver_url = 'https://qr.example.com/u'$$, '23514', 'host only — no path (the label adds /u/<id>)');
select pg_temp.must_fail($$update public.label_settings set resolver_url = 'https://qr.example.com/'$$, '23514', 'no trailing slash');
select pg_temp.must_fail($$delete from public.label_settings$$, '42501', 'the address row cannot be deleted');
update public.label_settings set resolver_url = 'https://qr.example.com';
reset role;
select pg_temp.expect((pg_temp.labels(:'ADMIN', 'RA1')->>'resolver') = 'https://qr.example.com', 'the admin points labels to an owned subdomain later; label data follows');
select pg_temp.expect(exists (select 1 from public.audit_logs where entity = 'label_settings'), 'the address change is in the audit log');

-- ════ internal / anonymous ════
select pg_temp.as_user(:'LP1');
set role authenticated;
select pg_temp.must_fail($$select public._label_spec_ok('{}')$$, '42501', 'the spec checker is internal');
reset role;
set role anon;
select pg_temp.must_fail($$select public.label_data('RA1', null)$$, '42501', 'anonymous callers cannot get label data');
reset role;
rollback;
