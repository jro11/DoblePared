#!/usr/bin/env bash
set -euo pipefail

# Verifies proxy security, forwarded headers, Secure cookies (SESSION & XSRF-TOKEN),
# client IP & X-Forwarded-For anti-spoofing on backend rate limits, Spec 11 headers,
# 64 KB body limit, actuator lockdown, /api 404, SSE non-buffering, non-root processes,
# network isolation, no secrets in docker history, and Playwright browser CSP/deep-link checks.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="$(cd "$INFRA_DIR/.." && pwd)"
COMPOSE_FILE="$INFRA_DIR/compose.prod.yml"

BACKEND_IMAGE="${BACKEND_IMAGE:-t109-doblepared-backend:test}"
CADDY_IMAGE="${CADDY_IMAGE:-t109-doblepared-caddy:test}"
PROJECT="t109-proxy-check"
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
DEMO_AUTH_USER="demo"
DEMO_AUTH_PASS="t113-proxy-security-pass"
DEMO_AUTH_HASH="$(docker run --rm "$CADDY_IMAGE" caddy hash-password --plaintext "$DEMO_AUTH_PASS" | tr -d '\r\n')"

cleanup() {
  docker rm -f "t109-ip-client-a-$$" "t109-ip-client-b-$$" >/dev/null 2>&1 || true
  "$INFRA_DIR/scripts/compose.sh" --env-file "$ENV_FILE" --compose-file "$COMPOSE_FILE" --state-dir "$WORK_DIR/state" --allow-undeployed -- down -v --remove-orphans >/dev/null 2>&1 || true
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

echo "=== 1. Deploying demo stack ($PROJECT) ==="
"$INFRA_DIR/scripts/deploy.sh" \
  --env-file "$ENV_FILE" \
  --compose-file "$COMPOSE_FILE" \
  --backend-image "$BACKEND_IMAGE" \
  --caddy-image "$CADDY_IMAGE" \
  --state-dir "$WORK_DIR/state" \
  --health-timeout 120

BACKEND_CID="$("$INFRA_DIR/scripts/compose.sh" --env-file "$ENV_FILE" --compose-file "$COMPOSE_FILE" --state-dir "$WORK_DIR/state" -- ps -q backend)"
CADDY_CID="$("$INFRA_DIR/scripts/compose.sh" --env-file "$ENV_FILE" --compose-file "$COMPOSE_FILE" --state-dir "$WORK_DIR/state" -- ps -q caddy)"
PG_CID="$("$INFRA_DIR/scripts/compose.sh" --env-file "$ENV_FILE" --compose-file "$COMPOSE_FILE" --state-dir "$WORK_DIR/state" -- ps -q postgres)"

echo "=== 2. Checking non-root processes, network isolation, and no public Postgres/Backend ports ==="
BACKEND_UID="$(docker exec "$BACKEND_CID" id -u | tr -d '\r')"
CADDY_UID="$(docker exec "$CADDY_CID" id -u | tr -d '\r')"
if [ "$BACKEND_UID" = "0" ] || [ "$CADDY_UID" = "0" ]; then
  echo "FAIL: container running as root (backend uid=$BACKEND_UID, caddy uid=$CADDY_UID)" >&2
  exit 1
fi
echo "OK: backend uid=$BACKEND_UID, caddy uid=$CADDY_UID (non-root)."

PG_PORTS="$(docker port "$PG_CID")"
BACKEND_PORTS="$(docker port "$BACKEND_CID")"
if [ -n "$PG_PORTS" ] || [ -n "$BACKEND_PORTS" ]; then
  echo "FAIL: postgres or backend has published host ports (pg='$PG_PORTS', backend='$BACKEND_PORTS')" >&2
  exit 1
fi
echo "OK: postgres and backend have zero published host ports."

echo "=== 3. Checking no secrets in image history ==="
for img in "$BACKEND_IMAGE" "$CADDY_IMAGE"; do
  if docker history --no-trunc "$img" | grep -iE "MP_ACCESS_TOKEN|MP_WEBHOOK_SECRET|APP_MANAGE_TOKEN_SECRET|POSTGRES_PASSWORD|BACKUP_ENCRYPTION_PASSPHRASE|DEMO_AUTH_PASSWORD_HASH|${DEMO_AUTH_PASS}"; then
    echo "FAIL: secret variable found in docker history of $img" >&2
    exit 1
  fi
done
echo "OK: no secrets in docker history."

echo "=== 4. Checking APP_NAME with space inside backend container ==="
ACTUAL_APP_NAME="$(docker exec "$BACKEND_CID" printenv APP_NAME | tr -d '\r')"
if [ "$ACTUAL_APP_NAME" != "Doble Pared" ]; then
  echo "FAIL: expected APP_NAME='Doble Pared', got '$ACTUAL_APP_NAME'" >&2
  exit 1
fi
echo "OK: APP_NAME='$ACTUAL_APP_NAME'."

echo "=== 5. Checking Spec 11 security headers ==="
HEADERS="$(curl -ksSI -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" "https://localhost:${HTTPS_PORT}/" | tr -d '\r')"
echo "$HEADERS" | grep -iq '^content-security-policy:.*script-src '\''self'\'''
echo "$HEADERS" | grep -iq '^content-security-policy:.*frame-ancestors '\''none'\'''
if echo "$HEADERS" | grep -iq '^content-security-policy:.*script-src[^;]*unsafe-inline'; then
  echo "FAIL: CSP script-src contains unsafe-inline" >&2
  exit 1
