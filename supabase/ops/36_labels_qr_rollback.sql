-- ROLLBACK of migration 36 (QR labels) — run ONLY if the owner decides to go back to the app without saved label templates.
-- Not a migration: run by hand in the SQL editor, after approval and after a backup (Backup workflow, or export below).
--
-- What it does: removes the label RPCs, the four label tables and the two label permissions, so the database is as it was
-- before migration 36. The app keeps printing: without these tables it uses the built-in A4 plate and the production
-- Worker address (the same fallback it has before migration 36 is applied).
-- What it never touches: units, faults, maintenance, audits, staff, roles, the audit log (the label rows' history stays there).
-- Printed QR codes keep working: they hold only "<resolver>/u/<unit id>" and the Worker route /u/<id> is not part of
-- this migration — never remove that route while printed labels exist.
--
-- It STOPS and changes nothing when:
--   • any role or user still has labels.print / labels.templates (granted, denied or scoped) — the admin removes those first,
--     on purpose, so nobody's access changes silently;
--   • the admin saved templates, defaults or changed the QR address — unless this session confirms that they may be
--     discarded:   set app.rollback36_discard = 'yes';   (export them first, e.g.:
--     select jsonb_agg(t) from public.label_templates t;  select jsonb_agg(d) from public.label_defaults d;
--     select jsonb_agg(d) from public.label_type_defaults d;  select * from public.label_settings;)
-- Re-applying migration 36 afterwards is safe (idempotent): it recreates the tables with the built-in template only.
begin;
do $$
declare v_custom boolean;
begin
  if exists (select 1 from public.role_permissions where permission in ('labels.print', 'labels.templates'))
     or exists (select 1 from public.staff_permissions where permission in ('labels.print', 'labels.templates'))
     or exists (select 1 from public.staff_scopes where permission in ('labels.print', 'labels.templates')) then
    raise exception 'ROLLBACK_BLOCKED: a role or user still has a label permission — remove it from Roles & permissions first';
  end if;
  v_custom := exists (select 1 from public.label_templates where created_by is not null or updated_by is not null)
           or exists (select 1 from public.label_defaults)
           or exists (select 1 from public.label_type_defaults)
           or exists (select 1 from public.label_settings where resolver_url <> 'https://talabat-maintenan.mafsm1133.workers.dev');
  if v_custom and coalesce(current_setting('app.rollback36_discard', true), '') <> 'yes' then
    raise exception 'ROLLBACK_BLOCKED: saved label templates / defaults / QR address exist — export them, then set app.rollback36_discard = ''yes''';
  end if;
end $$;

drop function if exists public.save_label_template(jsonb);
drop function if exists public.archive_label_template(jsonb);
drop function if exists public.set_label_default(jsonb);
drop function if exists public.label_data(text, uuid[]);
drop table if exists public.label_type_defaults;
drop table if exists public.label_defaults;
drop table if exists public.label_templates;
drop table if exists public.label_settings;
drop function if exists public._label_spec_problem(jsonb);
drop function if exists public._label_settings_touch();
delete from public.permissions where code in ('labels.print', 'labels.templates');
commit;
