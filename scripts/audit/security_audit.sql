-- Read-only security audit of the public schema and storage (safe on Production: SELECT only).
-- Each section returns the rows that need attention; an empty result is the pass.
\echo '== 1. tables without row level security'
select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') and not c.relrowsecurity order by 1;
\echo '== 2. anon has any privilege on a public table / view'
select table_name, string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants
 where grantee = 'anon' and table_schema = 'public' group by 1 order by 1;
\echo '== 3. authenticated can DELETE / TRUNCATE directly (RLS still applies to DELETE; TRUNCATE bypasses it)'
select table_name, string_agg(privilege_type, ',') from information_schema.role_table_grants
 where grantee = 'authenticated' and table_schema = 'public' and privilege_type in ('DELETE','TRUNCATE') group by 1 order by 1;
\echo '== 4. SECURITY DEFINER functions without a pinned search_path'
select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
   and not exists (select 1 from unnest(coalesce(p.proconfig,'{}')) c where c like 'search_path=%') order by 1;
\echo '== 5. functions anon can execute'
select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')
   and p.prorettype <> 'trigger'::regtype order by 1;
\echo '== 6. internal helpers (name starts with _) that authenticated can execute'
select p.oid::regprocedure, p.prosecdef from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like '\_%'
   and has_function_privilege('authenticated', p.oid, 'execute') and p.prorettype <> 'trigger'::regtype order by 1;
\echo '== 7. write policies that allow every row (using/with check = true)'
select tablename, policyname, cmd, roles from pg_policies where schemaname = 'public' and cmd <> 'SELECT'
   and (coalesce(qual,'') = 'true' or coalesce(with_check,'') = 'true') order by 1;
\echo '== 8. audit log: who can change or remove entries'
select grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and table_name = 'audit_logs'
   and privilege_type in ('UPDATE','DELETE','TRUNCATE','INSERT') and grantee in ('anon','authenticated','public') order by 1, 2;
\echo '== 9. storage policies'
select policyname, cmd, roles, left(coalesce(qual, with_check, ''), 160) as rule from pg_policies where schemaname = 'storage' order by 1;
\echo '== 10. tables readable by every signed-in user (SELECT policy using true)'
select tablename, policyname from pg_policies where schemaname = 'public' and cmd = 'SELECT' and coalesce(qual,'') = 'true' order by 1;