fi
echo "$HEADERS" | grep -iq '^strict-transport-security:.*max-age='
echo "$HEADERS" | grep -iq '^x-content-type-options:.*nosniff'
echo "$HEADERS" | grep -iq '^referrer-policy:.*strict-origin-when-cross-origin'
if echo "$HEADERS" | grep -iq '^server:'; then
  echo "FAIL: Server header should be stripped" >&2
  exit 1
fi
echo "OK: all Spec 11 headers verified."

echo "=== 6. Checking actuator health-only exposure ==="
HEALTH_CODE="$(curl -ksS -o /dev/null -w '%{http_code}' "https://localhost:${HTTPS_PORT}/actuator/health/readiness")"
ENV_UNAUTH_CODE="$(curl -ksS -o /dev/null -w '%{http_code}' "https://localhost:${HTTPS_PORT}/actuator/env")"
ENV_CODE="$(curl -ksS -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" -o /dev/null -w '%{http_code}' "https://localhost:${HTTPS_PORT}/actuator/env")"
ACT_ROOT_CODE="$(curl -ksS -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" -o /dev/null -w '%{http_code}' "https://localhost:${HTTPS_PORT}/actuator")"
if [ "$HEALTH_CODE" != "200" ] || [ "$ENV_UNAUTH_CODE" != "401" ] || [ "$ENV_CODE" != "404" ] || [ "$ACT_ROOT_CODE" != "404" ]; then
  echo "FAIL: actuator codes unexpected (readiness=$HEALTH_CODE, unauth_env=$ENV_UNAUTH_CODE, env=$ENV_CODE, root=$ACT_ROOT_CODE)" >&2
  exit 1
fi
echo "OK: actuator exposes only health without auth (readiness=200, unauth /actuator/env=401, auth /actuator=404, auth /actuator/env=404)."

echo "=== 7. Checking 64 KB request body limit ==="
BIG_BODY="$WORK_DIR/big.json"
node -e 'process.stdout.write("{\"email\":\"" + "a".repeat(70000) + "@example.com\"}")' > "$BIG_BODY"
BIG_CODE="$(curl -ksS -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" -o /dev/null -w '%{http_code}' -X POST -H "Content-Type: application/json" --data-binary @"$BIG_BODY" "https://localhost:${HTTPS_PORT}/api/v1/auth/forgot-password")"
if [ "$BIG_CODE" != "413" ]; then
  echo "FAIL: expected 413 for >64KB request body, got $BIG_CODE" >&2
  exit 1
fi
echo "OK: >64KB request body rejected with HTTP 413."

echo "=== 8. Checking nonexistent /api path does not return index.html 200 ==="
API_404_BODY="$WORK_DIR/api404.body"
API_404_CODE="$(curl -ksS -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" -o "$API_404_BODY" -w '%{http_code}' "https://localhost:${HTTPS_PORT}/api/v1/nonexistent-endpoint-check")"
if [ "$API_404_CODE" = "200" ] || grep -q '<app-root>' "$API_404_BODY"; then
  echo "FAIL: nonexistent /api path returned $API_404_CODE or index.html" >&2
  exit 1
