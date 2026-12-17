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
create or replace function pg_temp.try_text(uid text, stmt text) returns text language plpgsql as $$
begin
  perform pg_temp.as_user(uid);
  execute 'set local role authenticated';
  begin execute stmt; exception when others then execute 'reset role'; return split_part(sqlerrm, ':', 1); end;
  execute 'reset role';
  return 'ok';
end $$;
create or replace function pg_temp.ids(j jsonb) returns uuid[] language sql as $$ select coalesce(array_agg((u->>'id')::uuid order by u->>'id'), '{}') from jsonb_array_elements(j->'units') u $$;
-- a valid spec; p_over replaces keys
create or replace function pg_temp.spec(over jsonb default '{}', page jsonb default '{}', lbl jsonb default '{}', els jsonb default null) returns jsonb language sql as $$
  select jsonb_build_object('version', 2,
    'page', jsonb_build_object('preset', 'A4', 'orientation', 'portrait', 'w', 210, 'h', 297, 'margin', jsonb_build_object('t', 8, 'r', 8, 'b', 8, 'l', 8), 'printer_margin', 4) || page,
    'label', jsonb_build_object('w', 60, 'h', 40, 'cols', 3, 'rows', 6, 'gap_x', 4, 'gap_y', 4, 'padding', 2, 'border_mm', 0.3, 'radius_mm', 1, 'style', 'plain') || lbl,
    'dir', 'rtl', 'lang', 'ar',
    'elements', coalesce(els, jsonb_build_array(
      jsonb_build_object('id', 'qr', 'show', true, 'x', 30, 'y', 4, 'w', 26, 'h', 26),
      jsonb_build_object('id', 'label', 'show', true, 'x', 0, 'y', 0, 'w', 28, 'h', 10, 'size_pt', 14, 'bold', true),
      jsonb_build_object('id', 'store_name', 'show', true, 'x', 0, 'y', 12, 'w', 28, 'h', 8, 'size_pt', 9)))) || over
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
select pg_temp.must_fail($$select public.save_label_template(jsonb_build_object('name', 'x', 'spec', pg_temp.spec('{"version": 1}'), 'reason', 'old format'))$$, 'INVALID_LABEL_SPEC: version',
  'a template carries its format version');
select pg_temp.must_fail($$select public.save_label_template(jsonb_build_object('name', 'x', 'spec', pg_temp.spec(lbl => '{"cols": 4}'), 'reason', 'too wide'))$$, 'INVALID_LABEL_SPEC: fit_w',
  'labels that do not fit the page width (minus margins and the printer edge) are refused, with the reason');
select pg_temp.must_fail($$select public.save_label_template(jsonb_build_object('name', 'x', 'spec', pg_temp.spec(page => '{"printer_margin": 30}'), 'reason', 'printer edge'))$$, 'INVALID_LABEL_SPEC: fit_w',
  'the printer''s non-printable edge counts');
select pg_temp.must_fail($$select public.save_label_template(jsonb_build_object('name', 'x', 'spec', pg_temp.spec(page => '{"w": 6000, "preset": "custom"}'), 'reason', 'huge'))$$, 'INVALID_LABEL_SPEC: page_too_large',
  'the only upper limit is the PDF page limit (5080 mm)');
select pg_temp.must_fail($$select public.save_label_template(jsonb_build_object('name', 'x', 'spec', pg_temp.spec(lbl => '{"cols": 1.5}'), 'reason', 'half col'))$$, 'INVALID_LABEL_SPEC: grid',
  'rows and columns are whole numbers');
select pg_temp.must_fail($$select public.save_label_template(jsonb_build_object('name', 'x', 'spec', pg_temp.spec(els => '[{"id":"qr","show":true,"x":30,"y":4,"w":40,"h":40}]'), 'reason', 'qr outside'))$$,
  'INVALID_LABEL_SPEC: element_outside:qr', 'an element larger than the label is refused (no clipping)');
select pg_temp.must_fail($$select public.save_label_template(jsonb_build_object('name', 'x', 'spec', pg_temp.spec(els => '[{"id":"qr","show":true,"x":0,"y":0,"w":20,"h":26}]'), 'reason', 'not square'))$$,
  'INVALID_LABEL_SPEC: qr_square', 'a QR must stay square to scan');
