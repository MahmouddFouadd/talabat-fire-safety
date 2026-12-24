-- ROLLBACK of migration 41 (access fixes) — run ONLY after approval, by hand in the SQL editor. Generated from the migration-40 definitions.
-- Restores the previous functions and read policies and removes the new functions and triggers. No table, column or row is
-- removed: the two new audit_logs columns and the tables app_secrets and staff_temp_passwords stay, unused.
-- Not restored on purpose: the TRUNCATE / REFERENCES / TRIGGER rights of app users (nothing uses them) and PINs locked for good.
-- The app version made for migration 41 shows an error when saving a user or the general settings until 41 is applied again.
begin;
drop trigger if exists trg_notify_unassigned on public.asset_faults;
drop trigger if exists trg_zone_scope_guard on public.zones;
drop trigger if exists trg_settings_stamp on public.app_settings;

drop policy if exists aa_read on public.asset_audits;
create policy aa_read on public.asset_audits for select to authenticated using (public.can_access_asset_id(asset_id));
drop policy if exists am_read on public.asset_maintenance;
create policy am_read on public.asset_maintenance for select to authenticated using (public.can_access_asset_id(asset_id));
drop policy if exists cae_read on public.checklist_audit_events;
create policy cae_read on public.checklist_audit_events for select to authenticated
  using (exists (select 1 from public.checklist_audits a where a.id = audit_id and (public.can_access_asset_id(a.asset_id) or a.performed_by = public.current_staff_id())));
drop policy if exists dept_read on public.departments;
create policy dept_read on public.departments for select to authenticated using (true);
drop policy if exists atype_read on public.asset_types;
create policy atype_read on public.asset_types for select to authenticated using (true);
drop policy if exists label_settings_read on public.label_settings;
create policy label_settings_read on public.label_settings for select to authenticated using (true);
drop policy if exists team_settings_read on public.team_settings;
create policy team_settings_read on public.team_settings for select to authenticated using (true);

CREATE OR REPLACE FUNCTION public.audit_row()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_id text; v_detail jsonb;
begin
  v_id := coalesce(
    to_jsonb(coalesce(new, old))->>'store_code',
    to_jsonb(coalesce(new, old))->>'issue_code',
    to_jsonb(coalesce(new, old))->>'inspection_code',
    to_jsonb(coalesce(new, old))->>'key',
    to_jsonb(coalesce(new, old))->>'code',
    to_jsonb(coalesce(new, old))->>'type_code',          -- maintenance plans: one row per equipment type
    to_jsonb(coalesce(new, old))->>'id',
    to_jsonb(coalesce(new, old))->>'staff_id',
    to_jsonb(coalesce(new, old))->>'role_id');
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(n.key, jsonb_build_object('from', o.value, 'to', n.value)) into v_detail
    from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
    where n.value is distinct from o.value and n.key not in ('updated_at');
    if v_detail is null then return new; end if;
  elsif tg_op = 'INSERT' then
    v_detail := to_jsonb(new) - 'updated_at' - 'created_at';
  else
    v_detail := to_jsonb(old);
  end if;
  -- access changes carry the admin's reason
  if nullif(current_setting('app.change_reason', true), '') is not null then
    v_detail := coalesce(v_detail, '{}'::jsonb) || jsonb_build_object('reason', current_setting('app.change_reason', true));
  end if;
  insert into public.audit_logs(actor_auth, actor_staff, action, entity, entity_id, detail)
  values (auth.uid(), public.current_staff_id(), lower(tg_op), tg_table_name, v_id, v_detail);
  return coalesce(new, old);
end $function$;