fi
echo "OK: /api/v1/nonexistent-endpoint-check returned HTTP $API_404_CODE (not index.html)."

echo "=== 9. Checking Secure XSRF-TOKEN and SESSION cookies through Caddy ==="
COOKIE_JAR="$WORK_DIR/cookies.txt"
SESS_HEADERS="$(curl -ksSD - -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" -o /dev/null -c "$COOKIE_JAR" "https://localhost:${HTTPS_PORT}/api/v1/auth/session" | tr -d '\r')"
if ! printf '%s\n' "$SESS_HEADERS" | grep -iq '^set-cookie:.*XSRF-TOKEN=.*;.*Secure'; then
  echo "FAIL: XSRF-TOKEN cookie is not marked Secure:" >&2
  printf '%s\n' "$SESS_HEADERS" >&2
  exit 1
fi
XSRF_TOKEN="$(awk '$6 == "XSRF-TOKEN" { print $7 }' "$COOKIE_JAR" | tail -n 1)"
REG_HEADERS="$(curl -ksSD - -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" -o "$WORK_DIR/reg.body" -b "$COOKIE_JAR" -c "$COOKIE_JAR" \
  -X POST \
  -H "Content-Type: application/json" \
  -H "X-XSRF-TOKEN: ${XSRF_TOKEN}" \
  -d '{"fullName":"Proxy Test","email":"proxy-test@example.com","password":"ValidPassword123!","phone":"+5491112345678","locale":"es"}' \
  "https://localhost:${HTTPS_PORT}/api/v1/auth/register" | tr -d '\r')"
if ! printf '%s\n' "$REG_HEADERS" | grep -iq '^set-cookie:.*SESSION=.*;.*Secure'; then
  echo "FAIL: SESSION cookie is not marked Secure:" >&2
  printf '%s\n' "$REG_HEADERS" >&2
  cat "$WORK_DIR/reg.body" >&2
  exit 1
fi
echo "OK: both XSRF-TOKEN and SESSION cookies carry the Secure attribute."