select pg_temp.must_fail($$select public.save_label_template(jsonb_build_object('name', 'x', 'spec', pg_temp.spec(els => '[{"id":"qr","show":true,"x":0,"y":0,"w":26,"h":26},{"id":"label","show":true,"x":10,"y":10,"w":20,"h":8,"size_pt":9}]'), 'reason', 'overlap'))$$,
  'INVALID_LABEL_SPEC: qr_overlap:label', 'nothing may cover the QR');
select pg_temp.must_fail($$select public.save_label_template(jsonb_build_object('name', 'x', 'spec', pg_temp.spec(els => '[{"id":"password","show":true,"x":0,"y":0,"w":2,"h":2}]'), 'reason', 'bad element'))$$,
  'INVALID_LABEL_SPEC: element', 'only known label fields');
select (public.save_label_template(jsonb_build_object('name', 'صغير جدًا 12×12', 'reason', 'tiny QR sticker',
  'spec', pg_temp.spec(page => '{"preset": "custom", "w": 12, "h": 12, "margin": {"t": 0, "r": 0, "b": 0, "l": 0}, "printer_margin": 0}',
                       lbl => '{"w": 12, "h": 12, "cols": 1, "rows": 1, "gap_x": 0, "gap_y": 0, "padding": 0}', els => '[{"id":"qr","show":true,"x":0,"y":0,"w":12,"h":12}]'))) is not null) as ok \gset
select pg_temp.expect(:'ok', 'no arbitrary minimum: a 12 × 12 mm QR sticker is accepted');
select (public.save_label_template(jsonb_build_object('name', 'لافتة 1000×300', 'reason', 'big sign',
  'spec', pg_temp.spec(page => '{"preset": "custom", "w": 1000, "h": 300, "margin": {"t": 0, "r": 0, "b": 0, "l": 0}, "printer_margin": 0}',
                       lbl => '{"w": 1000, "h": 300, "cols": 1, "rows": 1, "gap_x": 0, "gap_y": 0, "padding": 10}'))) is not null) as ok \gset
select pg_temp.expect(:'ok', 'no arbitrary maximum: a 1000 × 300 mm sign is accepted');
select public.save_label_template(jsonb_build_object('name', 'ملصق صغير', 'spec', pg_temp.spec(), 'reason', 'small labels for cabinets')) as tsmall \gset
select (public.save_label_template(jsonb_build_object('name', 'حراري 100×70', 'is_default', true, 'reason', 'thermal printer',
  'spec', pg_temp.spec(page => '{"preset": "custom", "w": 100, "h": 70, "margin": {"t": 0, "r": 0, "b": 0, "l": 0}, "printer_margin": 0}',
                       lbl => '{"w": 100, "h": 70, "cols": 1, "rows": 1, "gap_x": 0, "gap_y": 0, "padding": 3}')))) as tthermal \gset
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

-- ════ default template per department ════
select pg_temp.as_user(:'LT1');
set role authenticated;
select pg_temp.must_fail(format($$select public.set_label_default(jsonb_build_object('department', 'refrigeration', 'template_id', '%s'))$$, :'tthermal'), 'REASON_REQUIRED', 'a department default needs a reason');
select public.set_label_default(jsonb_build_object('department', 'refrigeration', 'template_id', :'tthermal', 'reason', 'thermal for fridges'));
select pg_temp.must_fail(format($$select public.archive_label_template(jsonb_build_object('id', '%s', 'reason', 'old'))$$, :'tthermal'), 'TEMPLATE_IS_DEFAULT',
  'a template used as a department default cannot be archived');
reset role;
select pg_temp.expect((select template_id = :'tthermal' from public.label_defaults where department = 'refrigeration'), 'the designer sets a department default');
select pg_temp.expect(pg_temp.try_text(:'LP1', format($$select public.set_label_default(jsonb_build_object('department', 'ac', 'template_id', '%s', 'reason', 'x y z'))$$, :'tthermal')) = 'NOT_AUTHORIZED',
  'a printer cannot change department defaults');
select pg_temp.as_user(:'LP1');
set role authenticated;
select pg_temp.expect((select count(*) = 1 from public.label_defaults), 'printers read the department defaults (to print)');
reset role;

