-- ═══════════════════════════════════════════════════════════════════
-- READ-ONLY diagnostics for the owner to run in the Supabase SQL Editor (production).
-- Every statement is a SELECT (or catalog read). Nothing is changed. No secrets, PINs or
-- phone numbers are returned. Run the whole file; each block returns one JSON row
-- labelled with its number. Send back the results (copy the output) to continue.
-- ═══════════════════════════════════════════════════════════════════

-- Q1. Which migrations are applied? (is 22 / 23 / 24 there?) — Supabase migration history.
--     If this one errors ("does not exist"), the project was migrated by hand: skip it, Q2 answers the same question for 24.
select 'Q1_migrations' as q, coalesce(jsonb_agg(version order by version), '[]') as result
  from supabase_migrations.schema_migrations;

-- Q2. Do the migration-24 objects exist? (false = migration 24 not applied yet)
select 'Q2_m24_objects' as q, jsonb_build_object(
  'audit_templates', to_regclass('public.audit_templates') is not null,
  'checklist_audits', to_regclass('public.checklist_audits') is not null,
  'save_checklist_audit', to_regprocedure('public.save_checklist_audit(jsonb)') is not null,
  'asset_faults.source_audit_id', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'asset_faults' and column_name = 'source_audit_id')) as result;

-- Q3. RLS on every public table (expect true for all)
select 'Q3_rls' as q, jsonb_object_agg(c.relname, c.relrowsecurity) as result
  from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r';

-- Q4. Direct write grants to the API roles on public tables (expect only the few admin-managed tables)
select 'Q4_write_grants' as q, coalesce(jsonb_agg(distinct table_name || ':' || grantee || ':' || privilege_type), '[]') as result
  from information_schema.role_table_grants
 where table_schema = 'public' and grantee in ('anon', 'authenticated', 'PUBLIC') and privilege_type in ('INSERT', 'UPDATE', 'DELETE');

-- Q5. SECURITY DEFINER functions without a fixed search_path (expect empty)
select 'Q5_definer_no_search_path' as q, coalesce(jsonb_agg(p.proname), '[]') as result
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%');

-- Q6. Data health: stores, assets, plans, records (counts only)
select 'Q6_data_health' as q, jsonb_build_object(
  'stores', (select count(*) from public.stores), 'stores_inactive', (select count(*) from public.stores where not active),
  'stores_without_zone', (select count(*) from public.stores where zone_id is null and active),
  'assets', (select count(*) from public.assets), 'assets_inactive', (select count(*) from public.assets where not active),
  'assets_in_inactive_stores', (select count(*) from public.assets a join public.stores s on s.store_code = a.store_code where not s.active and a.active),
  'assets_by_type', (select jsonb_object_agg(type_code, n) from (select type_code, count(*) n from public.assets group by 1) x),
  'active_assets_without_active_plan', (select count(*) from public.assets a where a.active and not exists (select 1 from public.maintenance_plans p where p.type_code = a.type_code and p.active)),
  'plans', (select jsonb_object_agg(type_code, interval_days) from public.maintenance_plans),
  'asset_maintenance', (select jsonb_object_agg(kind, n) from (select kind, count(*) n from public.asset_maintenance group by 1) x),
  'asset_audits', (select count(*) from public.asset_audits), 'faults_by_status', (select jsonb_object_agg(status, n) from (select status, count(*) n from public.asset_faults group by 1) x)) as result;

-- Q7. Staff, roles and zone assignments (no names / phones)
select 'Q7_staff_roles' as q, jsonb_build_object(
  'roles', (select jsonb_object_agg(role::text, jsonb_build_object('total', t, 'active', a)) from (select role, count(*) t, count(*) filter (where active) a from public.staff group by 1) x),
  'branch_managers_without_branch', (select count(*) from public.staff where role::text = 'branch_manager' and active and branch_code is null),
  'rf_ac_techs_without_zone', (select count(*) from public.staff s where s.role::text in ('refrigeration_tech', 'ac_tech') and s.active
                                and not exists (select 1 from public.zone_technicians z where z.staff_id = s.id)),
  'zone_assignments', (select jsonb_object_agg(discipline, jsonb_build_object('rows', r, 'zones', z, 'techs', t)) from
                        (select discipline, count(*) r, count(distinct zone_id) z, count(distinct staff_id) t from public.zone_technicians group by 1) x),
  'assignments_to_inactive_staff', (select count(*) from public.zone_technicians z join public.staff s on s.id = z.staff_id where not s.active),
  'staff_zone_id_without_assignment', (select count(*) from public.staff s where s.role::text in ('refrigeration_tech', 'ac_tech') and s.zone_id is not null
                        and not exists (select 1 from public.zone_technicians z where z.staff_id = s.id and z.zone_id = s.zone_id))) as result;

-- Q8. Orphans / integrity (expect zeros)
select 'Q8_orphans' as q, jsonb_build_object(
  'photos_without_record', (select count(*) from public.asset_photos p where
        (p.record_kind = 'fault' and not exists (select 1 from public.asset_faults f where f.id = p.record_id))
     or (p.record_kind = 'maintenance' and not exists (select 1 from public.asset_maintenance m where m.id = p.record_id))
     or (p.record_kind = 'audit' and not exists (select 1 from public.asset_audits a where a.id = p.record_id))),
  'photos_without_storage_file', (select count(*) from public.asset_photos p where not exists (select 1 from storage.objects o where o.bucket_id = 'maintenance' and o.name = p.path)),
  'storage_files_not_linked_older_than_1_day', (select count(*) from storage.objects o where o.bucket_id = 'maintenance' and o.created_at < now() - interval '1 day'
     and not exists (select 1 from public.asset_photos p where p.path = o.name)),
  'faults_store_differs_from_unit', (select count(*) from public.asset_faults f join public.assets a on a.id = f.asset_id where f.store_code <> a.store_code),
  'duplicate_asset_numbers', (select count(*) from (select store_code, type_code, number from public.assets group by 1, 2, 3 having count(*) > 1) d)) as result;

-- Q9. Storage bucket settings and policies
select 'Q9_storage' as q, jsonb_build_object(
  'bucket', (select to_jsonb(b) - 'owner' - 'owner_id' from storage.buckets b where b.id = 'maintenance'),
  'policies', (select jsonb_agg(policyname || ':' || cmd) from pg_policies where schemaname = 'storage' and tablename = 'objects')) as result;

-- Q10. Scheduler availability (pg_cron installed? jobs?)
select 'Q10_scheduler' as q, jsonb_build_object(
  'extensions', (select jsonb_agg(extname || ' ' || extversion) from pg_extension),
  'pg_cron_available', exists (select 1 from pg_available_extensions where name = 'pg_cron'),
  'cron_job_table_exists', to_regclass('cron.job') is not null) as result;
-- only if cron_job_table_exists = true, also run:  select jobname, schedule, active from cron.job;

-- Q11. Audit log health (protected? recent activity) — counts only
select 'Q11_audit_log' as q, jsonb_build_object(
  'triggers', (select jsonb_agg(tgname) from pg_trigger where tgrelid = 'public.audit_logs'::regclass and not tgisinternal),
  'rows_last_30d', (select count(*) from public.audit_logs where at > now() - interval '30 days'),
  'by_action_last_30d', (select jsonb_object_agg(action, n) from (select action, count(*) n from public.audit_logs where at > now() - interval '30 days' group by 1) x)) as result;