echo "=== 10. Checking client IP (two distinct clients + spoofed X-Forwarded-For + untrusted-proxy control) ==="
# AuthRateLimiter allows 5 forgot-password requests per IP per hour.
# Attach two separate client containers to the edge network so they have distinct real IPs.
EDGE_NET="${PROJECT}_edge"
CADDY_IP="$(docker inspect -f "{{with index .NetworkSettings.Networks \"${EDGE_NET}\"}}{{.IPAddress}}{{end}}" "$CADDY_CID" | tr -d '\r')"
CLIENT_A="t109-ip-client-a-$$"
CLIENT_B="t109-ip-client-b-$$"
docker run -d --name "$CLIENT_A" --network "$EDGE_NET" curlimages/curl:8.13.0 sleep 120 >/dev/null
docker run -d --name "$CLIENT_B" --network "$EDGE_NET" curlimages/curl:8.13.0 sleep 120 >/dev/null

send_forgot_from_client() {
  local cid="$1"
  local spoof_ip="$2"
  local email="$3"
  docker exec "$cid" sh -c '
    curl -ksS -u "'"${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}"'" --resolve "localhost:8443:'"$CADDY_IP"'" -c /tmp/c.txt "https://localhost:8443/api/v1/auth/session" >/dev/null
    XSRF="$(awk '\''$6 == "XSRF-TOKEN" { print $7 }'\'' /tmp/c.txt | tail -n 1)"
    curl -ksS -u "'"${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}"'" --resolve "localhost:8443:'"$CADDY_IP"'" -o /tmp/r.body -w "%{http_code}" -b /tmp/c.txt \
      -X POST \
      -H "Content-Type: application/json" \
      -H "X-XSRF-TOKEN: ${XSRF}" \
      -H "X-Forwarded-For: '"$spoof_ip"'" \
      -d "{\"email\":\"'"$email"'\"}" \
      "https://localhost:8443/api/v1/auth/forgot-password"
  ' | tr -d '\r'
}

# 10a. Trusted Caddy: client A gets 5 requests (ignoring distinct spoofed X-Forwarded-For), 6th is 429.
for i in 1 2 3 4 5; do
  CODE="$(send_forgot_from_client "$CLIENT_A" "198.51.100.${i}" "client-a-${i}@example.com")"
  if [ "$CODE" = "429" ]; then
    echo "FAIL: client A hit rate limit too early on request $i" >&2
    exit 1
  fi
done
CODE_A6="$(send_forgot_from_client "$CLIENT_A" "198.51.100.6" "client-a-6@example.com")"
if [ "$CODE_A6" != "429" ]; then
  echo "FAIL: client A 6th request with spoofed X-Forwarded-For expected 429, got $CODE_A6" >&2
  exit 1
fi

# 10b. Trusted Caddy: client B (different real IP) must have its own separate 5-request bucket.
for i in 1 2 3 4 5; do
  CODE="$(send_forgot_from_client "$CLIENT_B" "198.51.100.${i}" "client-b-${i}@example.com")"
  if [ "$CODE" = "429" ]; then
    echo "FAIL: client B hit rate limit on request $i (bucket was wrongly shared with client A)" >&2
    exit 1
  fi
done
CODE_B6="$(send_forgot_from_client "$CLIENT_B" "198.51.100.6" "client-b-6@example.com")"
if [ "$CODE_B6" != "429" ]; then
  echo "FAIL: client B 6th request expected 429, got $CODE_B6" >&2
  exit 1
fi
echo "OK: with Caddy trusted, client A and client B each had their own 5-request bucket and spoofed X-Forwarded-For was ignored."

# 10b-2. AC-11-10: Booking attempts through Caddy ignore spoofed X-Forwarded-For and Forwarded headers.
BOOKING_DATE="$(node -e 'console.log(new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10))')"
AVAIL_JSON="$(curl -ksS -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" "https://localhost:${HTTPS_PORT}/api/v1/clubs/club-demo/availability?date=${BOOKING_DATE}")"
read -r BOOKING_COURT_ID BOOKING_STARTS_AT <<< "$(printf '%s' "$AVAIL_JSON" | node -e '
  const data = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  for (const c of data.courts || []) {
    const slot = (c.slots || []).find((s) => s.status === "AVAILABLE");
    if (slot) {
      console.log(c.court.id + " " + slot.startsAt);
      process.exit(0);
    }
  }
  process.exit(1);
')"

send_booking_from_client() {
  local cid="$1"
  local spoof_ip="$2"
  local key="$3"
  local email="$4"
  docker exec "$cid" sh -c '
    curl -ksS -u "'"${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}"'" --resolve "localhost:8443:'"$CADDY_IP"'" -c /tmp/bc.txt "https://localhost:8443/api/v1/auth/session" >/dev/null
    XSRF="$(awk '\''$6 == "XSRF-TOKEN" { print $7 }'\'' /tmp/bc.txt | tail -n 1)"
    CODE="$(curl -ksS -u "'"${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}"'" --resolve "localhost:8443:'"$CADDY_IP"'" -o /tmp/br.body -w "%{http_code}" -b /tmp/bc.txt \
      -X POST \
      -H "Content-Type: application/json" \
      -H "X-XSRF-TOKEN: ${XSRF}" \
      -H "Idempotency-Key: '"$key"'" \
      -H "X-Forwarded-For: '"$spoof_ip"'" \
      -H "Forwarded: for='"$spoof_ip"'" \
      -d "{\"courtId\":\"'"$BOOKING_COURT_ID"'\",\"startsAt\":\"'"$BOOKING_STARTS_AT"'\",\"locale\":\"es\",\"customer\":{\"name\":\"Proxy Player\",\"email\":\"'"$email"'\",\"phone\":\"+5493515550000\"}}" \
      "https://localhost:8443/api/v1/clubs/club-demo/bookings")"
    printf "%s %s" "$CODE" "$(cat /tmp/br.body)"
  ' | tr -d '\r'
}

