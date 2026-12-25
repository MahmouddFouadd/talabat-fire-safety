-- Read-only checks after "supabase db push" (used by the Deploy workflow, step 7; safe to run by hand in the SQL editor).
-- One row of facts. Facts for a migration are null when that migration is not applied yet.
with applied as (select version from supabase_migrations.schema_migrations)
select
  (select max(version) from applied)                                                          as last_migration,
  (select string_agg(version, ',' order by version) from applied where version >= '20261217000030') as recent_migrations,
  -- 34 department behaviour: settings columns, every department has a valid unit_check
  case when exists (select 1 from applied where version = '20261217000034') then
    (select count(*) = 5 from information_schema.columns where table_schema = 'public' and table_name = 'departments'
       and column_name in ('unit_check', 'weekly_target', 'fault_prefix', 'zone_techs', 'builtin_role')) end as m34_columns,
  case when exists (select 1 from applied where version = '20261217000034') then
    (select count(*) from public.departments) end                                              as m34_departments,
  -- 35 team scope: tables, leads OFF by default, team.manage granted to nobody automatically
  case when exists (select 1 from applied where version = '20261217000035') then
    to_regclass('public.teams') is not null and to_regclass('public.team_members') is not null
    and to_regclass('public.team_settings') is not null end                                    as m35_tables,
  case when exists (select 1 from applied where version = '20261217000035') then
    (select bool_and(not leads_manage_members) from public.team_settings) end                  as m35_leads_off,
  -- 36 labels: templates and resolver in place
  case when exists (select 1 from applied where version = '20261217000036') then
    (select count(*) from public.label_templates where active) end                             as m36_templates,
  case when exists (select 1 from applied where version = '20261217000036') then
    (select resolver_url from public.label_settings where id) end                              as m36_resolver,
  -- 37 moving units: log table, guard on assets, append-only log, RPC; writes only through the RPC, never anon
  case when exists (select 1 from applied where version = '20261218000037') then
    to_regclass('public.asset_transfers') is not null
    and to_regprocedure('public.transfer_asset(jsonb)') is not null
    and exists (select 1 from pg_trigger where tgname = 'trg_asset_store_guard' and tgrelid = 'public.assets'::regclass and not tgisinternal and tgenabled <> 'D')
    and exists (select 1 from pg_trigger where tgname = 'trg_append_only' and tgrelid = 'public.asset_transfers'::regclass and not tgisinternal and tgenabled <> 'D') end as m37_objects,
  case when exists (select 1 from applied where version = '20261218000037') then
    not has_table_privilege('authenticated', 'public.asset_transfers', 'insert')
    and not has_table_privilege('authenticated', 'public.asset_transfers', 'update')
    and not has_table_privilege('authenticated', 'public.asset_transfers', 'delete')
    and not has_table_privilege('anon', 'public.asset_transfers', 'select')
    and not has_function_privilege('anon', 'public.transfer_asset(jsonb)', 'execute') end     as m37_locked,
  case when exists (select 1 from applied where version = '20261218000037') then
    (select count(*) from public.asset_transfers) end                                          as m37_moves,
  -- 38 equipment search & unit history: three read-only RPCs for signed-in users only, their indexes
  case when exists (select 1 from applied where version = '20261218000038') then
    to_regprocedure('public.search_equipment(jsonb)') is not null
    and to_regprocedure('public.asset_overview(uuid)') is not null
    and to_regprocedure('public.asset_timeline(jsonb)') is not null
    and (select count(*) = 8 from pg_class where relnamespace = 'public'::regnamespace and relkind = 'i' and relname in
      ('assets_type_number_idx', 'assets_serial_lower_idx', 'stores_code_lower_idx', 'asset_faults_asset_page_idx',
       'asset_maint_fault_idx', 'asset_maint_asset_page_idx', 'asset_audits_asset_page_idx', 'checklist_audits_asset_sub_idx')) end as m38_objects,
  case when exists (select 1 from applied where version = '20261218000038') then
    has_function_privilege('authenticated', 'public.search_equipment(jsonb)', 'execute')
    and has_function_privilege('authenticated', 'public.asset_overview(uuid)', 'execute')
    and has_function_privilege('authenticated', 'public.asset_timeline(jsonb)', 'execute') end as m38_granted,
  -- 39 teams screen names, offline inspection day, assignee works on fire issues: functions, column, never anon
  case when exists (select 1 from applied where version = '20261224000039') then
    to_regprocedure('public.team_people()') is not null
    and to_regprocedure('public.my_fire_issues()') is not null
    and to_regprocedure('public.work_on_issue(uuid, public.issue_status, text)') is not null
    and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inspections' and column_name = 'performed_at')
    and position('offline_seconds' in (select prosrc from pg_proc where oid = to_regprocedure('public._submit_inspection_impl(jsonb)'))) > 0
    and not has_function_privilege('authenticated', 'public._submit_inspection_impl(jsonb)', 'execute') end as m39_objects,
  -- 40 safe quantities: functions for signed-in users only, guard on
  case when exists (select 1 from applied where version = '20261224000040') then
    coalesce(has_function_privilege('authenticated', to_regprocedure('public.save_store_quantities(jsonb)'), 'execute')
    and has_function_privilege('authenticated', to_regprocedure('public.admin_save_store(jsonb,boolean,jsonb)'), 'execute'), false)
    and exists (select 1 from pg_trigger where tgname = 'trg_quantity_wipe_guard' and tgrelid = 'public.store_equipment'::regclass and tgenabled <> 'D') end as m40_objects,
  case when exists (select 1 from applied where version = '20261225000041') then
    coalesce(has_function_privilege('authenticated', to_regprocedure('public.save_settings(jsonb)'), 'execute'), false)
    and coalesce(has_function_privilege('authenticated', to_regprocedure('public.admin_save_staff(jsonb)'), 'execute'), false)
    and coalesce(has_function_privilege('authenticated', to_regprocedure('public.my_password_is_temporary()'), 'execute'), false)
    and not coalesce(has_function_privilege('authenticated', to_regprocedure('public.mark_temporary_password(uuid)'), 'execute'), true)
    and not has_table_privilege('authenticated', 'public.app_secrets', 'select')
    and not exists (select 1 from public.staff_pins where locked_until = 'infinity')
    and (select count(*) = 3 from pg_trigger where tgname in ('trg_settings_stamp', 'trg_zone_scope_guard', 'trg_notify_unassigned') and tgenabled <> 'D') end as m41_objects,
  -- 42 work-flow fixes: new lists for signed-in users only, helpers for nobody, both guards on, one name for the app
  case when exists (select 1 from applied where version = '20261225000042') then
    coalesce(has_function_privilege('authenticated', to_regprocedure('public.issue_assignees(uuid)'), 'execute')
    and has_function_privilege('authenticated', to_regprocedure('public.my_plan_types()'), 'execute')
    and has_function_privilege('authenticated', to_regprocedure('public.maintenance_plan_history(text)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('public._repair_starts_fault(public.asset_faults,public.staff)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('public._plan_history(public.maintenance_plans)'), 'execute'), false)
    and (select count(*) from pg_trigger where tgname in ('trg_staff_back_guard', 'trg_quantity_editor') and tgenabled <> 'D') = 2
    and exists (select 1 from pg_constraint where conname = 'equipment_types_names_check')
    and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'maintenance_plans' and column_name = 'interval_history')
    and public.setting_defaults() ->> 'app_name_en' = 'Talabat Mart Facilities' end as m42_objects,
  -- 43 work sent later: one function for signed-in users, its helper for nobody, receipts read only
  case when exists (select 1 from applied where version = '20261226000043') then
    coalesce(has_function_privilege('authenticated', to_regprocedure('public.submit_work(jsonb)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('public._work_done_at(text,uuid,timestamptz)'), 'execute')
    and has_table_privilege('authenticated', to_regclass('public.work_receipts'), 'select')
    and not has_table_privilege('authenticated', to_regclass('public.work_receipts'), 'insert,update,delete'), false) end as m43_objects,
  -- past damage of the bug fixed by 40 (information only): branches where one save by the app turned a quantity into 0 that is still 0
  (select coalesce(string_agg(distinct a.entity_id || ' ' || k.key || ' ' || (k.value->>'from') || '→0 (' || a.at::date || ')', ', '), 'none')
     from public.audit_logs a cross join lateral jsonb_each(a.detail) k join public.store_equipment se on se.store_code = a.entity_id
    where a.entity = 'store_equipment' and a.action = 'update' and k.key in ('p6_qty', 'co2_qty', 'fs_qty', 'hc_total') and jsonb_typeof(k.value) = 'object'
      and k.value->>'to' = '0' and (k.value->>'from')::int > 0 and (to_jsonb(se)->>k.key)::int = 0)                      as quantities_zeroed_in_the_past,
  -- their whole recorded history (information only; the person's role, never a name), and how many branches the same person saved in that hour
  (select jsonb_agg(h order by h->>'at') from (
     select jsonb_build_object('branch', a.entity_id, 'at', to_char(a.at at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI:SS'), 'action', a.action,
              'by', coalesce((select role::text from public.staff where id = a.actor_staff), case when a.actor_auth is null then 'no account (SQL or import)' else 'unknown' end),
              'change', (select jsonb_object_agg(k.key, k.value) from jsonb_each(a.detail) k where k.key in ('p6_qty', 'co2_qty', 'fs_qty', 'hc_total')),
              'branches_saved_same_hour', (select count(distinct b.entity_id) from public.audit_logs b where b.entity = 'store_equipment'
                 and b.actor_auth is not distinct from a.actor_auth and b.at between a.at - interval '1 hour' and a.at + interval '1 hour')) as h
       from public.audit_logs a where a.entity = 'store_equipment' and a.entity_id in ('DS6', 'DS86B')) x)               as ds6_ds86b_history,
  -- what the last inspections of those two branches counted on site
  (select jsonb_agg(i order by i->>'on') from (
     select jsonb_build_object('branch', store_code, 'on', inspection_date, 'row', (select jsonb_object_agg(k.key, k.value) from jsonb_each(to_jsonb(n)) k
              where k.key ~ '^(fs|hc)_' and k.key !~ 'rmk')) as i from public.inspections n where store_code in ('DS6', 'DS86B')) y)    as ds6_ds86b_inspections,
  -- nobody gained access: the new permissions are granted to no role and no user
  (select count(*) from public.role_permissions where permission in ('team.manage', 'labels.print', 'labels.templates') and effect = 'allow')
  + (select count(*) from public.staff_permissions where permission in ('team.manage', 'labels.print', 'labels.templates') and effect = 'allow') as new_perm_grants,
  -- security: RLS on every public table, every SECURITY DEFINER function pins search_path, anon runs no new RPC
  (select bool_and(relrowsecurity) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r')  as rls_on_all_tables,
  (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%'))           as definer_without_search_path,
  (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('save_team', 'add_team_member', 'remove_team_member', 'save_label_template', 'archive_label_template', 'set_label_default', 'label_data', 'transfer_asset',
                       'search_equipment', 'asset_overview', 'asset_timeline', 'team_people', 'my_fire_issues', 'work_on_issue', 'save_store_quantities', 'admin_save_store',
                       'save_settings', 'admin_save_staff', 'mark_temporary_password', 'my_password_is_temporary', 'pin_check',
                       'issue_assignees', 'my_plan_types', 'maintenance_plan_history', 'submit_work')
     and has_function_privilege('anon', p.oid, 'execute'))                                    as anon_new_rpcs;