-- ════ default template per equipment category / type ════
select pg_temp.as_user(:'LT1');
set role authenticated;
select pg_temp.must_fail(format($$select public.set_label_default(jsonb_build_object('department', 'ac', 'type_code', 'AC', 'template_id', '%s', 'reason', 'both'))$$, :'tthermal'),
  'INVALID_SETTING: target', 'a default is for a department or a type, not both');
select pg_temp.must_fail(format($$select public.set_label_default(jsonb_build_object('template_id', '%s', 'reason', 'none'))$$, :'tthermal'),
  'INVALID_SETTING: target', 'a default needs a department or a type');
select pg_temp.must_fail(format($$select public.set_label_default(jsonb_build_object('type_code', 'NOPE', 'template_id', '%s', 'reason', 'unknown'))$$, :'tthermal'),
  'INVALID_SETTING: type', 'an unknown type is refused');
select pg_temp.must_fail($$select public.set_label_default(jsonb_build_object('type_code', 'WC', 'template_id', '00000000-0000-4000-8000-000000000000', 'reason', 'missing'))$$,
  'TEMPLATE_NOT_FOUND', 'an unknown template is refused');
select public.set_label_default(jsonb_build_object('type_code', 'WC', 'template_id', :'tthermal', 'reason', 'big plates for walk-ins'));
reset role;
select pg_temp.expect((select template_id = :'tthermal' from public.label_type_defaults where type_code = 'WC'), 'the designer sets a type default');
select pg_temp.expect(exists (select 1 from public.audit_logs where entity = 'label_type_defaults'), 'type defaults are in the audit log');
select pg_temp.expect(pg_temp.try_text(:'LP1', format($$select public.set_label_default(jsonb_build_object('type_code', 'RE', 'template_id', '%s', 'reason', 'x y z'))$$, :'tthermal')) = 'NOT_AUTHORIZED',
  'a printer cannot change type defaults');
select pg_temp.expect(pg_temp.try_text(:'LP1', $$insert into public.label_type_defaults(type_code, template_id) select 'RE', id from public.label_templates limit 1$$) like 'permission denied%',
  'nobody writes type defaults directly (RPC only)');
select pg_temp.as_user(:'LP1');
set role authenticated;
select pg_temp.expect((select count(*) = 1 from public.label_type_defaults), 'printers read the type defaults (to print)');
reset role;
select public.set_label_default(jsonb_build_object('department', 'refrigeration', 'template_id', null, 'reason', 'type only')) from pg_temp.as_user(:'LT1');
select pg_temp.expect(pg_temp.try_text(:'LT1', format($$select public.archive_label_template(jsonb_build_object('id', '%s', 'reason', 'old'))$$, :'tthermal')) = 'TEMPLATE_IS_DEFAULT',
  'a template used as a type default cannot be archived');
select pg_temp.as_user(:'LT1');
set role authenticated;
select public.set_label_default(jsonb_build_object('type_code', 'WC', 'template_id', null, 'reason', 'back to department'));
reset role;
select pg_temp.expect(not exists (select 1 from public.label_type_defaults where type_code = 'WC'), 'clearing a type default falls back to the department');

-- ════ saved templates stay exactly as saved when the migration runs again (app updates) ════
select spec as spec_before, updated_at as at_before from public.label_templates where id = :'tsmall' \gset
select md5(string_agg(id::text || spec::text || is_default::text || active::text, ',' order by id)) as all_before from public.label_templates \gset
\i supabase/migrations/20261217000036_labels_qr.sql
select pg_temp.expect((select md5(string_agg(id::text || spec::text || is_default::text || active::text, ',' order by id)) from public.label_templates) = :'all_before'
                      and (select updated_at from public.label_templates where id = :'tsmall') = :'at_before'::timestamptz,
  'running migration 36 again leaves every saved template unchanged (spec, default, active, updated)');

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
select pg_temp.must_fail($$select public._label_spec_problem('{}')$$, '42501', 'the spec checker is internal');
reset role;
set role anon;
select pg_temp.must_fail($$select public.label_data('RA1', null)$$, '42501', 'anonymous callers cannot get label data');
reset role;
rollback;
