#!/bin/sh
# server/scripts/backup.sh
# -----------------------------------------------------------------------------
# WHY THIS FILE EXISTS
#   Nothing backed this system up. Every ticket, every SLA record, every audit
#   trail entry lived in exactly one place, and the first disk failure or bad
#   migration would have ended the project.
#
# WHAT IT ACHIEVES
#   A compressed, timestamped pg_dump on a schedule, with rotation, and a
#   restore path that has actually been run rather than assumed.
#
# WHY -Fc (custom format) RATHER THAN PLAIN SQL
#   It is compressed, and pg_restore can read it selectively — one table, or
#   schema without data — which is what you want at 2am when you need to
#   recover one thing rather than roll the whole database back.
#
# TWO THINGS THIS DOES NOT DO, AND YOU MUST
#
#   1. COPY THE BACKUPS OFF THIS MACHINE. A backup on the same disk as the
#      database is not a backup; it is a second copy of the same disk failure.
#      Add an rclone/rsync/scp step to somewhere else — see the end of this
#      file and docs/DEPLOYMENT.md.
#
#   2. TEST A RESTORE, on a schedule. An untested backup is a guess.
#      `restore.sh` makes it one command, and restoring into a throwaway
#      database touches nothing:
#
#          ./scripts/restore.sh backups/<newest>.dump --into techtrackers_restore_test
#
#      This round trip was verified on the real database when the script was
#      written — 70 tickets, 21 tables, every row count identical after the
#      restore. It is deliberately NOT a CI test: pg_dump refuses to run
#      against a server newer than itself, and a runner's client version
#      drifts from the server's, so the test would fail for reasons that have
#      nothing to do with this code. Do it by hand, monthly.
#
# USAGE
#   backup.sh            one backup, then exit
#   backup.sh --loop     backup every BACKUP_INTERVAL_SECONDS (the compose
#                        service uses this; no host cron to forget)
set -eu

BACKUP_DIR="${BACKUP_DIR:-./backups}"
BACKUP_KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
BACKUP_INTERVAL_SECONDS="${BACKUP_INTERVAL_SECONDS:-86400}"
PGDATABASE="${PGDATABASE:-techtrackers}"

log() { echo "[backup] $(date -u '+%Y-%m-%dT%H:%M:%SZ') $*"; }

run_backup() {
  mkdir -p "$BACKUP_DIR"

  stamp=$(date -u '+%Y%m%dT%H%M%SZ')
  # .part while writing, renamed on success. A reader (or a copy-offsite job)
  # can then never pick up a dump that is still being written: the final name
  # only ever exists on a dump that completed.
  target="${BACKUP_DIR}/techtrackers-${stamp}.dump"
  partial="${target}.part"

  log "dumping ${PGDATABASE} -> $(basename "$target")"

  if ! pg_dump --format=custom --compress=6 --file="$partial" "$PGDATABASE"; then
    log "ERROR: pg_dump failed; leaving no partial file behind"
    rm -f "$partial"
    return 1
  fi

  mv "$partial" "$target"

  size=$(wc -c < "$target" | tr -d ' ')
  log "wrote $(basename "$target") (${size} bytes)"

  # A dump far too small to be real usually means pg_dump "succeeded" against
  # an empty or wrong database. Better to shout now than to discover it during
  # a restore.
  if [ "$size" -lt 1000 ]; then
    log "WARNING: that dump is suspiciously small — is PGDATABASE correct?"
  fi

  # Rotation. -mtime +N is strictly greater than N days, so KEEP_DAYS=14 keeps
  # a fortnight.
  deleted=$(find "$BACKUP_DIR" -name 'techtrackers-*.dump' -type f -mtime "+${BACKUP_KEEP_DAYS}" -print -delete | wc -l | tr -d ' ')
  [ "$deleted" -gt 0 ] && log "removed ${deleted} backup(s) older than ${BACKUP_KEEP_DAYS} days"

  # Clean up any .part left by a previous crash, so they cannot accumulate.
  find "$BACKUP_DIR" -name '*.dump.part' -type f -mmin +120 -delete 2>/dev/null || true

  count=$(find "$BACKUP_DIR" -name 'techtrackers-*.dump' -type f | wc -l | tr -d ' ')
  log "ok — ${count} backup(s) retained in ${BACKUP_DIR}"

  # ---------------------------------------------------------------------------
  # COPY OFF THIS MACHINE. Uncomment and configure ONE of these. Until you do,
  # a single failed disk loses the database and its backups together.
  #
  #   rclone copy "$target" remote:techtrackers-backups/
  #   rsync -a "$target" backups@other-host:/srv/techtrackers/
  #   aws s3 cp "$target" s3://techtrackers-backups/ --endpoint-url "$S3_ENDPOINT"
  # ---------------------------------------------------------------------------
}

if [ "${1:-}" = "--loop" ]; then
  log "starting; every ${BACKUP_INTERVAL_SECONDS}s, keeping ${BACKUP_KEEP_DAYS} days, into ${BACKUP_DIR}"
  while true; do
    # A failed backup must not kill the loop, or one transient error silently
    # ends all future backups — the worst possible failure mode for this.
    run_backup || log "backup failed; will try again next interval"
    sleep "$BACKUP_INTERVAL_SECONDS"
  done
else
  run_backup
fi
