#!/usr/bin/env bash
set -euo pipefail

# AC-11-07: A failed deployment goes back on its own.
# Deploys a good version, then a version that starts but answers badly, and a version
# that crashes on startup. Verifies automatic rollback, non-zero exit, and reports downtime.
# Also verifies prod profile and fake payment provider guards.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
COMPOSE_FILE="$INFRA_DIR/compose.prod.yml"

GOOD_BACKEND_IMAGE="${BACKEND_IMAGE:-t109-doblepared-backend:test}"
GOOD_CADDY_IMAGE="${CADDY_IMAGE:-t109-doblepared-caddy:test}"
BAD_RESP_IMAGE="t109-doblepared-backend:bad-response"
CRASH_IMAGE="t109-doblepared-backend:crash"

PROJECT="t109-ac1107-demo"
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
      while (seen.size < 2) seen.add(await getPort());
      console.log([...seen].join(" "));
    })();
  '
}

read -r HTTP_PORT HTTPS_PORT <<< "$(free_ports)"
ENV_FILE="$WORK_DIR/demo.env"
STATE_DIR="$WORK_DIR/state"
DEMO_AUTH_USER="demo"
DEMO_AUTH_PASS="t113-rollback-test-pass"
DEMO_AUTH_HASH="$(docker run --rm "$GOOD_CADDY_IMAGE" caddy hash-password --plaintext "$DEMO_AUTH_PASS" | tr -d '\r\n')"

cleanup() {
  "$INFRA_DIR/scripts/compose.sh" --env-file "$ENV_FILE" --compose-file "$COMPOSE_FILE" --state-dir "$STATE_DIR" --allow-undeployed -- down -v --remove-orphans >/dev/null 2>&1 || true
  docker rmi -f "$BAD_RESP_IMAGE" "$CRASH_IMAGE" >/dev/null 2>&1 || true
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

cat > "$ENV_FILE" <<EOF
DEPLOY_ENV=demo
COMPOSE_PROJECT_NAME=${PROJECT}
APP_DOMAIN=localhost
APP_BASE_URL=https://localhost:${HTTPS_PORT}
HTTP_PORT=${HTTP_PORT}
HTTPS_PORT=${HTTPS_PORT}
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
EOF

echo "=== [AC-11-07] Building intentionally broken test images ==="
mkdir -p "$WORK_DIR/bad-resp" "$WORK_DIR/crash"

cat > "$WORK_DIR/bad-resp/Dockerfile" <<'EOF'
FROM alpine:3.21
RUN apk add --no-cache python3
RUN addgroup -S -g 10001 app && adduser -S -u 10001 -G app app
USER app
EXPOSE 8080
CMD ["python3", "-c", "from http.server import BaseHTTPRequestHandler, HTTPServer\nclass H(BaseHTTPRequestHandler):\n  def do_GET(self):\n    self.send_response(503)\n    self.send_header('Content-Type','application/json')\n    self.end_headers()\n    self.wfile.write(b'{\"status\":\"DOWN\"}')\n  def log_message(self, *a): pass\nHTTPServer(('0.0.0.0', 8080), H).serve_forever()"]
EOF
docker build -q -t "$BAD_RESP_IMAGE" "$WORK_DIR/bad-resp" >/dev/null

cat > "$WORK_DIR/crash/Dockerfile" <<'EOF'
FROM alpine:3.21
RUN addgroup -S -g 10001 app && adduser -S -u 10001 -G app app
USER app
CMD ["sh", "-c", "echo 'Simulated startup crash' >&2; exit 1"]
EOF
docker build -q -t "$CRASH_IMAGE" "$WORK_DIR/crash" >/dev/null

probe_downtime() {
  local probe_log="$1"
  local stop_flag="$2"
  : > "$probe_log"
  while [ ! -f "$stop_flag" ]; do
    local code
    code="$(curl -ksS -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" --max-time 2 -o /dev/null -w '%{http_code}' "https://localhost:${HTTPS_PORT}/api/v1/clubs" 2>/dev/null || echo "000")"
    echo "$code" >> "$probe_log"
    sleep 1
  done
}

