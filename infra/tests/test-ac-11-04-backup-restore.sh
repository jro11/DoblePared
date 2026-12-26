#!/usr/bin/env bash
set -euo pipefail

# AC-11-04: A backup is encrypted, restored into an empty database of another container,
# row counts match, and the application starts and answers.
# Also verifies that a failed backup never leaves an empty or partial file behind.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
COMPOSE_FILE="$INFRA_DIR/compose.prod.yml"

BACKEND_IMAGE="${BACKEND_IMAGE:-t109-doblepared-backend:test}"
CADDY_IMAGE="${CADDY_IMAGE:-t109-doblepared-caddy:test}"

SRC_PROJECT="t109-ac1104-src"
DST_PROJECT="t109-ac1104-dst"
WORK_DIR="$(mktemp -d)"

free_ports() {
  node -e '
    const net = require("node:net");
    function getPort() {
      return new Promise((resolve, reject) => {
        const s = net.createServer();
        s.unref();
        s.on("error", reject);
        s.listen(0, "127.0.0.1", () => {
          const { port } = s.address();
          s.close(() => resolve(port));
        });
      });
    }
    (async () => {
      const seen = new Set();
      while (seen.size < 4) seen.add(await getPort());
      console.log([...seen].join(" "));
    })();
  '
}

read -r SRC_HTTP SRC_HTTPS DST_HTTP DST_HTTPS <<< "$(free_ports)"

SRC_ENV="$WORK_DIR/src.env"
DST_ENV="$WORK_DIR/dst.env"
BACKUP_DIR="$WORK_DIR/backups"
OFFSITE_DIR="$WORK_DIR/offsite"
mkdir -p "$BACKUP_DIR" "$OFFSITE_DIR"
DEMO_AUTH_USER="demo"
DEMO_AUTH_PASS="t113-backup-test-pass"
DEMO_AUTH_HASH="$(docker run --rm "$CADDY_IMAGE" caddy hash-password --plaintext "$DEMO_AUTH_PASS" | tr -d '\r\n')"

