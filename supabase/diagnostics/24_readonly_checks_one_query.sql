-- READ-ONLY. One query, one result (the Supabase SQL Editor shows only the last statement's output).
-- Same checks as 24_readonly_checks.sql (Q2–Q11). Nothing is changed; no names, phones or PINs are returned.
select jsonb_pretty(jsonb_build_object(
 'Q2_m24_objects', jsonb_build_object(
   'audit_templates', to_regclass('public.audit_templates') is not null,
   'checklist_audits', to_regclass('public.checklist_audits') is not null,
   'save_checklist_audit', to_regprocedure('public.save_checklist_audit(jsonb)') is not null),
 'Q3_tables_without_rls', (select coalesce(jsonb_agg(c.relname), '[]') from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
 'Q4_write_grants', (select coalesce(jsonb_agg(distinct table_name || ':' || grantee || ':' || privilege_type), '[]') from information_schema.role_table_grants
   where table_schema = 'public' and grantee in ('anon', 'authenticated', 'PUBLIC') and privilege_type in ('INSERT', 'UPDATE', 'DELETE')),
 'Q5_definer_no_search_path', (select coalesce(jsonb_agg(p.proname), '[]') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')),
 'Q6_data_health', jsonb_build_object(
   'stores', (select count(*) from public.stores), 'stores_inactive', (select count(*) from public.stores where not active),
   'active_stores_without_zone', (select count(*) from public.stores where zone_id is null and active),
   'assets', (select count(*) from public.assets), 'assets_inactive', (select count(*) from public.assets where not active),
   'active_assets_in_inactive_stores', (select count(*) from public.assets a join public.stores s on s.store_code = a.store_code where not s.active and a.active),
   'assets_by_type', (select jsonb_object_agg(type_code, n) from (select type_code, count(*) n from public.assets group by 1) x),
   'active_assets_without_active_plan', (select count(*) from public.assets a where a.active and not exists (select 1 from public.maintenance_plans p where p.type_code = a.type_code and p.active)),
   'plans_interval_days', (select jsonb_object_agg(type_code, interval_days) from public.maintenance_plans),
   'asset_maintenance', (select jsonb_object_agg(kind, n) from (select kind, count(*) n from public.asset_maintenance group by 1) x),
   'asset_audits', (select count(*) from public.asset_audits),
   'faults_by_status', (select jsonb_object_agg(status, n) from (select status, count(*) n from public.asset_faults group by 1) x)),
 'Q7_staff_roles', jsonb_build_object(
   'roles', (select jsonb_object_agg(role::text, jsonb_build_object('total', t, 'active', a)) from (select role, count(*) t, count(*) filter (where active) a from public.staff group by 1) x),
   'branch_managers_without_branch', (select count(*) from public.staff where role::text = 'branch_manager' and active and branch_code is null),
   'rf_ac_techs_without_zone', (select count(*) from public.staff s where s.role::text in ('refrigeration_tech', 'ac_tech') and s.active
                                 and not exists (select 1 from public.zone_technicians z where z.staff_id = s.id)),
   'zone_assignments', (select jsonb_object_agg(discipline, jsonb_build_object('rows', r, 'zones', z, 'techs', t)) from
                         (select discipline, count(*) r, count(distinct zone_id) z, count(distinct staff_id) t from public.zone_technicians group by 1) x),
   'assignments_to_inactive_staff', (select count(*) from public.zone_technicians z join public.staff s on s.id = z.staff_id where not s.active)),
 'Q8_orphans', jsonb_build_object(
   'photos_without_record', (select count(*) from public.asset_photos p where
        (p.record_kind = 'fault' and not exists (select 1 from public.asset_faults f where f.id = p.record_id))
     or (p.record_kind = 'maintenance' and not exists (select 1 from public.asset_maintenance m where m.id = p.record_id))
     or (p.record_kind = 'audit' and not exists (select 1 from public.asset_audits a where a.id = p.record_id))),
   'photos_without_storage_file', (select count(*) from public.asset_photos p where not exists (select 1 from storage.objects o where o.bucket_id = 'maintenance' and o.name = p.path)),
   'unlinked_storage_files_older_than_1_day', (select count(*) from storage.objects o where o.bucket_id = 'maintenance' and o.created_at < now() - interval '1 day'
     and not exists (select 1 from public.asset_photos p where p.path = o.name)),
   'duplicate_asset_numbers', (select count(*) from (select store_code, type_code, number from public.assets group by 1, 2, 3 having count(*) > 1) d)),
 'Q9_storage', jsonb_build_object(
   'bucket', (select jsonb_build_object('public', b.public, 'size_limit', b.file_size_limit, 'mime', b.allowed_mime_types) from storage.buckets b where b.id = 'maintenance'),
   'policies', (select jsonb_agg(policyname || ':' || cmd) from pg_policies where schemaname = 'storage' and tablename = 'objects')),
 'Q10_scheduler', jsonb_build_object(
   'extensions', (select jsonb_agg(extname || ' ' || extversion) from pg_extension),
   'pg_cron_available', exists (select 1 from pg_available_extensions where name = 'pg_cron'),
   'cron_job_table_exists', to_regclass('cron.job') is not null)
)) as result;
