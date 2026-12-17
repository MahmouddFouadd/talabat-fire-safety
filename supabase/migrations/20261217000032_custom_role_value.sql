-- Migration 32 — role value "custom": a user whose access comes only from the roles and permissions the admin
-- configures in the app (migration 33). Must be its own migration: a new enum value cannot be used in the same
-- transaction that adds it. Safe to run again.
alter type public.app_role add value if not exists 'custom';
