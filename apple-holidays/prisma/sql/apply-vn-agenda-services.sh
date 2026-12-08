#!/usr/bin/env bash
#
# Creates the `agenda_item_services` table (Vietnam agenda services — transport,
# restaurant, hotel, day cruise and tickets booked per movement) and the
# `agenda_service_requests` table (booking requests emailed to suppliers, with
# their answers from the confirmation link).
#
# The app builds its connection string from the DB_* parts in .env at runtime
# (see src/lib/prisma.ts), but the Prisma CLI only reads DATABASE_URL — so this
# script assembles the same URL and hands it to `prisma db execute`.
#
# Also `vn_suppliers` (the VN Suppliers page directory).
#
# The SQL it runs is three CREATE TABLE IF NOT EXISTS statements. It does not
# ALTER, DROP or write to any existing table, and it is safe to run twice.
#
# Usage, from the apple-holidays/ directory:
#   bash prisma/sql/apply-vn-agenda-services.sh
#   bash prisma/sql/apply-vn-agenda-services.sh --check    # show the target, run nothing

set -euo pipefail

cd "$(dirname "$0")/../.."

env_value() {
  grep -E "^${1}=" .env | head -n1 | cut -d= -f2- | tr -d '"' | tr -d "\r" | xargs
}

DB_HOST="$(env_value DB_HOST)"
DB_PORT="$(env_value DB_PORT)"
DB_DATABASE="$(env_value DB_DATABASE)"
DB_USERNAME="$(env_value DB_USERNAME)"
DB_PASSWORD="$(env_value DB_PASSWORD)"

if [[ -z "$DB_HOST" || -z "$DB_DATABASE" || -z "$DB_USERNAME" ]]; then
  echo "Could not read DB_HOST / DB_DATABASE / DB_USERNAME from .env" >&2
  exit 1
fi

urlencode() { python3 -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1],safe=""))' "$1"; }

URL="mysql://$(urlencode "$DB_USERNAME"):$(urlencode "$DB_PASSWORD")@${DB_HOST}:${DB_PORT:-3306}/${DB_DATABASE}"

echo "Target : ${DB_USERNAME}@${DB_HOST}:${DB_PORT:-3306}/${DB_DATABASE}"
echo "Action : CREATE TABLE IF NOT EXISTS agenda_item_services, agenda_service_requests, vn_suppliers  (additive only)"

if [[ "${1:-}" == "--check" ]]; then
  echo "--check given; nothing was run."
  exit 0
fi

read -r -p "Proceed? [y/N] " reply
[[ "$reply" == "y" || "$reply" == "Y" ]] || { echo "Aborted."; exit 1; }

for f in prisma/sql/2026-12-08-vn-agenda-services.sql prisma/sql/2026-12-08-vn-service-requests.sql prisma/sql/2026-12-08-vn-suppliers.sql; do
  echo "Running $f"
  DATABASE_URL="$URL" npx prisma db execute --file "$f" --schema prisma/schema.prisma
done

echo "Done. Run 'npx prisma generate' if you have not already."
