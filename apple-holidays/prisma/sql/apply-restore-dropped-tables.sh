#!/usr/bin/env bash
#
# Puts back the tables the 2026-12-04 deploy dropped (empty) and undoes its
# changes to the AI-call tables. See 2026-12-04-restore-dropped-tables.sql.
#
# The SQL has no DROP / TRUNCATE / DELETE / UPDATE / INSERT. It is
# CREATE TABLE IF NOT EXISTS, MODIFY ... NULL and one ADD UNIQUE KEY.
#
# The app builds its connection string from the DB_* parts in .env at runtime
# (see src/lib/prisma.ts), but the Prisma CLI only reads DATABASE_URL — so this
# script assembles the same URL and hands it to `prisma db execute` (which runs
# the file as-is; it is NOT `db push` and compares nothing).
#
# Usage, from the apple-holidays/ directory:
#   bash prisma/sql/apply-restore-dropped-tables.sh --check   # show the target, run nothing
#   bash prisma/sql/apply-restore-dropped-tables.sh           # apply (asks first)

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
if [[ "$DB_DATABASE" != "apple_booking_system" ]]; then
  echo "DB_DATABASE is '$DB_DATABASE', expected apple_booking_system. Stopping." >&2
  exit 1
fi

urlencode() { python3 -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1],safe=""))' "$1"; }

URL="mysql://$(urlencode "$DB_USERNAME"):$(urlencode "$DB_PASSWORD")@${DB_HOST}:${DB_PORT:-3306}/${DB_DATABASE}"

echo "Target : ${DB_USERNAME}@${DB_HOST}:${DB_PORT:-3306}/${DB_DATABASE}"
echo "Action : CREATE TABLE IF NOT EXISTS ops_complaints, ops_complaint_events,"
echo "         staff_notes, staff_note_recipients, tbl_te_inbound_call   (new, empty)"
echo "         MODIFY service_id/booking_ref NULL on tbl_te_feedback, tbl_te_reconfirmation, tbl_te_post_tour"
echo "         ADD UNIQUE KEY uk_schedule on tbl_te_feedback (last; may say 'Duplicate key name' on a re-run)"
echo "         No DROP / TRUNCATE / DELETE / UPDATE / INSERT."

if [[ "${1:-}" == "--check" ]]; then
  echo "--check given; nothing was run."
  exit 0
fi

read -r -p "Proceed? [y/N] " reply
[[ "$reply" == "y" || "$reply" == "Y" ]] || { echo "Aborted."; exit 1; }

DATABASE_URL="$URL" npx prisma db execute \
  --file prisma/sql/2026-12-04-restore-dropped-tables.sql \
  --schema prisma/schema.prisma

echo
echo "Done. Check (read-only):"
cat <<'SQL'
  SELECT table_name FROM information_schema.tables
   WHERE table_schema='apple_booking_system'
     AND table_name IN ('ops_complaints','ops_complaint_events','staff_notes','staff_note_recipients','tbl_te_inbound_call');
SQL
