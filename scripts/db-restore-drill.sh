#!/usr/bin/env sh
# Restore drill (Enterprise P0 #5): proves the latest backup can be restored, and measures how long it takes.
#
#   sh scripts/db-restore-drill.sh                 # newest file in ./backups/last
#   sh scripts/db-restore-drill.sh path/to/x.sql.gz
#
# Restores into a throwaway postgres:16 container (never touches the live database), then checks
# row counts, the audit hash chain and the score ledger. Exit code 0 = drill passed.
# Record the printed result in the quarterly drill log (docs/คู่มือ-สำรองและกู้คืน.md).
set -eu

BACKUP="${1:-}"
if [ -z "$BACKUP" ]; then
  BACKUP=$(ls -1t "${BACKUP_DIR:-./backups}"/last/*.sql.gz 2>/dev/null | head -n 1 || true)
fi
if [ -z "$BACKUP" ] || [ ! -f "$BACKUP" ]; then
  echo "No backup file found. Pass a path or set BACKUP_DIR." >&2
  exit 2
fi

NAME="manday-restore-drill-$$"
cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT INT TERM

START=$(date +%s)
echo "Backup : $BACKUP ($(du -h "$BACKUP" | cut -f1))"
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=drill -e POSTGRES_USER=manday -e POSTGRES_DB=manday \
  postgres:16-alpine >/dev/null

# Over TCP: the first-start setup answers on the socket only, then shuts down once.
i=0
until docker exec "$NAME" pg_isready -h 127.0.0.1 -U manday -d manday >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -gt 60 ]; then echo "postgres did not start" >&2; exit 3; fi
  sleep 1
done

# Server backups grant rights to the app role, which a new container does not have yet.
docker exec "$NAME" psql -q -U manday -d manday -c "CREATE ROLE manday_app NOLOGIN" >/dev/null
gunzip -c "$BACKUP" | docker exec -i "$NAME" psql -q -U manday -d manday -v ON_ERROR_STOP=1 >/dev/null
RESTORED=$(date +%s)

q() { docker exec "$NAME" psql -U manday -d manday -tAc "$1"; }

PEOPLE=$(q "SELECT count(*) FROM people")
TICKETS=$(q "SELECT count(*) FROM work_items")
MIGRATION=$(q "SELECT max(name) FROM schema_migrations")
AUDIT_ROWS=$(q "SELECT count(*) FROM audit_log")
AUDIT_PROBLEMS=$(q "SELECT CASE WHEN to_regproc('audit_log_verify') IS NULL THEN -1 ELSE (SELECT count(*) FROM audit_log_verify()) END")
SCORES=$(q "SELECT CASE WHEN to_regclass('ticket_scores') IS NULL THEN -1 ELSE (SELECT count(*) FROM ticket_scores) END")
LAST_ACTIVITY=$(q "SELECT coalesce(max(at)::text, '-') FROM audit_log")

END=$(date +%s)
echo "Restore: $((RESTORED - START)) s   Total drill: $((END - START)) s"
echo "Latest migration : $MIGRATION"
echo "people=$PEOPLE work_items=$TICKETS ticket_scores=$SCORES audit_log=$AUDIT_ROWS"
echo "Last audit entry : $LAST_ACTIVITY   (data age = RPO actually achieved)"

FAIL=0
[ "$PEOPLE" -gt 0 ] || { echo "FAIL: people table is empty"; FAIL=1; }
[ "$TICKETS" -gt 0 ] || { echo "FAIL: work_items table is empty"; FAIL=1; }
if [ "$AUDIT_PROBLEMS" = "-1" ]; then
  echo "WARN: backup predates migration 019 (no audit chain to verify)"
elif [ "$AUDIT_PROBLEMS" -ne 0 ]; then
  echo "FAIL: audit chain has $AUDIT_PROBLEMS broken link(s)"; FAIL=1
fi

if [ "$FAIL" -eq 0 ]; then echo "DRILL PASSED"; else echo "DRILL FAILED"; fi
exit "$FAIL"