CREATE OR REPLACE FUNCTION public.asset_history(p_asset uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.assets; res jsonb; gaps numeric; rep int;
begin
  select * into a from public.assets where id = p_asset;
  if a.id is null then raise exception 'ASSET_NOT_FOUND'; end if;
  if not public._gate(public._legacy_can_access_assets(a.store_code, a.category), 'equipment.history', a.store_code, a.category, a.type_code, a.id) then raise exception 'NOT_AUTHORIZED'; end if;

  -- days between consecutive faults; a "repeat" is a fault within 30 days of the previous one
  select avg(d), count(*) filter (where d <= 30) into gaps, rep from (
    select extract(epoch from reported_at - lag(reported_at) over (order by reported_at)) / 86400 d from public.asset_faults where asset_id = a.id) x
   where d is not null;

  select jsonb_build_object(
    'asset', to_jsonb(a),
    'store', (select jsonb_build_object('store_code', s.store_code, 'name', s.name, 'zone_code', z.code, 'zone_ar', z.name_ar, 'zone_en', z.name_en)
                from public.stores s left join public.zones z on z.id = s.zone_id where s.store_code = a.store_code),
    'technicians', (select coalesce(jsonb_agg(sf.full_name order by sf.full_name), '[]') from public.stores s
                      join public.zone_technicians zt on zt.zone_id = s.zone_id and zt.discipline = a.category
                      join public.staff sf on sf.id = zt.staff_id where s.store_code = a.store_code),
    'stats', jsonb_build_object(
       'faults', (select count(*) from public.asset_faults where asset_id = a.id),
       'open', (select count(*) from public.asset_faults where asset_id = a.id and status <> 'resolved'),
       'resolved', (select count(*) from public.asset_faults where asset_id = a.id and status = 'resolved'),
       'repeats_30d', coalesce(rep, 0),
       'avg_days_between', round(gaps, 1),
       'avg_resolution_hours', (select round(avg(extract(epoch from resolved_at - reported_at) / 3600)::numeric, 1) from public.asset_faults where asset_id = a.id and status = 'resolved'),
       'last_fault_at', (select max(reported_at) from public.asset_faults where asset_id = a.id),
       'repairs', (select count(*) from public.asset_maintenance where asset_id = a.id and kind = 'corrective'),
       'periodic', (select count(*) from public.asset_maintenance where asset_id = a.id and kind = 'periodic')),
    'faults', (select coalesce(jsonb_agg(jsonb_build_object(
         'id', f.id, 'code', f.fault_code, 'description', f.description, 'status', f.status, 'store_code', f.store_code,
         'reporter', f.reporter_name, 'reported_at', f.reported_at, 'resolved_at', f.resolved_at, 'resolution_notes', f.resolution_notes,
         'photos', (select coalesce(jsonb_agg(p.path order by p.created_at), '[]') from public.asset_photos p where p.record_kind = 'fault' and p.record_id = f.id),
         'events', (select coalesce(jsonb_agg(jsonb_build_object('kind', e.kind, 'from', e.from_status, 'to', e.to_status, 'note', e.note,
                      'actor', e.actor_name, 'role', e.actor_role, 'at', e.at) order by e.at, e.id), '[]') from public.asset_fault_events e where e.fault_id = f.id)
       ) order by f.reported_at desc), '[]') from public.asset_faults f where f.asset_id = a.id),
    'maintenance', (select coalesce(jsonb_agg(jsonb_build_object(
         'id', m.id, 'kind', m.kind, 'fault_id', m.fault_id, 'notes', m.notes, 'by', m.performer_name, 'at', m.performed_at,
         'photos', (select coalesce(jsonb_agg(p.path order by p.created_at), '[]') from public.asset_photos p where p.record_kind = 'maintenance' and p.record_id = m.id)
       ) order by m.performed_at desc), '[]') from public.asset_maintenance m where m.asset_id = a.id)
  ) into res;
  return res;
end $function$;

CREATE OR REPLACE FUNCTION public.asset_audits_of(p_asset uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'week_start', x.week_start, 'condition', x.condition, 'temp', x.temp_reading, 'digital', x.digital_reading,
      'cleaning', x.cleaning_notes, 'notes', x.notes, 'by', x.performer_name, 'at', x.performed_at,
      'photos', (select coalesce(jsonb_object_agg(slot, paths), '{}') from (
                  select ph.slot, jsonb_agg(ph.path order by ph.created_at) paths from public.asset_photos ph
                   where ph.record_kind = 'audit' and ph.record_id = x.id group by ph.slot) s)
    ) order by x.performed_at desc), '[]')
  from public.asset_audits x where x.asset_id = p_asset and public.can_access_asset_id(p_asset)
$function$;