for i in $(seq 1 10); do
  KEY="$(printf '00000000-0000-4000-8000-%012d' "$i")"
  RESP="$(send_booking_from_client "$CLIENT_A" "198.51.100.${i}" "$KEY" "booking-a-${i}@example.com")"
  CODE="${RESP%% *}"
  if [ "$i" -eq 1 ] && [ "$CODE" != "201" ]; then
    echo "FAIL: AC-11-10 client A 1st booking expected 201, got $RESP" >&2
    exit 1
  fi
  if [ "$i" -gt 1 ] && [ "$CODE" != "409" ]; then
    echo "FAIL: AC-11-10 client A attempt $i expected 409 SLOT_TAKEN, got $RESP" >&2
    exit 1
  fi
done
RESP_A11="$(send_booking_from_client "$CLIENT_A" "198.51.100.11" "00000000-0000-4000-8000-000000000011" "booking-a-11@example.com")"
CODE_A11="${RESP_A11%% *}"
if [ "$CODE_A11" != "429" ] || ! printf '%s' "$RESP_A11" | grep -q '"code":"RATE_LIMITED"'; then
  echo "FAIL: AC-11-10 client A 11th booking with spoofed X-Forwarded-For and Forwarded expected 429 RATE_LIMITED, got $RESP_A11" >&2
  exit 1
fi
RESP_B1="$(send_booking_from_client "$CLIENT_B" "198.51.100.1" "00000000-0000-4000-8000-000000000101" "booking-b-1@example.com")"
CODE_B1="${RESP_B1%% *}"
if [ "$CODE_B1" = "429" ]; then
  echo "FAIL: AC-11-10 client B should have its own booking attempt bucket, got $RESP_B1" >&2
  exit 1
fi
echo "OK: AC-11-10 booking limits through Caddy ignored spoofed X-Forwarded-For and Forwarded (11th -> 429 RATE_LIMITED; client B unaffected)."

# 10c. Negative control: when Caddy is NOT trusted (SERVER_TRUSTED_PROXIES=192.0.2.1/32),
# client A and client B must share Caddy's single IP bucket (client B fails on its 1st request).
UNTRUSTED_ENV="$WORK_DIR/demo-untrusted.env"
cp "$ENV_FILE" "$UNTRUSTED_ENV"
printf '\nSERVER_TRUSTED_PROXIES=192.0.2.1/32\n' >> "$UNTRUSTED_ENV"
"$INFRA_DIR/scripts/compose.sh" --env-file "$UNTRUSTED_ENV" --compose-file "$COMPOSE_FILE" --state-dir "$WORK_DIR/state" -- up -d backend >/dev/null
for _ in $(seq 1 45); do
  if curl -ksS "https://localhost:${HTTPS_PORT}/actuator/health/readiness" 2>/dev/null | grep -q '"status":"UP"'; then
    break
  fi
  sleep 1
done

for i in 1 2 3 4 5; do
  CODE="$(send_forgot_from_client "$CLIENT_A" "198.51.100.${i}" "ctrl-a-${i}@example.com")"
  if [ "$CODE" = "429" ]; then
    echo "FAIL: control client A hit rate limit too early on request $i" >&2
    exit 1
  fi
done
CODE_CTRL_B1="$(send_forgot_from_client "$CLIENT_B" "203.0.113.1" "ctrl-b-1@example.com")"
if [ "$CODE_CTRL_B1" != "429" ]; then
  echo "FAIL: control failed — with Caddy untrusted, client B 1st request should share Caddy's IP and return 429, got $CODE_CTRL_B1" >&2
  exit 1
fi
docker rm -f "$CLIENT_A" "$CLIENT_B" >/dev/null 2>&1 || true
echo "OK: negative control passed — with Caddy untrusted, client A and client B shared the 5-request limit (client B got 429 on request 1)."

echo "=== 11. Checking text/event-stream is delivered immediately without buffering ==="
# Run a tiny ephemeral SSE server + our exact Caddy image on a private test network.
# The server sends chunk 1 immediately and then sleeps 10s before closing.
# With flush_interval -1, curl --max-time 3 must receive chunk 1 before the server finishes.
SSE_NET="t109-sse-net-$$"
SSE_UPSTREAM="t109-sse-up-$$"
SSE_CADDY="t109-sse-caddy-$$"
SSE_PORT="$(node -e 'const n=require("node:net");const s=n.createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close();});')"
cleanup_sse() {
  docker rm -f "$SSE_CADDY" "$SSE_UPSTREAM" >/dev/null 2>&1 || true
  docker network rm "$SSE_NET" >/dev/null 2>&1 || true
}
docker network create "$SSE_NET" >/dev/null
docker run -d --name "$SSE_UPSTREAM" --network "$SSE_NET" python:3.13-alpine \
  python3 -u -c "import time; from http.server import BaseHTTPRequestHandler, HTTPServer
