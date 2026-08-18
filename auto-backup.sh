#!/usr/bin/env bash
# Commits any local changes and pushes to the configured remote.
# Cron-able, e.g. hourly:
#   0 * * * * /path/to/email-portal/auto-backup.sh >> \
#     /path/to/email-portal/auto-backup.log 2>&1
set -euo pipefail

cd "$(dirname "$0")"

if [ ! -d .git ]; then
  echo "[auto-backup] not a git repo yet — run 'git init' first, then re-run."
  exit 1
fi

if [ -z "$(git status --porcelain)" ]; then
  echo "[auto-backup] $(date -Iseconds) — no changes, nothing to commit."
  exit 0
fi

git add -A
git commit -m "Auto-backup: $(date -Iseconds)"

if git remote get-url origin >/dev/null 2>&1; then
  git push origin "$(git rev-parse --abbrev-ref HEAD)"
  echo "[auto-backup] $(date -Iseconds) — committed and pushed."
else
  echo "[auto-backup] $(date -Iseconds) — committed locally (no 'origin' remote configured, skipped push)."
fi
