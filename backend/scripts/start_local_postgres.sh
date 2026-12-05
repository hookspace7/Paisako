#!/bin/sh
set -e
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PGDATA="$ROOT/backend/data/pgdata"
LOG="$ROOT/backend/data/postgres.log"
PORT="${TRADEHOOK_PG_PORT:-55432}"
BIN=""
for candidate in \
  /Library/PostgreSQL/15/bin \
  /Library/PostgreSQL/18/bin \
  /opt/homebrew/opt/postgresql@16/bin \
  /opt/homebrew/bin
do
  if [ -x "$candidate/initdb" ]; then
    BIN="$candidate"
    break
  fi
done
if [ -z "$BIN" ]; then
  echo "Could not find PostgreSQL initdb. Install Postgres or start Docker Desktop and run: docker compose up -d postgres"
  exit 1
fi

mkdir -p "$ROOT/backend/data"
if [ ! -f "$PGDATA/PG_VERSION" ]; then
  PWFILE="$ROOT/backend/data/pgpw"
  printf 'tradehook\n' > "$PWFILE"
  "$BIN/initdb" -D "$PGDATA" --username=tradehook --pwfile="$PWFILE" --auth=scram-sha-256 --encoding=UTF8 --locale=C
  rm -f "$PWFILE"
  {
    echo "listen_addresses = '127.0.0.1'"
    echo "port = $PORT"
    echo "unix_socket_directories = '$ROOT/backend/data'"
  } >> "$PGDATA/postgresql.conf"
  echo "host all all 127.0.0.1/32 scram-sha-256" >> "$PGDATA/pg_hba.conf"
fi

if "$BIN/pg_ctl" -D "$PGDATA" status >/dev/null 2>&1; then
  echo "Postgres already running in $PGDATA"
else
  "$BIN/pg_ctl" -D "$PGDATA" -l "$LOG" -o "-p $PORT -h 127.0.0.1" start
fi

"$BIN/pg_isready" -h 127.0.0.1 -p "$PORT" -U tradehook
"$BIN/psql" "postgresql://tradehook:tradehook@127.0.0.1:$PORT/postgres" -v ON_ERROR_STOP=1 -c "SELECT 1 FROM pg_database WHERE datname = 'tradehook'" | grep -q 1 \
  || "$BIN/psql" "postgresql://tradehook:tradehook@127.0.0.1:$PORT/postgres" -c "CREATE DATABASE tradehook OWNER tradehook;"
"$BIN/pg_isready" -h 127.0.0.1 -p "$PORT" -U tradehook -d tradehook
echo "DATABASE_URL=postgresql://tradehook:tradehook@127.0.0.1:$PORT/tradehook"