class H(BaseHTTPRequestHandler):
  def do_GET(self):
    self.send_response(200)
    self.send_header('Content-Type', 'text/event-stream')
    self.send_header('Cache-Control', 'no-cache')
    self.end_headers()
    self.wfile.write(b'data: immediate-event\n\n')
    self.wfile.flush()
    time.sleep(10)
  def log_message(self, *a): pass
HTTPServer(('0.0.0.0', 8080), H).serve_forever()" >/dev/null
docker run -d --name "$SSE_CADDY" --network "$SSE_NET" \
  -p "${SSE_PORT}:8443" \
  -e APP_DOMAIN=localhost \
  -e CADDY_TLS_DIRECTIVE="tls internal" \
  -e BACKEND_UPSTREAM="${SSE_UPSTREAM}:8080" \
  "$CADDY_IMAGE" >/dev/null
sleep 2
SSE_OUT="$WORK_DIR/sse.out"
SSE_HDR="$WORK_DIR/sse.hdr"
set +e
curl -ksSN --max-time 3 -D "$SSE_HDR" -o "$SSE_OUT" "https://localhost:${SSE_PORT}/api/v1/sse-test"
set -e
cleanup_sse
if ! grep -iq '^content-type:.*text/event-stream' "$SSE_HDR" || ! grep -q 'data: immediate-event' "$SSE_OUT"; then
  echo "FAIL: text/event-stream was buffered or failed:" >&2
  cat "$SSE_HDR" >&2
  cat "$SSE_OUT" >&2
  exit 1
fi
echo "OK: text/event-stream chunk arrived immediately without waiting for upstream close."

echo "=== 12. Checking real Angular app through Caddy in Playwright (CSP + /clubes deep link) ==="
if [ -d "$ROOT_DIR/e2e/node_modules/@playwright/test" ]; then
  NODE_PATH="$ROOT_DIR/e2e/node_modules" node -e '
    const { chromium } = require("@playwright/test");
    (async () => {
      const [url, username, password] = process.argv.slice(1);
      const browser = await chromium.launch();
      const context = await browser.newContext({
        ignoreHTTPSErrors: true,
        httpCredentials: { username, password },
      });
      const page = await context.newPage();
      const cspErrors = [];
      const pageErrors = [];
      page.on("console", (msg) => {
        if (msg.type() === "error" || msg.text().toLowerCase().includes("content security policy")) {
          cspErrors.push(`${msg.type()}: ${msg.text()}`);
        }
      });
      page.on("pageerror", (err) => pageErrors.push(String(err)));

      const resp = await page.goto(url, { waitUntil: "networkidle", timeout: 30000 });
      if (!resp || resp.status() !== 200) {
        throw new Error(`Expected HTTP 200 for ${url}, got ${resp ? resp.status() : "null"}`);
      }
      const rootHtml = await page.locator("app-root").innerHTML();
      if (!rootHtml || rootHtml.trim().length === 0) {
        throw new Error("Angular app-root rendered empty on /clubes");
      }
      await browser.close();
      if (cspErrors.length > 0 || pageErrors.length > 0) {
        throw new Error(`Browser errors detected:\nConsole: ${cspErrors.join("\n")}\nPage: ${pageErrors.join("\n")}`);
      }
      console.log("OK: Playwright loaded /clubes through Caddy with HTTP 200 and 0 console/CSP/page errors.");
    })().catch((err) => {
      console.error(err);
      process.exit(1);
    });
  ' "https://localhost:${HTTPS_PORT}/clubes" "$DEMO_AUTH_USER" "$DEMO_AUTH_PASS"
else
  echo "SKIP: e2e/node_modules not installed; run npm ci in e2e/ to enable Playwright check." >&2
  exit 1
fi

echo "PASS: all proxy, security, forwarded-header, SSE, and browser checks passed."
