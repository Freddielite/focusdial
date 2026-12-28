#!/usr/bin/env bash
# Save a copy of the live database on this computer, and prove it restores.
#
#   bash /home/freddielite/Projects/focus-tracker-fixed/focus-tracker/scripts/backup.sh
#
# 1. Copies the live database into ~/focusdial-backups/focusdial-<date>.dump.
#    It only reads: nothing on the live side changes.
# 2. Restores that copy into a temporary database on this computer, counts the
#    rows in every table, compares them with the live ones, and throws the
#    temporary database away.
#
#   backup.sh test <file>   does step 2 again for an older copy
#
# The first time it asks for the database's address: Supabase, "Connect",
# "Session pooler" (that one works on every network), with your password filled
# in. It's kept in ~/.focusdial-db, which only you can read, never in the repo.
set -euo pipefail

DIR="${FOCUS_BACKUPS:-$HOME/focusdial-backups}"
URL_FILE="${FOCUS_DB_FILE:-$HOME/.focusdial-db}"

# The newest PostgreSQL programs on this computer.
BIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -t/ -k5 -n | tail -1 || true)"
if [ -z "$BIN" ] || [ ! -x "$BIN/pg_dump" ] || [ ! -x "$BIN/initdb" ]; then
  echo "PostgreSQL isn't installed here. Once, run:" >&2
  echo "  sudo apt install -y postgresql-common && sudo /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y && sudo apt install -y postgresql-17" >&2
  exit 1
fi
if [ "$(id -u)" = 0 ]; then
  echo "Run this as yourself, not with sudo." >&2
  exit 1
fi

COUNTS="SELECT table_name || ' ' || (xpath('/row/c/text()', query_to_xml('SELECT count(*) AS c FROM public.' || quote_ident(table_name), false, true, '')))[1]::text
        FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1"

TMP=""
cleanup() {
  [ -n "$TMP" ] || return 0
  "$BIN/pg_ctl" -D "$TMP/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT

test_copy() {
  local file="$1"
  echo "Testing it: restoring into a temporary database on this computer…"
  TMP="$(mktemp -d)"
  "$BIN/initdb" -D "$TMP/data" -U restore -A trust >/dev/null
  # No network: it can only be reached through a file in that folder.
  "$BIN/pg_ctl" -w -D "$TMP/data" -l "$TMP/log" -o "-k $TMP -c listen_addresses=''" start >/dev/null
  "$BIN/createdb" -h "$TMP" -U restore check
  # Supabase keeps extensions in a schema of their own; make them there too, in
  # case a table uses one.
  "$BIN/psql" -h "$TMP" -U restore -d check -qc 'CREATE SCHEMA extensions; CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions' >/dev/null 2>&1 || true
  # A new database has a "public" schema already; that one line may be refused.
  "$BIN/pg_restore" -h "$TMP" -U restore -d check --no-owner --no-privileges "$file" 2>"$TMP/errors" || true
  if grep "error:" "$TMP/errors" | grep -qv 'schema "public" already exists'; then
    echo "FAILED: this copy doesn't restore cleanly." >&2
    grep "error:" "$TMP/errors" | head -10 >&2
    exit 1
  fi
  "$BIN/psql" -h "$TMP" -U restore -d check -Atc "$COUNTS" >"$TMP/counts"
  if [ ! -s "$TMP/counts" ]; then
    echo "FAILED: the copy is empty." >&2
    exit 1
  fi
  if [ -f "$file.counts" ] && ! diff "$file.counts" "$TMP/counts" >"$TMP/diff"; then
    echo "Some counts differ from the live ones (< live, > copy):"
    cat "$TMP/diff"
    echo "A row or two is normal if the app was in use just now. If it's more, run this again."
  fi
  echo "Restored. In the copy:"
  grep -E "^(users|sessions|tasks|tags|budgets|deadlines|day_plans|brain_events) " "$TMP/counts" | sed 's/^/  /'
}

if [ "${1:-}" = "test" ]; then
  [ -f "${2:-}" ] || { echo "Which file? They're in $DIR" >&2; exit 1; }
  test_copy "$2"
  exit 0
fi

if [ ! -s "$URL_FILE" ]; then
  read -r -s -p "Database address (Supabase, Connect, Session pooler; it won't show as you paste): " url
  echo
  case "$url" in
    postgres://* | postgresql://*) ;;
    *) echo "That should start with postgresql://" >&2; exit 1 ;;
  esac
  (umask 077 && printf '%s' "$url" >"$URL_FILE")
fi
URL="$(cat "$URL_FILE")"

if ! SERVER="$("$BIN/psql" "$URL" -Atc 'SHOW server_version_num' 2>&1)"; then
  # The address holds the password: never print it.
  echo "Can't reach the database. Check the address and password, or delete $URL_FILE to enter it again." >&2
  exit 1
fi
MINE="$("$BIN/pg_dump" --version | grep -oE '[0-9]+' | head -1)"
if [ "$MINE" -lt "$((SERVER / 10000))" ]; then
  echo "The database runs PostgreSQL $((SERVER / 10000)), this computer has $MINE. Install postgresql-$((SERVER / 10000)) and run this again." >&2
  exit 1
fi

mkdir -p "$DIR" && chmod 700 "$DIR"
FILE="$DIR/focusdial-$(date +%Y-%m-%d-%H%M).dump"
echo "Copying the live database…"
"$BIN/pg_dump" "$URL" --schema=public --format=custom --no-owner --no-privileges --file="$FILE.part"
mv "$FILE.part" "$FILE"
"$BIN/psql" "$URL" -Atc "$COUNTS" >"$FILE.counts"
chmod 600 "$FILE" "$FILE.counts"
echo "Saved $FILE ($(du -h "$FILE" | cut -f1))"
test_copy "$FILE"
echo "Done. This file holds everything in the app: keep a second copy somewhere safe and private."