echo "=== [AC-11-07] 1. Deploying initial good release ==="
"$INFRA_DIR/scripts/deploy.sh" \
  --env-file "$ENV_FILE" \
  --compose-file "$COMPOSE_FILE" \
  --backend-image "$GOOD_BACKEND_IMAGE" \
  --caddy-image "$GOOD_CADDY_IMAGE" \
  --state-dir "$STATE_DIR" \
  --health-timeout 120

echo "=== [AC-11-07] 2. Deploying version that starts but answers 503 DOWN ==="
PROBE1_LOG="$WORK_DIR/probe1.log"
PROBE1_STOP="$WORK_DIR/probe1.stop"
probe_downtime "$PROBE1_LOG" "$PROBE1_STOP" &
PROBE1_PID=$!

set +e
"$INFRA_DIR/scripts/deploy.sh" \
  --env-file "$ENV_FILE" \
  --compose-file "$COMPOSE_FILE" \
  --backend-image "$BAD_RESP_IMAGE" \
  --caddy-image "$GOOD_CADDY_IMAGE" \
  --state-dir "$STATE_DIR" \
  --health-timeout 25
RC_BAD_RESP=$?
set -e

touch "$PROBE1_STOP"
wait "$PROBE1_PID" || true

if [ "$RC_BAD_RESP" -eq 0 ]; then
  echo "FAIL: deploy.sh exited 0 for bad-response image" >&2
  exit 1
fi

RUNNING_IMAGE_1="$(docker inspect -f '{{.Config.Image}}' "$("$INFRA_DIR/scripts/compose.sh" --env-file "$ENV_FILE" --compose-file "$COMPOSE_FILE" --state-dir "$STATE_DIR" -- ps -q backend)")"
CLUBS_CODE_1="$(curl -ksS -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" -o /dev/null -w '%{http_code}' "https://localhost:${HTTPS_PORT}/api/v1/clubs")"
DOWN_SECS_1="$(grep -cv '^200$' "$PROBE1_LOG" || true)"
echo "Bad-response rollback result: exit=$RC_BAD_RESP, running_image=$RUNNING_IMAGE_1, /api/v1/clubs=$CLUBS_CODE_1, measured_downtime=${DOWN_SECS_1}s"
if [ "$RUNNING_IMAGE_1" != "$GOOD_BACKEND_IMAGE" ] || [ "$CLUBS_CODE_1" != "200" ]; then
  echo "FAIL: rollback after bad-response did not restore good image" >&2
  exit 1
fi

echo "=== [AC-11-07] 3. Deploying version that crashes on startup ==="
PROBE2_LOG="$WORK_DIR/probe2.log"
PROBE2_STOP="$WORK_DIR/probe2.stop"
probe_downtime "$PROBE2_LOG" "$PROBE2_STOP" &
PROBE2_PID=$!

set +e
"$INFRA_DIR/scripts/deploy.sh" \
  --env-file "$ENV_FILE" \
  --compose-file "$COMPOSE_FILE" \
  --backend-image "$CRASH_IMAGE" \
  --caddy-image "$GOOD_CADDY_IMAGE" \
  --state-dir "$STATE_DIR" \
  --health-timeout 25
RC_CRASH=$?
set -e

touch "$PROBE2_STOP"
wait "$PROBE2_PID" || true

if [ "$RC_CRASH" -eq 0 ]; then
  echo "FAIL: deploy.sh exited 0 for crashing image" >&2
  exit 1
fi

RUNNING_IMAGE_2="$(docker inspect -f '{{.Config.Image}}' "$("$INFRA_DIR/scripts/compose.sh" --env-file "$ENV_FILE" --compose-file "$COMPOSE_FILE" --state-dir "$STATE_DIR" -- ps -q backend)")"
CLUBS_CODE_2="$(curl -ksS -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" -o /dev/null -w '%{http_code}' "https://localhost:${HTTPS_PORT}/api/v1/clubs")"
DOWN_SECS_2="$(grep -cv '^200$' "$PROBE2_LOG" || true)"
echo "Crash-on-start rollback result: exit=$RC_CRASH, running_image=$RUNNING_IMAGE_2, /api/v1/clubs=$CLUBS_CODE_2, measured_downtime=${DOWN_SECS_2}s"
if [ "$RUNNING_IMAGE_2" != "$GOOD_BACKEND_IMAGE" ] || [ "$CLUBS_CODE_2" != "200" ]; then
  echo "FAIL: rollback after crash did not restore good image" >&2
  exit 1
