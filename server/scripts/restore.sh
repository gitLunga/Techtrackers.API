#!/bin/sh
# server/scripts/restore.sh
# -----------------------------------------------------------------------------
# WHY THIS FILE EXISTS
#   A backup you have never restored is a guess. The moment you need one is
#   the worst possible moment to be working out pg_restore's flags, so the
#   procedure is a script, written down and runnable, rather than a paragraph
#   in a document nobody opens until the outage.
#
# WHAT IT ACHIEVES
#   Restores a .dump written by backup.sh into a database, and refuses to do
#   anything destructive without being told to explicitly.
#
# USAGE
#   restore.sh <file.dump> --into techtrackers_restore_test   # safe: new db
#   restore.sh <file.dump> --into techtrackers --force        # DESTRUCTIVE
#
# PRACTISE ON A COPY
#   The first form restores into a throwaway database, which is how you verify
#   a backup without touching production. Do that monthly. The second form
#   drops and recreates the target, and asks you to mean it.
set -eu

FILE="${1:-}"
TARGET=""
FORCE=0

shift 2>/dev/null || true
while [ $# -gt 0 ]; do
  case "$1" in
    --into) TARGET="${2:-}"; shift 2 ;;
    --force) FORCE=1; shift ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [ -z "$FILE" ] || [ -z "$TARGET" ]; then
  cat >&2 <<USAGE
usage: restore.sh <file.dump> --into <database> [--force]

  --into <db>   database to restore into
  --force       allow restoring into a database that already exists
                (IT WILL BE DROPPED AND RECREATED)

Verify a backup safely, without touching production:

  ./scripts/restore.sh backups/techtrackers-20261217T030000Z.dump \\
      --into techtrackers_restore_test
USAGE
  exit 2
fi

[ -f "$FILE" ] || { echo "no such file: $FILE" >&2; exit 1; }

exists=$(psql -tAc "SELECT 1 FROM pg_database WHERE datname = '${TARGET}'" postgres || true)

if [ "$exists" = "1" ] && [ "$FORCE" -ne 1 ]; then
  cat >&2 <<REFUSE
Refusing: database "${TARGET}" already exists.

Restoring would destroy everything currently in it. If that is genuinely what
you want, re-run with --force. To verify a backup without risk, restore into a
name that does not exist yet:

  ./scripts/restore.sh "$FILE" --into techtrackers_restore_test
REFUSE
  exit 1
fi

if [ "$exists" = "1" ]; then
  echo "[restore] dropping and recreating ${TARGET} (--force)"
  # Existing sessions hold the database open and would block the DROP.
  psql -q postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${TARGET}' AND pid <> pg_backend_pid()" >/dev/null
  psql -q postgres -c "DROP DATABASE \"${TARGET}\""
fi

psql -q postgres -c "CREATE DATABASE \"${TARGET}\""
echo "[restore] restoring $(basename "$FILE") into ${TARGET}"

# --no-owner and --no-privileges: the roles on the machine you restore to are
# rarely the roles the dump was taken from, and without these the restore is a
# wall of "role does not exist" errors on an otherwise fine recovery.
# --exit-on-error so a partial restore fails loudly rather than leaving a
# half-populated database that looks like it worked.
pg_restore --dbname="$TARGET" --no-owner --no-privileges --exit-on-error "$FILE"

tables=$(psql -tAc "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'" "$TARGET")
logs=$(psql -tAc "SELECT count(*) FROM logs" "$TARGET" 2>/dev/null || echo '?')

echo "[restore] done — ${TARGET}: ${tables} tables, ${logs} tickets"
echo "[restore] verify it, then point DATABASE_URL at it or promote it."