CREATE OR REPLACE FUNCTION public.login_email(p_identifier text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v text := trim(coalesce(p_identifier, '')); n text; e text; c int;
begin
  if v !~ '^[+0-9 ()-]{8,20}$' then return null; end if;          -- not a phone: the app uses the username
  n := public.normalize_phone(v);
  select count(*), min(u.email) into c, e
    from public.staff s join auth.users u on u.id = s.auth_user_id
   where s.active and s.phone is not null and public.normalize_phone(s.phone) = n;
  if c = 1 then return e; end if;
  return 'nobody-' || md5(n) || '@invalid.local';
end $function$;

CREATE OR REPLACE FUNCTION public.access_history(p_staff uuid DEFAULT NULL::uuid, p_role uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 200)
 RETURNS TABLE(id bigint, at timestamp with time zone, actor text, action text, entity text, entity_id text, detail jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  return query
  select l.id, l.at, coalesce(st.full_name, 'system'), l.action, l.entity, l.entity_id, l.detail
    from public.audit_logs l left join public.staff st on st.id = l.actor_staff
   where (l.entity in ('access_roles', 'role_permissions', 'role_scopes', 'staff_roles', 'staff_permissions', 'staff_scopes')
          or (l.entity = 'staff' and (l.action <> 'update' or l.detail ?| array['role', 'active'])))
     and (p_staff is null or l.entity_id = p_staff::text or l.detail->>'staff_id' = p_staff::text)
     and (p_role is null or l.entity_id = p_role::text or l.detail->>'role_id' = p_role::text)
   order by l.id desc limit least(greatest(coalesce(p_limit, 200), 1), 1000);
end $function$;

CREATE OR REPLACE FUNCTION public.access_check(p_staff uuid, p_perm text, p_store text DEFAULT NULL::text, p_dept text DEFAULT NULL::text, p_type text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.staff; v_role text;
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  select * into s from public.staff where id = p_staff;
  if s.id is null then raise exception 'STAFF_NOT_FOUND'; end if;
  if not exists (select 1 from public.permissions where code = p_perm) then raise exception 'INVALID_PERMISSION'; end if;
  if p_dept is null and p_type is not null then select department into p_dept from public.asset_types where code = p_type; end if;
  if not s.active then return jsonb_build_object('allowed', false, 'reason', 'inactive'); end if;
  if s.role::text = 'admin' then return jsonb_build_object('allowed', true, 'reason', 'admin'); end if;
  if exists (select 1 from public.staff_permissions where staff_id = s.id and permission = p_perm and effect = 'deny') then
    return jsonb_build_object('allowed', false, 'reason', 'user_deny');
  end if;
  select r.name_ar into v_role from public.staff_roles sr join public.access_roles r on r.id = sr.role_id and r.active and r.system_role is null
    join public.role_permissions rp on rp.role_id = r.id and rp.permission = p_perm and rp.effect = 'deny' where sr.staff_id = s.id limit 1;
  if v_role is not null then return jsonb_build_object('allowed', false, 'reason', 'role_deny', 'role', v_role); end if;
  select r.name_ar into v_role from public.staff_roles sr join public.access_roles r on r.id = sr.role_id and r.active and r.system_role is null
    join public.role_scopes rs on rs.role_id = r.id and rs.effect = 'deny'
   where sr.staff_id = s.id and (select scoped from public.permissions where code = p_perm)
     and public._scope_deny_hit(rs.kind, rs.value, p_store, p_dept, p_type, null) limit 1;
  if v_role is not null then return jsonb_build_object('allowed', false, 'reason', 'role_deny', 'role', v_role); end if;
  if public._denied(s.id, p_perm, p_store, p_dept, p_type, null, false, null, null) then
    return jsonb_build_object('allowed', false, 'reason', 'outside_limits');
  end if;
  select r.name_ar into v_role from public.staff_roles sr join public.access_roles r on r.id = sr.role_id and r.active and r.system_role is null
    join public.role_permissions rp on rp.role_id = r.id and rp.permission = p_perm and rp.effect = 'allow'
   where sr.staff_id = s.id and (not (select scoped from public.permissions where code = p_perm)
         or public._scope_ok('role', r.id, p_perm, true, p_store, p_dept, p_type, null, false, null, null, s.id)) limit 1;
  if v_role is not null then return jsonb_build_object('allowed', true, 'reason', 'role', 'role', v_role); end if;
  if public._dyn_allowed(s.id, p_perm, p_store, p_dept, p_type, null, false, null, null) then
    return jsonb_build_object('allowed', true, 'reason', 'user_allow');
  end if;
  if p_perm = any(public._legacy_perms(s.role::text)) then
    return jsonb_build_object('allowed', null, 'reason', 'builtin', 'role', s.role);    -- depends on the built-in branch / zone rules
  end if;
  return jsonb_build_object('allowed', false, 'reason', 'missing');
end $function$;

CREATE OR REPLACE FUNCTION public.save_access_role(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r public.access_roles; v_code text := lower(trim(coalesce(p->>'code', '')));
        v_perms jsonb := coalesce(p->'permissions', '[]'::jsonb); v_scopes jsonb := coalesce(p->'scopes', '[]'::jsonb);
begin
  perform public._access_reason(p);
  if nullif(p->>'id', '') is not null then
    begin select * into r from public.access_roles where id = (p->>'id')::uuid for update; exception when others then raise exception 'ROLE_NOT_FOUND'; end;
    if r.id is null then raise exception 'ROLE_NOT_FOUND'; end if;
    if r.system_role is not null then raise exception 'ROLE_SYSTEM'; end if;
    if v_code <> '' and v_code <> r.code then raise exception 'ROLE_CODE_FIXED'; end if;
    -- editing replaces the permission and scope lists, so both must be sent: a missing list (a half-loaded editor,
    -- a "rename only" call) is refused instead of wiping the role
    if not (p ? 'permissions' and p ? 'scopes') then raise exception 'ACCESS_LISTS_REQUIRED'; end if;
  elsif v_code !~ '^[a-z][a-z0-9_]{1,39}$' then raise exception 'INVALID_ROLE_CODE';
  elsif exists (select 1 from public.access_roles where code = v_code) then raise exception 'ROLE_CODE_TAKEN';
  end if;
  if length(trim(coalesce(p->>'name_ar', ''))) not between 1 and 80 or length(trim(coalesce(p->>'name_en', ''))) not between 1 and 80 then
    raise exception 'ROLE_NAME_REQUIRED';
  end if;
  perform public._check_access_entries(v_perms, v_scopes, coalesce((p->>'active')::boolean, r.active, true));
  if r.id is null then
    insert into public.access_roles(code, name_ar, name_en, description, active)
    values (v_code, trim(p->>'name_ar'), trim(p->>'name_en'), nullif(trim(coalesce(p->>'description', '')), ''), coalesce((p->>'active')::boolean, true))
    returning * into r;
  else
    update public.access_roles set name_ar = trim(p->>'name_ar'), name_en = trim(p->>'name_en'),
           description = nullif(trim(coalesce(p->>'description', '')), ''), active = coalesce((p->>'active')::boolean, active)
     where id = r.id returning * into r;
  end if;
  delete from public.role_permissions rp where rp.role_id = r.id
     and not exists (select 1 from jsonb_array_elements(v_perms) x where x->>'code' = rp.permission and coalesce(x->>'effect', 'allow') = rp.effect);
  insert into public.role_permissions(role_id, permission, effect)
  select r.id, x->>'code', coalesce(x->>'effect', 'allow') from jsonb_array_elements(v_perms) x on conflict do nothing;
  delete from public.role_scopes rs where rs.role_id = r.id
     and not exists (select 1 from jsonb_array_elements(v_scopes) x where x->>'kind' = rs.kind and x->>'value' = rs.value and coalesce(x->>'effect', 'allow') = rs.effect);
  insert into public.role_scopes(role_id, kind, value, effect)
  select r.id, x->>'kind', x->>'value', coalesce(x->>'effect', 'allow') from jsonb_array_elements(v_scopes) x on conflict do nothing;
  return jsonb_build_object('id', r.id, 'code', r.code);
end $function$;

CREATE OR REPLACE FUNCTION public.set_staff_access(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.staff; me uuid := public.current_staff_id(); v_roles jsonb := coalesce(p->'roles', '[]'::jsonb);
        v_perms jsonb := coalesce(p->'permissions', '[]'::jsonb); v_scopes jsonb := coalesce(p->'scopes', '[]'::jsonb); e jsonb; c text;
begin
  perform public._access_reason(p);
  begin select * into s from public.staff where id = (p->>'staff_id')::uuid for update; exception when others then raise exception 'STAFF_NOT_FOUND'; end;
  if s.id is null then raise exception 'STAFF_NOT_FOUND'; end if;
  if s.role::text = 'admin' then raise exception 'TARGET_IS_ADMIN'; end if;
  if jsonb_typeof(v_roles) <> 'array' or jsonb_typeof(v_scopes) <> 'array' then raise exception 'INVALID_PERMISSION'; end if;
  for e in select * from jsonb_array_elements(v_roles) loop
    if not exists (select 1 from public.access_roles where id::text = e #>> '{}' and system_role is null) then raise exception 'ROLE_NOT_FOUND'; end if;
  end loop;
  perform public._check_access_entries(v_perms, '[]'::jsonb, false);
  for e in select * from jsonb_array_elements(v_perms) loop
    if length(coalesce(e->>'note', '')) > 300 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  end loop;
  for e in select * from jsonb_array_elements(v_scopes) loop
    if nullif(e->>'permission', '') is not null and not exists (select 1 from jsonb_array_elements(v_perms) y
        where y->>'code' = e->>'permission' and coalesce(y->>'effect', 'allow') = 'allow') then
      raise exception 'INVALID_SCOPE: % %', e->>'kind', e->>'value';
    end if;
    if not public._scope_value_ok(e->>'kind', e->>'value') or coalesce(e->>'effect', 'allow') not in ('allow', 'deny')
       or (e->>'kind' = 'mode' and coalesce(e->>'effect', 'allow') = 'deny') then
      raise exception 'INVALID_SCOPE: % %', e->>'kind', e->>'value';
    end if;
  end loop;
  -- each individual ALLOW of a scoped permission needs its own departments and place
  for c in select y->>'code' from jsonb_array_elements(v_perms) y join public.permissions pm on pm.code = y->>'code'
            where pm.scoped and coalesce(y->>'effect', 'allow') = 'allow' loop
    perform public._check_access_entries(jsonb_build_array(jsonb_build_object('code', c)),
      coalesce((select jsonb_agg(jsonb_build_object('kind', x->>'kind', 'value', x->>'value', 'effect', coalesce(x->>'effect', 'allow')))
                  from jsonb_array_elements(v_scopes) x where x->>'permission' = c), '[]'::jsonb), true);
  end loop;

  delete from public.staff_roles sr where sr.staff_id = s.id and not exists (select 1 from jsonb_array_elements(v_roles) x where x #>> '{}' = sr.role_id::text);
  insert into public.staff_roles(staff_id, role_id, created_by) select s.id, (x #>> '{}')::uuid, me from jsonb_array_elements(v_roles) x on conflict do nothing;
  delete from public.staff_permissions sp where sp.staff_id = s.id
     and not exists (select 1 from jsonb_array_elements(v_perms) x where x->>'code' = sp.permission and coalesce(x->>'effect', 'allow') = sp.effect
                       and coalesce(nullif(trim(x->>'note'), ''), '') = coalesce(sp.note, ''));
  insert into public.staff_permissions(staff_id, permission, effect, note, created_by)
  select s.id, x->>'code', coalesce(x->>'effect', 'allow'), nullif(trim(coalesce(x->>'note', '')), ''), me from jsonb_array_elements(v_perms) x on conflict do nothing;
  delete from public.staff_scopes ss where ss.staff_id = s.id
     and not exists (select 1 from jsonb_array_elements(v_scopes) x where nullif(x->>'permission', '') is not distinct from ss.permission
                       and x->>'kind' = ss.kind and x->>'value' = ss.value and coalesce(x->>'effect', 'allow') = ss.effect);
  insert into public.staff_scopes(staff_id, permission, kind, value, effect)
  select s.id, nullif(x->>'permission', ''), x->>'kind', x->>'value', coalesce(x->>'effect', 'allow') from jsonb_array_elements(v_scopes) x
  on conflict on constraint staff_scopes_uniq do nothing;
  return jsonb_build_object('staff_id', s.id);
end $function$;

CREATE OR REPLACE FUNCTION public.setting_defaults()
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select jsonb_build_object(
    'app_name_ar', 'إدارة الصيانة والسلامة', 'app_name_en', 'Maintenance & Safety',
    'login_message_ar', 'سجّل دخولك باسم المستخدم وكلمة المرور', 'login_message_en', 'Sign in with your username and password',
    'overdue_days', 7, 'require_remarks_on_issue', false, 'session_idle_minutes', 480, 'week_deadline_dow', 6,
    'tech_store_scope', 'assigned',
    'audit_review_mode', 'template', 'audit_allow_drafts', true, 'audit_self_review', false, 'audit_max_photos', 4,
    'fault_close_policy', 'manager', 'fault_close_require_photo', false, 'fault_close_require_before_photo', false,
    'pm_count_scheduled_audits', false, 'pm_count_spot_audits', false, 'pm_count_fault_audits', false,
    'mm_can_review_audits', true, 'mm_can_approve_fault_close', true, 'mm_can_reopen_faults', false,
    'notify_managers_on_fault', true, 'notify_branch_manager_on_audit_fault', true)
$function$;

CREATE OR REPLACE FUNCTION public._settings_validate()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
declare v jsonb := new.value; t text := jsonb_typeof(new.value);
begin
  case new.key
    when 'app_name_ar', 'app_name_en' then
      if t <> 'string' or length(trim(v #>> '{}')) not between 1 and 200 then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'login_message_ar', 'login_message_en' then
      if t <> 'string' or length(v #>> '{}') > 200 then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'overdue_days' then
      if t <> 'number' or (v #>> '{}')::numeric not between 1 and 60 then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'session_idle_minutes' then
      if t <> 'number' or (v #>> '{}')::numeric not between 5 and 1440 then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'week_deadline_dow' then
      if t <> 'number' or (v #>> '{}')::numeric not between 0 and 6 then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'require_remarks_on_issue', 'audit_allow_drafts', 'audit_self_review',
         'fault_close_require_photo', 'fault_close_require_before_photo',
         'pm_count_scheduled_audits', 'pm_count_spot_audits', 'pm_count_fault_audits',
         'mm_can_review_audits', 'mm_can_approve_fault_close', 'mm_can_reopen_faults',
         'notify_managers_on_fault', 'notify_branch_manager_on_audit_fault' then
      if t <> 'boolean' then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'tech_store_scope' then
      if v #>> '{}' not in ('assigned', 'zone') then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'audit_review_mode' then
      if t <> 'string' or v #>> '{}' not in ('template', 'always', 'never') then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'audit_max_photos' then
      if t <> 'number' or (v #>> '{}')::numeric not in (1, 2, 3, 4, 5, 6, 7, 8, 9, 10) then raise exception 'INVALID_SETTING: %', new.key; end if;
    when 'fault_close_policy' then
      if t <> 'string' or v #>> '{}' not in ('direct', 'manager', 'admin') then raise exception 'INVALID_SETTING: %', new.key; end if;
    else null;
  end case;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.capture_weekly_snapshots(p_week date DEFAULT NULL::date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_cur date := public.week_start_of(public.cairo_today()); v_week date; n int := 0; k int;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  -- the requested week, or the last 4 finished weeks (catches up when no scheduler ran)
  for v_week in
    select p_week where p_week is not null
    union select generate_series(v_cur - 28, v_cur - 7, interval '7 days')::date where p_week is null
  loop
    if v_week >= v_cur or extract(dow from v_week) <> 6 then continue; end if;
    insert into public.weekly_snapshots(week_start, staff_id, discipline, staff_name, done, by_me, total, zones, late)
    select v_week, r.staff_id, r.discipline, r.staff_name, r.done, r.by_me, r.total, r.zones,
           now() > ((v_week + 8)::timestamp at time zone 'Africa/Cairo')
      from public._week_rows(v_week) r
    on conflict do nothing;
    get diagnostics k = row_count; n := n + k;
  end loop;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION public.log_event(p_action text, p_detail jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_action not in ('export_csv', 'export_backup') then raise exception 'INVALID_ACTION'; end if;
  if p_detail is not null and length(p_detail::text) > 4000 then raise exception 'DETAIL_TOO_LARGE'; end if;
  insert into public.audit_logs(actor_auth, actor_staff, action, entity, entity_id, detail)
  values (auth.uid(), public.current_staff_id(), p_action, 'export', p_detail->>'table', p_detail);
end $function$;

CREATE OR REPLACE FUNCTION public.review_checklist_audit(p_id uuid, p_decision text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.staff; r public.checklist_audits; v_note text := nullif(trim(coalesce(p_note, '')), ''); v_from text;
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or not public._gate(me.role::text = 'maintenance_manager' and (public.setting('mm_can_review_audits') #>> '{}')::boolean, 'audits.approve') then
    raise exception 'NOT_AUTHORIZED';
  end if;
  if p_decision not in ('approve', 'return') then raise exception 'INVALID_TRANSITION'; end if;
  select * into r from public.checklist_audits where id = p_id for update;
  if r.id is null or not public.can_access_asset_id(r.asset_id) then raise exception 'AUDIT_NOT_FOUND'; end if;
  if not public._gate(me.role::text = 'maintenance_manager' and (public.setting('mm_can_review_audits') #>> '{}')::boolean, 'audits.approve', r.store_code, r.category, r.type_code, r.asset_id) then raise exception 'NOT_AUTHORIZED'; end if;
  if r.status <> 'submitted' then raise exception 'INVALID_TRANSITION'; end if;
  if r.performed_by = me.id and not (public.setting('audit_self_review') #>> '{}')::boolean then raise exception 'SELF_REVIEW'; end if;
  if p_decision = 'return' and v_note is null then raise exception 'RETURN_REASON_REQUIRED'; end if;
  if length(coalesce(v_note, '')) > 2000 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  v_from := r.status;
  update public.checklist_audits set status = case when p_decision = 'approve' then 'approved' else 'returned' end,
         reviewed_by = me.id, reviewer_name = me.full_name, reviewed_at = now(), review_note = v_note, updated_at = now()
   where id = r.id returning * into r;
  perform public._audit_event(r, case when p_decision = 'approve' then 'approved' else 'returned' end, v_from, v_note, me);
  perform public._notify_audit(array[r.performed_by], case when p_decision = 'approve' then 'audit_approved' else 'audit_returned' end,
    case when p_decision = 'approve' then 'تم اعتماد الفحص — ' else 'الفحص راجع لك للتعديل — ' end || r.asset_label || ' · ' || r.store_code,
    concat_ws(E'\n', 'الفحص: ' || r.audit_code, 'المراجع: ' || me.full_name, case when v_note is not null then 'الملاحظة: ' || v_note end), r);
  return jsonb_build_object('id', r.id, 'status', r.status);
end $function$;

CREATE OR REPLACE FUNCTION public.pin_check(p_identifier text, p_pin text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v text := lower(trim(coalesce(p_identifier, ''))); s public.staff; e text; pr public.staff_pins;
        k text; pa public.pin_attempts; is_phone boolean;
begin
  is_phone := v ~ '^[+0-9 ()-]{8,20}$';
  if is_phone then
    if (select count(*) from public.staff st where st.active and st.phone is not null
          and public.normalize_phone(st.phone) = public.normalize_phone(v)) = 1 then
      select st.* into s from public.staff st where st.active and st.auth_user_id is not null and st.phone is not null
        and public.normalize_phone(st.phone) = public.normalize_phone(v);
    end if;
  else
    select st.* into s from public.staff st where st.active and st.auth_user_id is not null and st.username = v;
  end if;
  if s.id is not null then
    select * into pr from public.staff_pins where staff_id = s.id for update;
  end if;

  if pr.staff_id is null then
    -- no such account (or no PIN): count the attempt exactly like a real one, so the answers match
    perform crypt(coalesce(p_pin,''), gen_salt('bf', 8));
    k := md5('pin:' || case when is_phone then public.normalize_phone(v) else v end);
    insert into public.pin_attempts(key) values (k) on conflict (key) do nothing;
    select * into pa from public.pin_attempts where key = k for update;
    if pa.locked_until is not null and pa.locked_until > now() then return jsonb_build_object('error','LOCKED', 'until', pa.locked_until); end if;
    update public.pin_attempts set failed = failed + 1, updated_at = now(),
      locked_until = case when failed + 1 >= 15 then 'infinity'::timestamptz
                          when (failed + 1) % 5 = 0 then now() + interval '15 minutes' else locked_until end
     where key = k;
    delete from public.pin_attempts where updated_at < now() - interval '30 days' and (locked_until is null or locked_until < now());
    return jsonb_build_object('error','BAD');
  end if;

  if pr.locked_until is not null and pr.locked_until > now() then return jsonb_build_object('error','LOCKED', 'until', pr.locked_until); end if;

  if crypt(coalesce(p_pin,''), pr.pin_hash) = pr.pin_hash then
    update public.staff_pins set failed = 0, locked_until = null where staff_id = s.id;
    select email into e from auth.users where id = s.auth_user_id;
    insert into public.audit_logs(actor_auth, actor_staff, action, entity, entity_id) values (s.auth_user_id, s.id, 'pin_login', 'auth', s.id::text);
    return jsonb_build_object('ok', true, 'email', e);
  end if;

  update public.staff_pins set failed = failed + 1,
    locked_until = case when failed + 1 >= 15 then 'infinity'::timestamptz
                        when (failed + 1) % 5 = 0 then now() + interval '15 minutes' else locked_until end
   where staff_id = s.id;
  insert into public.audit_logs(actor_auth, actor_staff, action, entity, entity_id) values (null, s.id, 'pin_login_failed', 'auth', s.id::text);
  return jsonb_build_object('error','BAD');
end $function$;

CREATE OR REPLACE FUNCTION public.save_label_template(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.staff; v_id uuid; v_reason text := trim(coalesce(p->>'reason', '')); v_name text := trim(coalesce(p->>'name', '')); v_problem text;
        v_default boolean := coalesce((p->>'is_default')::boolean, false);
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null or not public._gate(me.role::text = 'admin', 'labels.templates') then raise exception 'NOT_AUTHORIZED'; end if;
  if length(v_reason) < 3 then raise exception 'REASON_REQUIRED'; end if;
  if length(v_name) not between 1 and 80 then raise exception 'INVALID_SETTING: name'; end if;
  v_problem := public._label_spec_problem(p->'spec');
  if v_problem is not null then raise exception 'INVALID_LABEL_SPEC: %', v_problem; end if;
  perform set_config('app.change_reason', left(v_reason, 300), true);
  perform pg_advisory_xact_lock(hashtextextended('label-templates', 0));
  begin v_id := nullif(p->>'id', '')::uuid; exception when others then raise exception 'TEMPLATE_NOT_FOUND'; end;
  if exists (select 1 from public.label_templates where active and lower(trim(name)) = lower(v_name) and id is distinct from v_id) then raise exception 'TEMPLATE_NAME_TAKEN'; end if;
  if v_default then update public.label_templates set is_default = false, updated_by = me.id, updated_at = now() where is_default and id is distinct from v_id; end if;
  if v_id is null then
    insert into public.label_templates(name, spec, is_default, created_by, updated_by) values (v_name, p->'spec', v_default, me.id, me.id) returning id into v_id;
  else
    update public.label_templates set name = v_name, spec = p->'spec', is_default = v_default, updated_by = me.id, updated_at = now()
     where id = v_id and active;
    if not found then raise exception 'TEMPLATE_NOT_FOUND'; end if;
  end if;
  return v_id;
end $function$;

drop function if exists public._notify_unassigned();
drop function if exists public._zone_scope_guard();
drop function if exists public._settings_stamp();
drop function if exists public._pin_lock(int);
drop function if exists public._access_key(jsonb, jsonb, jsonb);
drop function if exists public.save_settings(jsonb);
drop function if exists public.admin_save_staff(jsonb);
drop function if exists public.admin_delete_inspection(uuid, text);
drop function if exists public.mark_temporary_password(uuid);
drop function if exists public.my_password_is_temporary();
commit;
