#!/usr/bin/env bash
# Test databases only (PGHOST etc. from the environment). setup_all.sql must
#   1. be exactly what build_setup_all.sh makes from the migrations,
#   2. build, in one go like the SQL Editor sends it, the same database as the migrations one by one,
#   3. refuse a database in use (by this app or another one), without changing it.
set -euo pipefail
cd "$(dirname "$0")/.."
case "${PGHOST:-}" in *supabase.co*|*supabase.com*) echo "refusing to run against a Supabase host" >&2; exit 2;; esac
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
bash scripts/build_setup_all.sh "$t/setup.sql"
cmp "$t/setup.sql" supabase/setup_all.sql || { echo "setup_all.sql is out of date: run scripts/build_setup_all.sh"; exit 1; }
[ "$(grep -ciE '^[[:space:]]*(begin|commit|rollback)[[:space:]]*;[[:space:]]*$' supabase/setup_all.sql)" = 2 ] || { echo "setup_all.sql must be one transaction (a migration opens or ends its own)"; exit 1; }
P="psql -v ON_ERROR_STOP=1 -q"
for d in setup_one setup_all; do
  psql -q -d postgres -c "drop database if exists $d" -c "create database $d"
  $P -d $d -f tests/sql/00_supabase_stub.sql >/dev/null 2>&1
done
for f in supabase/migrations/*.sql; do $P -d setup_one -f "$f" >/dev/null 2>&1 || { echo "failed: $f"; exit 1; }; done
# the CLI can leave its history table behind, empty, in a new project
$P -d setup_all -c "create schema supabase_migrations; create table supabase_migrations.schema_migrations(version text primary key, statements text[], name text)"
$P -d setup_all -f supabase/setup_all.sql >/dev/null 2>"$t/err" || { echo "setup_all.sql failed on an empty project"; tail -5 "$t/err"; exit 1; }
dump() { pg_dump -d "$1" --schema=public --schema=storage --schema-only | grep -vE '^(--|\\(un)?restrict)'; }
dump setup_one > "$t/a"; dump setup_all > "$t/b"
diff "$t/a" "$t/b" > "$t/d" || { echo "setup_all.sql builds a different database:"; head -20 "$t/d"; exit 1; }
rows() { psql -Atq -d "$1" -c "select string_agg(format('select %L, count(*) from public.%I', relname, relname), ' union all ' order by relname) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'" | psql -Atq -d "$1" | sort; }
rows setup_one > "$t/a"; rows setup_all > "$t/b"; diff "$t/a" "$t/b"
want=$(ls supabase/migrations/*.sql | wc -l); got=$(psql -Atq -d setup_all -c "select count(*) from supabase_migrations.schema_migrations"); [ "$want" = "$got" ]
psql -q -d postgres -c "drop database if exists setup_other" -c "create database setup_other"
$P -d setup_other -f tests/sql/00_supabase_stub.sql >/dev/null 2>&1; $P -d setup_other -c "create table public.orders(id int); insert into public.orders values (1); grant select on public.orders to anon"
# a project in use (with and without the migrations table): refused, nothing changed
for d in setup_all setup_one setup_other; do
  [ $d = setup_other ] || psql -q -d $d -c "update public.store_equipment set p6_qty = 77" -c "create or replace function public.cairo_today() returns date language sql stable as \$\$ select date '2000-01-01' \$\$"
  pg_dump -d $d | grep -vE '^\\(un)?restrict' > "$t/before"
  # without ON_ERROR_STOP too: the transaction must protect the data by itself
  psql -q -d $d -f supabase/setup_all.sql > "$t/out" 2>&1 || true
  grep -q SETUP_REFUSED "$t/out" || { echo "setup_all.sql did not refuse a project in use"; exit 1; }
  pg_dump -d $d | grep -vE '^\\(un)?restrict' > "$t/after"; cmp "$t/before" "$t/after" || { echo "setup_all.sql changed a project in use"; exit 1; }
done
psql -q -d postgres -c "drop database setup_one" -c "drop database setup_all" -c "drop database setup_other"
echo "setup_all.sql OK: current, same database as $want migrations, refuses a project in use"
