#!/usr/bin/env bash
#
# Safe deploy for the OPS app on the server. Use this instead of any script
# that runs a Prisma schema push.
#
# WHY: on 2026-12-04 the old deploy script saw schema.prisma change and ran a
# schema push with --accept-data-loss against the live apple_booking_system.
# That push deletes every table/index/column that is not in schema.prisma, and
# it dropped five live tables with their rows.
#
# This script NEVER changes the database. It:
#   1. pulls the current branch (fast-forward only)
#   2. runs `npm install` only when package.json / package-lock.json changed
#   3. runs `prisma generate` (client code only — no database connection)
#      and, when the schema changed, lists the new prisma/sql/*.sql files that
#      someone must apply by hand with their own apply-*.sh script
#   4. builds
#   5. reloads the pm2 process that runs from this folder
#
# Usage, from anywhere:
#   bash scripts/deploy-safe.sh              # deploy
#   bash scripts/deploy-safe.sh --dry-run    # show what would happen, change nothing
#   PM2_APP=<name> bash scripts/deploy-safe.sh   # if the pm2 process can't be found automatically

set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR"
DRY=0
[[ "${1:-}" == "--dry-run" ]] && DRY=1

say() { printf '%s\n' "$*"; }
run() { if [[ $DRY == 1 ]]; then say "  (dry-run) $*"; else "$@"; fi; }

say "App      : $APP_DIR"
say "Branch   : $(git rev-parse --abbrev-ref HEAD)"

OLD_HEAD="$(git rev-parse HEAD)"
if [[ $DRY == 1 ]]; then
  git fetch --quiet
  NEW_HEAD="$(git rev-parse '@{u}')"
else
  git pull --ff-only
  NEW_HEAD="$(git rev-parse HEAD)"
fi

if [[ "$OLD_HEAD" == "$NEW_HEAD" ]]; then
  say "Code     : already up to date ($NEW_HEAD)"
else
  say "Code     : $OLD_HEAD -> $NEW_HEAD"
fi

changed() { git diff --name-only "$OLD_HEAD" "$NEW_HEAD" -- "$@" | grep -q . ; }

# 2. dependencies
if changed package.json package-lock.json; then
  say "Deps     : package files changed -> npm install"
  run npm install --legacy-peer-deps
else
  say "Deps     : no package.json changes, skipping npm install"
fi

# 3. Prisma client only. The database is NEVER touched here.
say "Prisma   : generate client (no database change)"
run npx prisma generate
if changed prisma/schema.prisma; then
  NEW_SQL="$(git diff --name-only --diff-filter=A "$OLD_HEAD" "$NEW_HEAD" -- 'prisma/sql/*.sql' || true)"
  say ""
  say "!! schema.prisma changed. The database was NOT changed by this deploy."
  if [[ -n "$NEW_SQL" ]]; then
    say "!! New SQL files in this deploy (apply each by hand with its apply-*.sh, --check first):"
    printf '     %s\n' $NEW_SQL
  else
    say "!! No new prisma/sql files came with it."
  fi
  say ""
fi

# 4. build
say "Build    : npm run build"
run npm run build

# 5. reload pm2 — EVERY process whose working directory is this app. With
#    OPS_PROCESS_ROLE there are two (the web process and the background-job
#    worker); reloading only one would leave the other on the old build.
APP_NAME="${PM2_APP:-}"
if [[ -z "$APP_NAME" ]] && command -v pm2 >/dev/null 2>&1; then
  APP_NAME="$(pm2 jlist 2>/dev/null | node -e '
    let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
      try{const l=JSON.parse(s);const want=process.argv[1];
        const names=l.filter(x=>x.pm2_env&&x.pm2_env.pm_cwd&&require("path").resolve(x.pm2_env.pm_cwd)===want).map(x=>x.name);
        process.stdout.write(Array.from(new Set(names)).join(" "))}catch{}})' "$APP_DIR" || true)"
fi
if [[ -n "$APP_NAME" ]]; then
  for NAME in $APP_NAME; do
    say "Restart  : pm2 reload $NAME"
    run pm2 reload "$NAME" --update-env
  done
else
  say "Restart  : could not find the pm2 process for $APP_DIR."
  say "           Run: PM2_APP=<name> bash scripts/deploy-safe.sh   (see: pm2 ls)"
  exit 1
fi

say "Done."
