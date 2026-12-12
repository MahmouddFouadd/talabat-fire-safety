#!/usr/bin/env bash
# Rebuilds supabase/setup_all.sql (one-file setup for the SQL editor) from supabase/migrations.
set -euo pipefail
cd "$(dirname "$0")/.."
{
  echo "-- ONE-FILE SETUP for the Supabase SQL Editor (alternative to the 'Deploy database & functions' GitHub Action)."
  echo "-- Safe to run more than once. Generated from supabase/migrations by scripts/build_setup_all.sh — do not edit by hand."
  for f in supabase/migrations/*.sql; do printf '\n-- ===== %s =====\n' "$f"; cat "$f"; done
} > supabase/setup_all.sql
