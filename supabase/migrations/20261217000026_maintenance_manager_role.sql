-- New role: maintenance manager (own migration: an enum value must be committed before other migrations use it).
-- Permissions do NOT come from the name alone: what a manager may see and approve is set per person in
-- manager_scopes (sections, zones, branches; deny wins) and by the mm_* settings — see migration 27.
alter type public.app_role add value if not exists 'maintenance_manager';