cleanup() {
  "$INFRA_DIR/scripts/compose.sh" --env-file "$SRC_ENV" --compose-file "$COMPOSE_FILE" --state-dir "$WORK_DIR/state-src" --allow-undeployed -- down -v --remove-orphans >/dev/null 2>&1 || true
  "$INFRA_DIR/scripts/compose.sh" --env-file "$DST_ENV" --compose-file "$COMPOSE_FILE" --state-dir "$WORK_DIR/state-dst" --allow-undeployed -- down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

write_env() {
  local path="$1"
  local project="$2"
  local http_port="$3"
  local https_port="$4"
  cat > "$path" <<EOF
DEPLOY_ENV=demo
COMPOSE_PROJECT_NAME=${project}
APP_DOMAIN=localhost
APP_BASE_URL=https://localhost:${https_port}
HTTP_PORT=${http_port}
HTTPS_PORT=${https_port}
CADDY_GLOBAL_OPTIONS=
CADDY_TLS_DIRECTIVE=tls internal
SPRING_PROFILES_ACTIVE=prod
APP_NAME="Doble Pared"
APP_DEMO_ENABLED=true
DEMO_AUTH_USER=${DEMO_AUTH_USER}
DEMO_AUTH_PASSWORD_HASH='${DEMO_AUTH_HASH}'
APP_PAYMENTS_PROVIDER=fake
APP_MANAGE_TOKEN_SECRET=test-only-manage-token-secret-32-bytes-minimum
POSTGRES_DB=courtbooking
POSTGRES_USER=courtbooking
POSTGRES_PASSWORD=test-only-db-password
APP_MAIL_FROM=no-reply@localhost
SPRING_MAIL_HOST=localhost
SPRING_MAIL_PORT=1025
SPRING_MAIL_USERNAME=
SPRING_MAIL_PASSWORD=
BACKUP_DIR=${BACKUP_DIR}
BACKUP_RETENTION_DAYS=14
BACKUP_ENCRYPTION_PASSPHRASE=test-only-backup-passphrase-1234
BACKUP_OFFSITE_CMD=cp "\$BACKUP_FILE" "${OFFSITE_DIR}/"
EOF
}

write_env "$SRC_ENV" "$SRC_PROJECT" "$SRC_HTTP" "$SRC_HTTPS"
write_env "$DST_ENV" "$DST_PROJECT" "$DST_HTTP" "$DST_HTTPS"

table_row_counts() {
  local state_dir="$1"
  local env_file="$2"
  "$INFRA_DIR/scripts/compose.sh" --env-file "$env_file" --compose-file "$COMPOSE_FILE" --state-dir "$state_dir" --allow-undeployed -- exec -T postgres \
    psql -U courtbooking -d courtbooking -At -c "
      SELECT table_name || ':' || (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name;
    " | tr -d '\r'
}

echo "=== [AC-11-04] 1. Deploying source stack ($SRC_PROJECT) with NO image vars in .env ==="
"$INFRA_DIR/scripts/deploy.sh" \
  --env-file "$SRC_ENV" \
  --compose-file "$COMPOSE_FILE" \
  --backend-image "$BACKEND_IMAGE" \
  --caddy-image "$CADDY_IMAGE" \
  --state-dir "$WORK_DIR/state-src" \
  --health-timeout 120

echo "=== [AC-11-04] 2. Verifying APP_NAME with space arrived intact in backend container ==="
SRC_BACKEND_CID="$("$INFRA_DIR/scripts/compose.sh" --env-file "$SRC_ENV" --compose-file "$COMPOSE_FILE" --state-dir "$WORK_DIR/state-src" -- ps -q backend)"
ACTUAL_APP_NAME="$(docker exec "$SRC_BACKEND_CID" printenv APP_NAME | tr -d '\r')"
if [ "$ACTUAL_APP_NAME" != "Doble Pared" ]; then
  echo "FAIL: expected APP_NAME='Doble Pared', got '${ACTUAL_APP_NAME}'" >&2
  exit 1
fi
echo "OK: APP_NAME inside backend container is '${ACTUAL_APP_NAME}'"

echo "=== [AC-11-04] 2b. Verifying secret rotation via compose.sh ignores stale image tag in .env ==="
STALE_ENV="$WORK_DIR/src-stale.env"
cp "$SRC_ENV" "$STALE_ENV"
printf '\nBACKEND_IMAGE=t109-doblepared-backend:stale-must-not-be-used\nCADDY_IMAGE=t109-doblepared-caddy:stale-must-not-be-used\n' >> "$STALE_ENV"
"$INFRA_DIR/scripts/compose.sh" --env-file "$STALE_ENV" --compose-file "$COMPOSE_FILE" --state-dir "$WORK_DIR/state-src" -- up -d --force-recreate backend
ROTATED_CID="$("$INFRA_DIR/scripts/compose.sh" --env-file "$STALE_ENV" --compose-file "$COMPOSE_FILE" --state-dir "$WORK_DIR/state-src" -- ps -q backend)"
ROTATED_IMG="$(docker inspect -f '{{.Config.Image}}' "$ROTATED_CID")"
if [ "$ROTATED_IMG" != "$BACKEND_IMAGE" ]; then
  echo "FAIL: compose.sh used stale image '$ROTATED_IMG' instead of deployed '$BACKEND_IMAGE'" >&2
  exit 1
fi
for _ in $(seq 1 45); do
  if curl -ksS "https://localhost:${SRC_HTTPS}/actuator/health/readiness" 2>/dev/null | grep -q '"status":"UP"'; then
    break
  fi
  sleep 1
done
echo "OK: recreating backend with stale .env kept deployed image '${ROTATED_IMG}'."

echo "=== [AC-11-04] 3. Creating real application data (registered user + session) ==="
COOKIE_JAR="$WORK_DIR/cookies.txt"
curl -ksS -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" -c "$COOKIE_JAR" "https://localhost:${SRC_HTTPS}/api/v1/auth/session" >/dev/null
XSRF_TOKEN="$(awk '$6 == "XSRF-TOKEN" { print $7 }' "$COOKIE_JAR" | tail -n 1)"
REG_CODE="$(curl -ksS -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" -o /dev/null -w '%{http_code}' -b "$COOKIE_JAR" -c "$COOKIE_JAR" \
  -X POST \
  -H "X-XSRF-TOKEN: ${XSRF_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"fullName":"Backup Restore Test","email":"backup-restore@example.com","password":"ValidPassword123!","phone":"+5491112345678","locale":"es"}' \
  "https://localhost:${SRC_HTTPS}/api/v1/auth/register")"
if [ "$REG_CODE" != "201" ] && [ "$REG_CODE" != "200" ]; then
  echo "FAIL: expected 201/200 from /api/v1/auth/register, got $REG_CODE" >&2
  exit 1
fi

SRC_COUNTS="$(table_row_counts "$WORK_DIR/state-src" "$SRC_ENV")"
echo "Source table row counts:"
echo "$SRC_COUNTS"

echo "=== [AC-11-04] 4. Running encrypted backup with offsite hook (and no image vars in .env) ==="
"$INFRA_DIR/scripts/backup.sh" --env-file "$SRC_ENV" --compose-file "$COMPOSE_FILE" --state-dir "$WORK_DIR/state-src"
BACKUP_FILE="$(ls -1t "$BACKUP_DIR"/${SRC_PROJECT}-*.dump.enc | head -n 1)"
if [ ! -s "$BACKUP_FILE" ]; then
  echo "FAIL: backup file not created or empty" >&2
  exit 1
fi

if head -c 5 "$BACKUP_FILE" | grep -q 'PGDMP'; then
  echo "FAIL: backup file is NOT encrypted (plain PGDMP header found)" >&2
  exit 1
fi
if ! head -c 8 "$BACKUP_FILE" | grep -q '^Salted__'; then
  echo "FAIL: backup file does not have OpenSSL encrypted header" >&2
  exit 1
fi

OFFSITE_FILE="$OFFSITE_DIR/$(basename "$BACKUP_FILE")"
if [ ! -s "$OFFSITE_FILE" ]; then
  echo "FAIL: offsite copy was not created at $OFFSITE_FILE" >&2
  exit 1
fi
echo "OK: encrypted backup created ($(wc -c < "$BACKUP_FILE") bytes) and copied offsite."

echo "=== [AC-11-04] 5. Verifying failed backup leaves no partial/empty file ==="
FAIL_DIR="$WORK_DIR/backups-fail"
mkdir -p "$FAIL_DIR"
BAD_ENV="$WORK_DIR/bad.env"
sed 's/^POSTGRES_DB=.*/POSTGRES_DB=nonexistent_db_ac1104/' "$SRC_ENV" > "$BAD_ENV"
if "$INFRA_DIR/scripts/backup.sh" --env-file "$BAD_ENV" --compose-file "$COMPOSE_FILE" --state-dir "$WORK_DIR/state-src" --output-dir "$FAIL_DIR"; then
  echo "FAIL: backup.sh should have failed for nonexistent database" >&2
  exit 1
fi
LEFTOVER="$(find "$FAIL_DIR" -type f)"
if [ -n "$LEFTOVER" ]; then
  echo "FAIL: failed backup left files behind: $LEFTOVER" >&2
  exit 1
fi
echo "OK: failed backup exited non-zero and left zero files behind."

echo "=== [AC-11-04] 6. Starting empty PostgreSQL in second container ($DST_PROJECT) ==="
"$INFRA_DIR/scripts/compose.sh" --env-file "$DST_ENV" --compose-file "$COMPOSE_FILE" --state-dir "$WORK_DIR/state-dst" --allow-undeployed -- up -d postgres
for _ in $(seq 1 30); do
  if "$INFRA_DIR/scripts/compose.sh" --env-file "$DST_ENV" --compose-file "$COMPOSE_FILE" --state-dir "$WORK_DIR/state-dst" --allow-undeployed -- exec -T postgres pg_isready -U courtbooking -d courtbooking >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

EMPTY_TABLES="$(table_row_counts "$WORK_DIR/state-dst" "$DST_ENV")"
if [ -n "$EMPTY_TABLES" ]; then
  echo "FAIL: destination database is not empty before restore: $EMPTY_TABLES" >&2
  exit 1
fi
echo "OK: destination database is empty."

echo "=== [AC-11-04] 7. Restoring encrypted backup into empty database ==="
"$INFRA_DIR/scripts/restore.sh" \
  --env-file "$DST_ENV" \
  --compose-file "$COMPOSE_FILE" \
  --state-dir "$WORK_DIR/state-dst" \
  --backup-file "$BACKUP_FILE"

DST_COUNTS="$(table_row_counts "$WORK_DIR/state-dst" "$DST_ENV")"
echo "Restored table row counts:"
echo "$DST_COUNTS"

if [ "$SRC_COUNTS" != "$DST_COUNTS" ]; then
  echo "FAIL: row counts do not match between source and restored database!" >&2
  diff -u <(printf '%s\n' "$SRC_COUNTS") <(printf '%s\n' "$DST_COUNTS") >&2 || true
  exit 1
fi
echo "OK: every table row count matches 100%."

echo "=== [AC-11-04] 8. Starting application against restored database ==="
"$INFRA_DIR/scripts/deploy.sh" \
  --env-file "$DST_ENV" \
  --compose-file "$COMPOSE_FILE" \
  --backend-image "$BACKEND_IMAGE" \
  --caddy-image "$CADDY_IMAGE" \
  --state-dir "$WORK_DIR/state-dst" \
  --health-timeout 120

READINESS="$(curl -ksS "https://localhost:${DST_HTTPS}/actuator/health/readiness")"
CLUBS_CODE="$(curl -ksS -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" -o /dev/null -w '%{http_code}' "https://localhost:${DST_HTTPS}/api/v1/clubs")"
echo "Restored stack readiness: $READINESS"
echo "Restored stack /api/v1/clubs HTTP status: $CLUBS_CODE"
if [ "$CLUBS_CODE" != "200" ]; then
  echo "FAIL: expected 200 from restored stack /api/v1/clubs" >&2
  exit 1
fi

echo "PASS: AC-11-04 passed completely."
