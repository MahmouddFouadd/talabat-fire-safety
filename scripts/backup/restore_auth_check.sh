#!/usr/bin/env bash
# Restore test for the logins file (auth.sql) — NEVER points at production.
# Supabase's own auth tables cannot be built here, so scratch tables with the same names and columns are made from the
# file itself. The test proves that the file loads completely, holds as many logins as production had, keeps their
# password hashes, and has the login of every staff member of the restored data.
#
# usage: scripts/backup/restore_auth_check.sh <auth.sql> [expected number of logins]
#   run it after restore_check.sh: the staff list is read from its database (RESTORE_DB, default restore_check).
#   PGHOST / PGUSER / PGPASSWORD must point at a throw-away Postgres. AUTH_DB (default restore_auth_check) is re-created.
set -euo pipefail
AUTH="$1"; WANT="${2:-}"; DB="${AUTH_DB:-restore_auth_check}"; DATA_DB="${RESTORE_DB:-restore_check}"
case "${PGHOST:-}" in *supabase.co*|*supabase.com*) echo "refusing to run against a Supabase host" >&2; exit 2;; esac
[ "$DB" != "$DATA_DB" ] || { echo "AUTH_DB and RESTORE_DB must differ" >&2; exit 2; }
WORK=$(mktemp -d); trap 'rm -rf "$WORK"; psql -d postgres -q -c "set client_min_messages = warning" -c "drop database if exists $DB" >/dev/null || true' EXIT   # password hashes do not stay behind

python3 - "$AUTH" > "$WORK/schema.sql" <<'PY'
import re, sys
print('create schema auth;')
for line in open(sys.argv[1], encoding='utf-8'):
    m = re.match(r'^COPY "?auth"?\."?(\w+)"? \((.*)\) FROM stdin;$', line.rstrip('\n'))
    if m: print(f'create table auth."{m[1]}" (' + ', '.join(c.strip() + ' text' for c in m[2].split(',')) + ');')
    s = re.match(r"""^SELECT pg_catalog\.setval\('"?auth"?\."?(\w+)"?'""", line)
    if s: print(f'create sequence auth."{s[1]}";')
PY
grep -q 'auth."users"' "$WORK/schema.sql" || { echo "auth.sql holds no logins (auth.users is missing)" >&2; exit 1; }

psql -d postgres -v ON_ERROR_STOP=1 -q -c "set client_min_messages = warning" -c "drop database if exists $DB" -c "create database $DB" >/dev/null
psql -d "$DB" -v ON_ERROR_STOP=1 -q -f "$WORK/schema.sql" >/dev/null
psql -d "$DB" -v ON_ERROR_STOP=1 -q -f "$AUTH" >/dev/null 2>"$WORK/log" || { echo "loading auth.sql failed:" >&2; grep -o '^psql.*ERROR:.*' "$WORK/log" | cut -c1-200 | tail -5 >&2; exit 1; }

got=$(psql -d "$DB" -Atq -c "select count(*) from auth.users")
if [ -n "$WANT" ] && [ "$got" != "$WANT" ]; then echo "MISMATCH logins: backup says $WANT, restored $got" >&2; exit 1; fi
hashes=$(psql -d "$DB" -Atq -c "select count(*) from auth.users where coalesce(encrypted_password, '') <> ''")
[ "$hashes" -gt 0 ] || { echo "no login has a password hash" >&2; exit 1; }
psql -d "$DATA_DB" -Atq -c "select auth_user_id from public.staff where auth_user_id is not null" | sort > "$WORK/staff"
psql -d "$DB" -Atq -c "select id from auth.users" | sort > "$WORK/users"
lost=$(comm -23 "$WORK/staff" "$WORK/users" | wc -l)
[ "$lost" -eq 0 ] || { echo "$lost staff members have no login in auth.sql" >&2; exit 1; }
echo "restore check (logins): OK — $got logins, $hashes with a password, every linked staff member found"
