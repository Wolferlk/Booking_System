#!/usr/bin/env bash
#
# Creates the DoubleTick group tables (doubletick_groups, doubletick_group_sends).
# Nothing else is touched.
#
# The SQL it runs is two CREATE TABLE IF NOT EXISTS. It does not ALTER, DROP or
# write to any existing table, and it is safe to run twice. Same connection
# handling as apply-wa-booking-groups.sh.
#
# Usage, from the apple-holidays/ directory:
#   bash prisma/sql/apply-doubletick-groups.sh --check    # show the target, run nothing
#   bash prisma/sql/apply-doubletick-groups.sh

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
echo "Action : CREATE TABLE IF NOT EXISTS doubletick_groups, doubletick_group_sends  (additive only)"

if [[ "${1:-}" == "--check" ]]; then
  echo "--check given; nothing was run."
  exit 0
fi

read -r -p "Proceed? [y/N] " reply
[[ "$reply" == "y" || "$reply" == "Y" ]] || { echo "Aborted."; exit 1; }

DATABASE_URL="$URL" npx prisma db execute \
  --file prisma/sql/2026-12-15-doubletick-groups.sql \
  --schema prisma/schema.prisma

echo "Done. Run 'npx prisma generate' if you have not already."
