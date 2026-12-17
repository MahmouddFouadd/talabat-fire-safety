-- READ-ONLY — why do (or don't) people receive in-app notifications? Changes nothing.
-- One row per check; "value" is what production has, "why it matters" says what it means for notifications.
select 'notifications ever sent' as check, (select count(*) from notifications)::text as value,
       'all notifications are created by events: a refrigeration/AC fault, its status, a closing request, an audit — and (from migration 29) a fire-safety issue' as why_it_matters
union all select 'notifications by kind', coalesce((select string_agg(kind || '=' || n, ', ') from (select kind, count(*) n from notifications group by kind) x), 'none'), ''
union all select 'refrigeration/AC faults ever reported', (select count(*) from asset_faults)::text,
       'no fault = no fault notification. Faults are reported by a branch manager (or the admin)'
union all select 'fire-safety issues (all / last 30 days)', (select count(*) || ' / ' || count(*) filter (where created_at > now() - interval '30 days') from issues),
       'before migration 29 these never produced notifications'
union all select 'active users by role', (select string_agg(role::text || '=' || n, ', ' order by role::text) from (select role, count(*) n from staff where active group by role) x),
       'branch_manager = 0 → nobody can report a fault; refrigeration_tech/ac_tech = 0 → nobody receives one'
union all select 'active users without a login', (select count(*) from staff where active and auth_user_id is null)::text,
       'notifications are stored for them but they cannot sign in to read them'
union all select 'refrigeration/AC technicians with no zone (zone_technicians)',
       (select count(*) from staff s where s.active and s.role::text in ('refrigeration_tech', 'ac_tech')
           and not exists (select 1 from zone_technicians z where z.staff_id = s.id))::text,
       'a new fault goes to the technicians of the branch''s zone and section — without a zone they get nothing'
union all select 'zones with no refrigeration technician', (select count(*) from zones z where z.active and not exists (select 1 from zone_technicians t where t.zone_id = z.id and t.discipline = 'refrigeration'))::text, ''
union all select 'zones with no AC technician', (select count(*) from zones z where z.active and not exists (select 1 from zone_technicians t where t.zone_id = z.id and t.discipline = 'ac'))::text, ''
union all select 'branch managers without a branch', (select count(*) from staff where active and role::text = 'branch_manager' and branch_code is null)::text,
       'they cannot report faults, so they never get status updates'
union all select 'maintenance managers with no scope', (select count(*) from staff s where s.active and s.role::text = 'maintenance_manager'
           and not exists (select 1 from manager_scopes m where m.staff_id = s.id and m.effect = 'allow'))::text,
       'managers get new faults / audits only inside their scope'
union all select 'unread for more than 24 h', (select count(*) from notifications where read_at is null and created_at < now() - interval '24 hours')::text,
       'sent but nobody opened the app — there is no push / SMS / e-mail channel'
union all select 'fire technicians: active / with a login', (select count(*) || ' / ' || count(*) filter (where auth_user_id is not null) from staff where active and role::text = 'technician'),
       'from migration 29 they get fire-safety issue notifications for the branches they cover'
union all select 'setting notify_managers_on_fault', coalesce((select value::text from app_settings where key = 'notify_managers_on_fault'), 'missing'), ''
union all select 'migration 29 (fire notifications) applied',
       (select exists (select 1 from supabase_migrations.schema_migrations where version = '20261217000029'))::text, '';