fi

echo "=== [AC-11-07] 4. Verifying prod deployment guards (missing prod profile & fake provider) ==="
PROD_FAKE_ENV="$WORK_DIR/prod-fake.env"
sed -e 's/^DEPLOY_ENV=.*/DEPLOY_ENV=prod/' -e 's/^APP_DEMO_ENABLED=.*/APP_DEMO_ENABLED=false/' "$ENV_FILE" > "$PROD_FAKE_ENV"
if "$INFRA_DIR/scripts/deploy.sh" --env-file "$PROD_FAKE_ENV" --compose-file "$COMPOSE_FILE" --backend-image "$GOOD_BACKEND_IMAGE" --caddy-image "$GOOD_CADDY_IMAGE" --state-dir "$WORK_DIR/state-prod-fake"; then
  echo "FAIL: deploy.sh must refuse prod with APP_PAYMENTS_PROVIDER=fake" >&2
  exit 1
fi
echo "OK: deploy.sh refused prod + APP_PAYMENTS_PROVIDER=fake."

PROD_NOPROFILE_ENV="$WORK_DIR/prod-noprofile.env"
sed -e 's/^DEPLOY_ENV=.*/DEPLOY_ENV=prod/' -e 's/^SPRING_PROFILES_ACTIVE=.*/SPRING_PROFILES_ACTIVE=/' -e 's/^APP_DEMO_ENABLED=.*/APP_DEMO_ENABLED=false/' -e 's/^APP_PAYMENTS_PROVIDER=.*/APP_PAYMENTS_PROVIDER=mercadopago/' "$ENV_FILE" > "$PROD_NOPROFILE_ENV"
if "$INFRA_DIR/scripts/deploy.sh" --env-file "$PROD_NOPROFILE_ENV" --compose-file "$COMPOSE_FILE" --backend-image "$GOOD_BACKEND_IMAGE" --caddy-image "$GOOD_CADDY_IMAGE" --state-dir "$WORK_DIR/state-prod-noprofile"; then
  echo "FAIL: deploy.sh must refuse deployment when prod profile is missing" >&2
  exit 1
fi
echo "OK: deploy.sh refused missing prod profile."

echo "=== [AC-11-07] 5. Verifying backend FakeProviderGuard refuses prod + fake directly ==="
DB_NET="${PROJECT}_db"
set +e
GUARD_OUT="$(docker run --rm --network "$DB_NET" \
  -e SPRING_PROFILES_ACTIVE=prod \
  -e APP_NAME="Doble Pared" \
  -e APP_BASE_URL="https://localhost" \
  -e APP_MANAGE_TOKEN_SECRET="test-only-manage-token-secret-32-bytes-minimum" \
  -e APP_DEMO_ENABLED=false \
  -e APP_PAYMENTS_PROVIDER=fake \
  -e APP_MAIL_FROM="no-reply@localhost" \
  -e SPRING_MAIL_HOST=localhost \
  -e SPRING_MAIL_PORT=1025 \
  -e SPRING_DATASOURCE_URL="jdbc:postgresql://postgres:5432/courtbooking" \
  -e SPRING_DATASOURCE_USERNAME=courtbooking \
  -e SPRING_DATASOURCE_PASSWORD=test-only-db-password \
  "$GOOD_BACKEND_IMAGE" 2>&1)"
GUARD_RC=$?
set -e
if [ "$GUARD_RC" -eq 0 ] || ! printf '%s' "$GUARD_OUT" | grep -q 'APP_PAYMENTS_PROVIDER=fake is refused with the prod profile'; then
  echo "FAIL: backend FakeProviderGuard did not refuse prod + fake (rc=$GUARD_RC)" >&2
  printf '%s\n' "$GUARD_OUT" | tail -n 30 >&2
  exit 1
fi
echo "OK: backend FakeProviderGuard refused startup with prod + fake."

echo "PASS: AC-11-07 passed completely (bad-response downtime=${DOWN_SECS_1}s, crash downtime=${DOWN_SECS_2}s)."
