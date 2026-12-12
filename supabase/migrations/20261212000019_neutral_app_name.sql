-- ═══════════════════════════════════════════════════════════════════
-- One platform for every technical area: the default app name is no longer fire-safety only.
-- Only replaces the ORIGINAL seeded defaults (migration 03); a name the admin changed in Settings is kept.
-- Reversible: run the same updates with the two values swapped. Safe to run more than once.
-- ═══════════════════════════════════════════════════════════════════
update public.app_settings set value = '"إدارة الصيانة والسلامة"'::jsonb, updated_at = now()
 where key = 'app_name_ar' and value = '"إدارة السلامة من الحريق"'::jsonb;
update public.app_settings set value = '"Maintenance & Safety"'::jsonb, updated_at = now()
 where key = 'app_name_en' and value = '"Fire Safety Management"'::jsonb;
