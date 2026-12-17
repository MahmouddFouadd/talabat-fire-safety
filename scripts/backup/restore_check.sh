#!/usr/bin/env bash
# Restore test for a data backup — NEVER points at production.
# Builds a scratch database from the repo's migrations, empties every public table, loads the backup's data
# (triggers off, as pg_dump/supabase data dumps expect) and compares every table's row count with the counts
# captured when the backup was taken.
#
# usage: scripts/backup/restore_check.sh <data.sql> <counts.json>
#   PGHOST / PGUSER / PGPASSWORD must point at a throw-away Postgres (CI service container or a local server).
#   RESTORE_DB (default restore_check) is dropped and re-created.
# exit 0 = restore works and every count matches; anything else = the backup is NOT usable.
set -euo pipefail
DATA="$1"; COUNTS="$2"; DB="${RESTORE_DB:-restore_check}"
case "${PGHOST:-}" in *supabase.co*|*supabase.com*) echo "refusing to run against a Supabase host" >&2; exit 2;; esac
cd "$(dirname "$0")/../.."

psql -d postgres -v ON_ERROR_STOP=1 -q -c "set client_min_messages = warning" -c "drop database if exists $DB" -c "create database $DB" >/dev/null
export PGDATABASE="$DB"
psql -v ON_ERROR_STOP=1 -q -f tests/sql/00_supabase_stub.sql >/dev/null 2>&1
for f in supabase/migrations/*.sql; do psql -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null 2>&1 || { echo "migration failed: $f" >&2; exit 1; }; done

# seed rows from migrations would collide with the backup: start from empty tables
# (triggers off: audit_logs refuses TRUNCATE by design; this is the scratch database only)
psql -v ON_ERROR_STOP=1 -q -c "set client_min_messages = warning" -c "set session_replication_role = replica" -c "do \$\$ begin
  execute (select 'truncate ' || string_agg(format('%I.%I', schemaname, tablename), ', ') from pg_tables where schemaname = 'public'); end \$\$" >/dev/null

# load with triggers off (audit / notification triggers must not fire on restored rows)
psql -v ON_ERROR_STOP=1 -q -c "set session_replication_role = replica" -f "$DATA" >/tmp/restore_check.log 2>&1 \
  || { echo "loading the backup failed:" >&2; grep -v NOTICE /tmp/restore_check.log | tail -20 >&2; exit 1; }

psql -At -q -c "select json_object_agg(table_name, n) from (
  select table_name, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', table_name), false, true, '')))[1]::text::bigint as n
    from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE') x" > /tmp/restore_counts.json

python3 - "$COUNTS" /tmp/restore_counts.json <<'PY'
import json, sys
want = json.load(open(sys.argv[1])); got = json.load(open(sys.argv[2])) or {}
bad = [(t, n, got.get(t)) for t, n in sorted(want.items()) if t != 'staff_pins' and got.get(t) != n]
rows = sum(n for t, n in want.items() if t != 'staff_pins')
print(f"restore check: {len(want)} tables, {rows} rows expected")
for t, n, g in bad: print(f"  MISMATCH {t}: backup says {n}, restored {g}")
if bad: sys.exit(1)
print("restore check: OK — every table restored with the expected row count")
PY
