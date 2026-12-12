-- ═══════════════════════════════════════════════════════════════════
-- New roles (own migration: an enum value must be committed before other migrations use it).
--   technician          = Fire Safety Technician (unchanged: weekly fire-safety inspections)
--   branch_manager      = reports refrigeration faults for their own branch
--   refrigeration_tech  = refrigeration audits / repairs in the zones assigned to them
--   ac_tech             = periodic AC maintenance in the zones assigned to them
-- Code that compares with the new values uses role::text, so it also works when every
-- migration runs in one transaction (setup_all.sql in the SQL editor).
-- ═══════════════════════════════════════════════════════════════════
alter type public.app_role add value if not exists 'branch_manager';
alter type public.app_role add value if not exists 'refrigeration_tech';
alter type public.app_role add value if not exists 'ac_tech';
