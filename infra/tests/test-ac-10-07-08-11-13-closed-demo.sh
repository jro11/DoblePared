#!/usr/bin/env bash
set -euo pipefail

# Verifies T-113 closed demo acceptance criteria end-to-end with real Docker containers and Playwright:
# - AC-10-07: Without the password, every page, file, and API operation of the demo answers 401;
#             only /actuator/health/** stays open; the backend never receives Authorization;
#             with httpCredentials in Playwright, deep link, assets, API, and simulated payment work.
# - AC-10-08: With APP_DEMO_ENABLED=true (prod profile), sample clubs and accounts exist after
#             first start and a second start does not repeat them. With prod and demo disabled,
#             no password is asked and no sample data is loaded.
# - AC-11-13: Given a server .env where any secret keeps its example value, or demo lacks a valid
#             bcrypt hash (missing, lost '$', or unescaped '$' for Compose), or prod enables demo,
#             deploy.sh stops before changing anything and what was running stays untouched.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="$(cd "$INFRA_DIR/.." && pwd)"
COMPOSE_FILE="$INFRA_DIR/compose.prod.yml"

BACKEND_IMAGE="${BACKEND_IMAGE:-t113-doblepared-backend:test}"
CADDY_IMAGE="${CADDY_IMAGE:-t113-doblepared-caddy:test}"

DEMO_PROJECT="t113-closed-demo"
PROD_PROJECT="t113-open-prod"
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

read -r DEMO_HTTP DEMO_HTTPS PROD_HTTP PROD_HTTPS <<< "$(free_ports)"

DEMO_ENV="$WORK_DIR/demo.env"
PROD_ENV="$WORK_DIR/prod.env"
DEMO_STATE="$WORK_DIR/state-demo"
PROD_STATE="$WORK_DIR/state-prod"

DEMO_AUTH_USER="demo-reviewer"
DEMO_AUTH_PASS="t113-closed-demo-secret-pass"
DEMO_AUTH_HASH="$(docker run --rm "$CADDY_IMAGE" caddy hash-password --plaintext "$DEMO_AUTH_PASS" | tr -d '\r\n')"

ECHO_NET="t113-auth-echo-net-$$"
ECHO_UPSTREAM="t113-auth-echo-up-$$"
ECHO_CADDY="t113-auth-echo-caddy-$$"

cleanup() {
  docker rm -f "$ECHO_CADDY" "$ECHO_UPSTREAM" >/dev/null 2>&1 || true
  docker network rm "$ECHO_NET" >/dev/null 2>&1 || true
  "$INFRA_DIR/scripts/compose.sh" --env-file "$DEMO_ENV" --compose-file "$COMPOSE_FILE" --state-dir "$DEMO_STATE" --allow-undeployed -- down -v --remove-orphans >/dev/null 2>&1 || true
  "$INFRA_DIR/scripts/compose.sh" --env-file "$PROD_ENV" --compose-file "$COMPOSE_FILE" --state-dir "$PROD_STATE" --allow-undeployed -- down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

cat > "$DEMO_ENV" <<EOF
DEPLOY_ENV=demo
COMPOSE_PROJECT_NAME=${DEMO_PROJECT}
APP_DOMAIN=localhost
APP_BASE_URL=https://localhost:${DEMO_HTTPS}
HTTP_PORT=${DEMO_HTTP}
HTTPS_PORT=${DEMO_HTTPS}
CADDY_GLOBAL_OPTIONS=
CADDY_TLS_DIRECTIVE=tls internal
SPRING_PROFILES_ACTIVE=prod
APP_NAME="Doble Pared"
APP_DEMO_ENABLED=true
DEMO_AUTH_USER=${DEMO_AUTH_USER}
DEMO_AUTH_PASSWORD_HASH='${DEMO_AUTH_HASH}'
APP_PAYMENTS_PROVIDER=fake
APP_MANAGE_TOKEN_SECRET=t113-test-only-manage-token-secret-32-bytes-minimum
POSTGRES_DB=courtbooking
POSTGRES_USER=courtbooking
POSTGRES_PASSWORD=t113-test-only-db-password
APP_MAIL_FROM=no-reply@localhost
SPRING_MAIL_HOST=localhost
SPRING_MAIL_PORT=1025
SPRING_MAIL_USERNAME=
SPRING_MAIL_PASSWORD=
BACKUP_ENCRYPTION_PASSPHRASE=t113-test-only-backup-passphrase
EOF

cat > "$PROD_ENV" <<EOF
DEPLOY_ENV=prod
COMPOSE_PROJECT_NAME=${PROD_PROJECT}
APP_DOMAIN=localhost
APP_BASE_URL=https://localhost:${PROD_HTTPS}
HTTP_PORT=${PROD_HTTP}
HTTPS_PORT=${PROD_HTTPS}
CADDY_GLOBAL_OPTIONS=
CADDY_TLS_DIRECTIVE=tls internal
SPRING_PROFILES_ACTIVE=prod
APP_NAME="Doble Pared"
APP_DEMO_ENABLED=false
APP_PAYMENTS_PROVIDER=mercadopago
MP_ACCESS_TOKEN=t113-test-only-mp-access-token
MP_WEBHOOK_SECRET=t113-test-only-mp-webhook-secret
APP_MANAGE_TOKEN_SECRET=t113-test-only-prod-manage-token-secret-32-bytes-min
POSTGRES_DB=courtbooking
POSTGRES_USER=courtbooking
POSTGRES_PASSWORD=t113-test-only-prod-db-password
APP_MAIL_FROM=no-reply@localhost
SPRING_MAIL_HOST=localhost
SPRING_MAIL_PORT=1025
SPRING_MAIL_USERNAME=
SPRING_MAIL_PASSWORD=
BACKUP_ENCRYPTION_PASSPHRASE=t113-test-only-prod-backup-passphrase
EOF

assert_401_basic() {
  local desc="$1"
  shift
  local hdrs
  hdrs="$(curl -ksSD - -o /dev/null "$@" | tr -d '\r')"
  if ! printf '%s\n' "$hdrs" | grep -Eq '^HTTP/[0-9.]+ 401([[:space:]]|$)'; then
    echo "FAIL [$desc]: expected HTTP 401, got:" >&2
    printf '%s\n' "$hdrs" >&2
    exit 1
  fi
  if ! printf '%s\n' "$hdrs" | grep -Eiq '^www-authenticate:[[:space:]]*basic'; then
    echo "FAIL [$desc]: missing WWW-Authenticate: Basic header:" >&2
    printf '%s\n' "$hdrs" >&2
    exit 1
  fi
}

seed_table_counts() {
  local env_file="$1"
  local state_dir="$2"
  "$INFRA_DIR/scripts/compose.sh" --env-file "$env_file" --compose-file "$COMPOSE_FILE" --state-dir "$state_dir" --allow-undeployed -- exec -T postgres \
    psql -U courtbooking -d courtbooking -At -c "
      SELECT 'app_user:' || count(*) FROM app_user
      UNION ALL SELECT 'club:' || count(*) FROM club
      UNION ALL SELECT 'club_member:' || count(*) FROM club_member
      UNION ALL SELECT 'court:' || count(*) FROM court
      UNION ALL SELECT 'opening_hours:' || count(*) FROM opening_hours
      UNION ALL SELECT 'price_rule:' || count(*) FROM price_rule
      ORDER BY 1;
    " | tr -d '\r'
}

echo "=== [AC-10-07 / AC-10-08] 1. Deploying closed demo stack (deploy.sh runs without password) ==="
"$INFRA_DIR/scripts/deploy.sh" \
  --env-file "$DEMO_ENV" \
  --compose-file "$COMPOSE_FILE" \
  --backend-image "$BACKEND_IMAGE" \
  --caddy-image "$CADDY_IMAGE" \
  --state-dir "$DEMO_STATE" \
  --health-timeout 120

echo "=== [AC-10-07] 2. Checking unauthenticated 401s, wrong password 401, and open /actuator/health/** ==="
AUTH_INDEX="$(curl -ksS -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" "https://localhost:${DEMO_HTTPS}/")"
JS_ASSET="$(printf '%s' "$AUTH_INDEX" | grep -oE 'main-[A-Za-z0-9_-]+\.js' | head -n 1 || true)"
CSS_ASSET="$(printf '%s' "$AUTH_INDEX" | grep -oE 'styles-[A-Za-z0-9_-]+\.css' | head -n 1 || true)"
if [ -z "$JS_ASSET" ] || [ -z "$CSS_ASSET" ]; then
  echo "FAIL: could not extract built JS/CSS assets from index.html" >&2
  exit 1
fi

assert_401_basic "GET / without auth" "https://localhost:${DEMO_HTTPS}/"
assert_401_basic "GET /clubes deep link without auth" "https://localhost:${DEMO_HTTPS}/clubes"
assert_401_basic "GET /${JS_ASSET} without auth" "https://localhost:${DEMO_HTTPS}/${JS_ASSET}"
assert_401_basic "GET /${CSS_ASSET} without auth" "https://localhost:${DEMO_HTTPS}/${CSS_ASSET}"
assert_401_basic "GET /api/v1/clubs without auth" "https://localhost:${DEMO_HTTPS}/api/v1/clubs"
assert_401_basic "GET /api/v1/auth/session without auth" "https://localhost:${DEMO_HTTPS}/api/v1/auth/session"
assert_401_basic "POST /api/v1/clubs/club-demo/bookings without auth" -X POST -H "Content-Type: application/json" -d '{}' "https://localhost:${DEMO_HTTPS}/api/v1/clubs/club-demo/bookings"
assert_401_basic "GET /actuator/env without auth" "https://localhost:${DEMO_HTTPS}/actuator/env"
assert_401_basic "GET /api/v1/clubs with wrong password" -u "${DEMO_AUTH_USER}:wrong-password" "https://localhost:${DEMO_HTTPS}/api/v1/clubs"

HEALTH_ROOT_CODE="$(curl -ksS -o "$WORK_DIR/health-root.body" -w '%{http_code}' "https://localhost:${DEMO_HTTPS}/actuator/health")"
if [ "$HEALTH_ROOT_CODE" = "401" ] || ! grep -q '"status":' "$WORK_DIR/health-root.body"; then
  echo "FAIL: /actuator/health should stay open without password, got code=${HEALTH_ROOT_CODE} body=$(cat "$WORK_DIR/health-root.body")" >&2
  exit 1
fi
for health_path in /actuator/health/readiness /actuator/health/liveness; do
  HCODE="$(curl -ksS -o "$WORK_DIR/health.body" -w '%{http_code}' "https://localhost:${DEMO_HTTPS}${health_path}")"
  if [ "$HCODE" != "200" ] || ! grep -q '"status":"UP"' "$WORK_DIR/health.body"; then
    echo "FAIL: ${health_path} expected 200 UP without password, got code=${HCODE} body=$(cat "$WORK_DIR/health.body")" >&2
    exit 1
  fi
done
echo "OK: every page, asset (${JS_ASSET}, ${CSS_ASSET}), API operation, and /actuator/env answered 401 without password; /actuator/health/** answered 200 UP."

echo "=== [AC-10-07] 3. Proving Caddy never forwards Authorization header to backend ==="
ECHO_PORT="$(node -e 'const n=require("node:net");const s=n.createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close();});')"
docker network create "$ECHO_NET" >/dev/null
docker run -d --name "$ECHO_UPSTREAM" --network "$ECHO_NET" python:3.13-alpine \
  python3 -u -c "import json; from http.server import BaseHTTPRequestHandler, HTTPServer
class H(BaseHTTPRequestHandler):
  def do_GET(self):
    hdrs = {k.lower(): v for k, v in self.headers.items()}
    body = json.dumps({'path': self.path, 'has_authorization': 'authorization' in hdrs, 'header_names': sorted(hdrs.keys())}).encode()
    self.send_response(200)
    self.send_header('Content-Type', 'application/json')
    self.end_headers()
    self.wfile.write(body)
  def log_message(self, *a): pass
HTTPServer(('0.0.0.0', 8080), H).serve_forever()" >/dev/null
docker run -d --name "$ECHO_CADDY" --network "$ECHO_NET" \
  -p "${ECHO_PORT}:8443" \
  -e APP_DOMAIN=localhost \
  -e CADDY_TLS_DIRECTIVE="tls internal" \
  -e BACKEND_UPSTREAM="${ECHO_UPSTREAM}:8080" \
  -e APP_DEMO_ENABLED=true \
  -e DEMO_AUTH_USER="$DEMO_AUTH_USER" \
  -e DEMO_AUTH_PASSWORD_HASH="$DEMO_AUTH_HASH" \
  "$CADDY_IMAGE" >/dev/null
for _ in $(seq 1 20); do
  if curl -ksS -o /dev/null "https://localhost:${ECHO_PORT}/actuator/health/readiness" 2>/dev/null; then
    break
  fi
  sleep 1
done

assert_401_basic "echo /api/v1/headers without auth" "https://localhost:${ECHO_PORT}/api/v1/headers"
API_ECHO="$(curl -ksS -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" "https://localhost:${ECHO_PORT}/api/v1/headers")"
HEALTH_ECHO="$(curl -ksS -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" "https://localhost:${ECHO_PORT}/actuator/health/readiness")"
if ! printf '%s' "$API_ECHO" | grep -q '"has_authorization": false' || ! printf '%s' "$HEALTH_ECHO" | grep -q '"has_authorization": false'; then
  echo "FAIL: backend received Authorization header! api=${API_ECHO} health=${HEALTH_ECHO}" >&2
  exit 1
fi
docker rm -f "$ECHO_CADDY" "$ECHO_UPSTREAM" >/dev/null 2>&1 || true
docker network rm "$ECHO_NET" >/dev/null 2>&1 || true
echo "OK: Caddy stripped Authorization header on both /api/* and /actuator/health/* upstreams."

echo "=== [AC-10-08] 4. Verifying seeded clubs & accounts on first start and idempotency on second start ==="
CLUBS_JSON="$(curl -ksS -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" "https://localhost:${DEMO_HTTPS}/api/v1/clubs")"
if ! printf '%s' "$CLUBS_JSON" | grep -q '"slug":"club-demo"' || ! printf '%s' "$CLUBS_JSON" | grep -q '"slug":"club-norte"'; then
  echo "FAIL: seeded clubs missing from /api/v1/clubs: $CLUBS_JSON" >&2
  exit 1
fi

LOGIN_COOKIES="$WORK_DIR/login-cookies.txt"
curl -ksS -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" -c "$LOGIN_COOKIES" "https://localhost:${DEMO_HTTPS}/api/v1/auth/session" >/dev/null
LOGIN_XSRF="$(awk '$6 == "XSRF-TOKEN" { print $7 }' "$LOGIN_COOKIES" | tail -n 1)"
LOGIN_CODE="$(curl -ksS -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" -o /dev/null -w '%{http_code}' -b "$LOGIN_COOKIES" -c "$LOGIN_COOKIES" \
  -X POST \
  -H "Content-Type: application/json" \
  -H "X-XSRF-TOKEN: ${LOGIN_XSRF}" \
  -d '{"email":"player@example.com","password":"demo-password"}' \
  "https://localhost:${DEMO_HTTPS}/api/v1/auth/login")"
if [ "$LOGIN_CODE" != "200" ]; then
  echo "FAIL: seeded player@example.com login failed with HTTP $LOGIN_CODE" >&2
  exit 1
fi

COUNTS_FIRST="$(seed_table_counts "$DEMO_ENV" "$DEMO_STATE")"
echo "Seed table counts after first start:"
echo "$COUNTS_FIRST"

"$INFRA_DIR/scripts/compose.sh" --env-file "$DEMO_ENV" --compose-file "$COMPOSE_FILE" --state-dir "$DEMO_STATE" -- restart backend >/dev/null
for _ in $(seq 1 60); do
  if curl -ksS "https://localhost:${DEMO_HTTPS}/actuator/health/readiness" 2>/dev/null | grep -q '"status":"UP"'; then
    break
  fi
  sleep 1
done

COUNTS_SECOND="$(seed_table_counts "$DEMO_ENV" "$DEMO_STATE")"
if [ "$COUNTS_FIRST" != "$COUNTS_SECOND" ]; then
  echo "FAIL: second start repeated or altered seed data!" >&2
  diff -u <(printf '%s\n' "$COUNTS_FIRST") <(printf '%s\n' "$COUNTS_SECOND") >&2 || true
  exit 1
fi
echo "OK: AC-10-08 demo sample data loaded on first start (with prod profile) and unchanged after restart."

echo "=== [AC-10-07] 5. Playwright journey with httpCredentials: deep link, assets, API, simulated payment ==="
if [ ! -d "$ROOT_DIR/e2e/node_modules/@playwright/test" ]; then
  echo "FAIL: e2e/node_modules/@playwright/test not installed; run npm ci in e2e/." >&2
  exit 1
fi

NODE_PATH="$ROOT_DIR/e2e/node_modules" node -e '
  const { chromium, expect } = require("@playwright/test");
  const { randomUUID } = require("node:crypto");

  (async () => {
    const [baseUrl, username, password] = process.argv.slice(1);
    const browser = await chromium.launch();
    const context = await browser.newContext({
      baseURL: baseUrl,
      ignoreHTTPSErrors: true,
      locale: "es-AR",
      httpCredentials: { username, password },
    });
    const page = await context.newPage();

    const errors = [];
    const assetUrls = [];
    page.on("console", (msg) => {
      if (msg.type() === "error" || msg.text().toLowerCase().includes("content security policy")) {
        errors.push(`console.${msg.type()}: ${msg.text()}`);
      }
    });
    page.on("pageerror", (err) => errors.push(`pageerror: ${err}`));
    page.on("response", (resp) => {
      const url = resp.url();
      if (url.startsWith(baseUrl)) {
        if (resp.status() >= 400) {
          errors.push(`HTTP ${resp.status()} for ${url}`);
        }
        if (/\.(js|css|svg|png|woff2?)(\?|$)/.test(url)) {
          assetUrls.push(url);
        }
      }
    });

    // 1. Deep link /clubes + assets behind password
    const nav = await page.goto("/clubes", { waitUntil: "networkidle", timeout: 30000 });
    if (!nav || nav.status() !== 200) {
      throw new Error(`Expected 200 on /clubes, got ${nav ? nav.status() : "null"}`);
    }
    await expect(page.getByRole("heading", { name: "Club Demo" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("heading", { name: "Club Norte" })).toBeVisible({ timeout: 15000 });
    if (assetUrls.length === 0) {
      throw new Error("Expected loaded static assets behind Basic Auth");
    }

    // 2. API behind password (availability + create booking)
    const api = async (method, path, opts = {}) => {
      const cookies = await context.cookies(baseUrl);
      const xsrf = cookies.find((c) => c.name === "XSRF-TOKEN")?.value;
      const headers = { ...(opts.headers || {}) };
      if (method !== "GET" && xsrf) headers["X-XSRF-TOKEN"] = xsrf;
      const res = await context.request.fetch(`${baseUrl}/api/v1${path}`, {
        method,
        headers,
        data: opts.data,
      });
      if (!res.ok()) {
        throw new Error(`${method} /api/v1${path} -> ${res.status()} ${await res.text()}`);
      }
      return res.json();
    };

    const clubs = await api("GET", "/clubs");
    if (!clubs.some((c) => c.slug === "club-demo")) {
      throw new Error("club-demo not returned by /api/v1/clubs");
    }
    await api("GET", "/auth/session");

    const DAY_MS = 24 * 60 * 60 * 1000;
    let chosen = null;
    for (let day = 1; day <= 6 && !chosen; day += 1) {
      const date = new Date(Date.now() + day * DAY_MS).toISOString().slice(0, 10);
      const avail = await api("GET", `/clubs/club-demo/availability?date=${date}`);
      for (const { court, slots } of avail.courts) {
        const slot = slots.find((s) => s.status === "AVAILABLE");
        if (slot) {
          chosen = { courtId: court.id, startsAt: slot.startsAt };
          break;
        }
      }
    }
    if (!chosen) throw new Error("No available slot found in club-demo");

    const booking = await api("POST", "/clubs/club-demo/bookings", {
      headers: { "Idempotency-Key": randomUUID() },
      data: {
        ...chosen,
        customer: { name: "Ana Demo", email: "ana-demo@example.com", phone: "+54 351 555 0199" },
        locale: "es",
      },
    });
    const fetchBooking = () =>
      api("GET", `/bookings/${booking.reference}`, { headers: { "X-Manage-Token": booking.manageToken } });
    if ((await fetchBooking()).status !== "PENDING_PAYMENT") {
      throw new Error("New booking was not PENDING_PAYMENT");
    }

    // 3. Payment with simulator behind password
    const checkoutUrl = new URL(booking.checkoutUrl, baseUrl);
    const checkoutPath = checkoutUrl.pathname + checkoutUrl.search;
    await page.goto(checkoutPath, { waitUntil: "networkidle", timeout: 30000 });
    await expect(page.getByRole("button", { name: "Pagar", exact: true })).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Pagar", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/reserva/${booking.reference}/estado`), { timeout: 15000 });
    await expect.poll(async () => (await fetchBooking()).status, { timeout: 15000 }).toBe("CONFIRMED");

    await browser.close();
    if (errors.length > 0) {
      throw new Error(`Browser errors:\n${errors.join("\n")}`);
    }
    console.log(`OK: Playwright passed behind Basic Auth (deep link /clubes, ${assetUrls.length} assets, API booking, simulated payment -> CONFIRMED).`);
  })().catch((err) => {
    console.error(err);
    process.exit(1);
  });
' "https://localhost:${DEMO_HTTPS}" "$DEMO_AUTH_USER" "$DEMO_AUTH_PASS"

echo "=== [AC-11-13 & Guards] 6. Proving every broken rule stops deploy.sh before touching running containers ==="
ORIG_BACKEND_CID="$("$INFRA_DIR/scripts/compose.sh" --env-file "$DEMO_ENV" --compose-file "$COMPOSE_FILE" --state-dir "$DEMO_STATE" -- ps -q backend)"
ORIG_CADDY_CID="$("$INFRA_DIR/scripts/compose.sh" --env-file "$DEMO_ENV" --compose-file "$COMPOSE_FILE" --state-dir "$DEMO_STATE" -- ps -q caddy)"
ORIG_BACKEND_STARTED="$(docker inspect -f '{{.State.StartedAt}}' "$ORIG_BACKEND_CID")"
ORIG_CADDY_STARTED="$(docker inspect -f '{{.State.StartedAt}}' "$ORIG_CADDY_CID")"

assert_deploy_refused() {
  local case_name="$1"
  local bad_env="$2"
  local expected_var="$3"
  local forbidden_leak="${4:-}"
  local err_file="$WORK_DIR/err-${case_name}.log"

  set +e
  "$INFRA_DIR/scripts/deploy.sh" \
    --env-file "$bad_env" \
    --compose-file "$COMPOSE_FILE" \
    --backend-image "$BACKEND_IMAGE" \
    --caddy-image "$CADDY_IMAGE" \
    --state-dir "$DEMO_STATE" \
    --health-timeout 30 >"$WORK_DIR/out-${case_name}.log" 2>"$err_file"
  local rc=$?
  set -e

  if [ "$rc" -eq 0 ]; then
    echo "FAIL [$case_name]: deploy.sh succeeded when it should have refused!" >&2
    exit 1
  fi
  if ! grep -q "$expected_var" "$err_file"; then
    echo "FAIL [$case_name]: stderr did not name expected variable '${expected_var}':" >&2
    cat "$err_file" >&2
    exit 1
  fi
  if [ -n "$forbidden_leak" ] && grep -Fq "$forbidden_leak" "$err_file"; then
    echo "FAIL [$case_name]: stderr leaked secret value '${forbidden_leak}'!" >&2
    cat "$err_file" >&2
    exit 1
  fi

  local cur_backend_cid cur_caddy_cid cur_backend_started cur_caddy_started
  cur_backend_cid="$("$INFRA_DIR/scripts/compose.sh" --env-file "$DEMO_ENV" --compose-file "$COMPOSE_FILE" --state-dir "$DEMO_STATE" -- ps -q backend)"
  cur_caddy_cid="$("$INFRA_DIR/scripts/compose.sh" --env-file "$DEMO_ENV" --compose-file "$COMPOSE_FILE" --state-dir "$DEMO_STATE" -- ps -q caddy)"
  cur_backend_started="$(docker inspect -f '{{.State.StartedAt}}' "$cur_backend_cid")"
  cur_caddy_started="$(docker inspect -f '{{.State.StartedAt}}' "$cur_caddy_cid")"
  if [ "$cur_backend_cid" != "$ORIG_BACKEND_CID" ] || [ "$cur_caddy_cid" != "$ORIG_CADDY_CID" ] || \
     [ "$cur_backend_started" != "$ORIG_BACKEND_STARTED" ] || [ "$cur_caddy_started" != "$ORIG_CADDY_STARTED" ]; then
    echo "FAIL [$case_name]: running containers were modified or recreated!" >&2
    exit 1
  fi
  echo "OK [$case_name]: refused (named ${expected_var}, no value leak, running stack untouched)."
}

# 6a. Demo without password hash
BAD_NO_HASH="$WORK_DIR/bad-no-hash.env"
grep -v '^DEMO_AUTH_PASSWORD_HASH=' "$DEMO_ENV" > "$BAD_NO_HASH"
assert_deploy_refused "demo-without-hash" "$BAD_NO_HASH" "DEMO_AUTH_PASSWORD_HASH"

# 6b. Demo with hash that lost its '$' signs
BAD_LOST_DOLLARS="$WORK_DIR/bad-lost-dollars.env"
LOST_VAL="${DEMO_AUTH_HASH//\$/}"
sed "s|^DEMO_AUTH_PASSWORD_HASH=.*|DEMO_AUTH_PASSWORD_HASH='${LOST_VAL}'|" "$DEMO_ENV" > "$BAD_LOST_DOLLARS"
assert_deploy_refused "demo-hash-lost-dollars" "$BAD_LOST_DOLLARS" "DEMO_AUTH_PASSWORD_HASH" "$LOST_VAL"

# 6c. Demo with unquoted hash where Docker Compose expands '$'
BAD_UNQUOTED_HASH="$WORK_DIR/bad-unquoted-hash.env"
sed "s|^DEMO_AUTH_PASSWORD_HASH=.*|DEMO_AUTH_PASSWORD_HASH=${DEMO_AUTH_HASH}|" "$DEMO_ENV" > "$BAD_UNQUOTED_HASH"
assert_deploy_refused "demo-unquoted-hash" "$BAD_UNQUOTED_HASH" "DEMO_AUTH_PASSWORD_HASH" "$DEMO_AUTH_HASH"

# 6d. AC-11-13: example APP_MANAGE_TOKEN_SECRET still in place
BAD_MANAGE_SECRET="$WORK_DIR/bad-manage-secret.env"
EXAMPLE_MANAGE="change-me-at-least-32-random-bytes-secret"
sed "s|^APP_MANAGE_TOKEN_SECRET=.*|APP_MANAGE_TOKEN_SECRET=${EXAMPLE_MANAGE}|" "$DEMO_ENV" > "$BAD_MANAGE_SECRET"
assert_deploy_refused "ac1113-manage-token-secret" "$BAD_MANAGE_SECRET" "APP_MANAGE_TOKEN_SECRET" "$EXAMPLE_MANAGE"

# 6e. AC-11-13: example POSTGRES_PASSWORD still in place
BAD_PG_PASS="$WORK_DIR/bad-pg-pass.env"
EXAMPLE_PG="change-me-strong-db-password"
sed "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=${EXAMPLE_PG}|" "$DEMO_ENV" > "$BAD_PG_PASS"
assert_deploy_refused "ac1113-postgres-password" "$BAD_PG_PASS" "POSTGRES_PASSWORD" "$EXAMPLE_PG"

# 6f. AC-11-13: example BACKUP_ENCRYPTION_PASSPHRASE still in place
BAD_BACKUP_PASS="$WORK_DIR/bad-backup-pass.env"
EXAMPLE_BACKUP="change-me-strong-backup-passphrase"
sed "s|^BACKUP_ENCRYPTION_PASSPHRASE=.*|BACKUP_ENCRYPTION_PASSPHRASE=${EXAMPLE_BACKUP}|" "$DEMO_ENV" > "$BAD_BACKUP_PASS"
assert_deploy_refused "ac1113-backup-passphrase" "$BAD_BACKUP_PASS" "BACKUP_ENCRYPTION_PASSPHRASE" "$EXAMPLE_BACKUP"

# 6g. AC-11-13: example DEMO_AUTH_PASSWORD_HASH still in place
BAD_EXAMPLE_HASH="$WORK_DIR/bad-example-hash.env"
EXAMPLE_HASH="change-me-bcrypt-hash-from-caddy-hash-password"
sed "s|^DEMO_AUTH_PASSWORD_HASH=.*|DEMO_AUTH_PASSWORD_HASH='${EXAMPLE_HASH}'|" "$DEMO_ENV" > "$BAD_EXAMPLE_HASH"
assert_deploy_refused "ac1113-demo-hash-example" "$BAD_EXAMPLE_HASH" "DEMO_AUTH_PASSWORD_HASH" "$EXAMPLE_HASH"

# 6h. prod with sample data (APP_DEMO_ENABLED=true)
BAD_PROD_DEMO="$WORK_DIR/bad-prod-demo.env"
sed -e 's/^DEPLOY_ENV=.*/DEPLOY_ENV=prod/' -e 's/^APP_PAYMENTS_PROVIDER=.*/APP_PAYMENTS_PROVIDER=mercadopago/' "$DEMO_ENV" > "$BAD_PROD_DEMO"
assert_deploy_refused "prod-with-sample-data" "$BAD_PROD_DEMO" "APP_DEMO_ENABLED"

# Verify running demo stack is still healthy and serving after all refused deploys.
if ! curl -ksS "https://localhost:${DEMO_HTTPS}/actuator/health/readiness" | grep -q '"status":"UP"' || \
   [ "$(curl -ksS -u "${DEMO_AUTH_USER}:${DEMO_AUTH_PASS}" -o /dev/null -w '%{http_code}' "https://localhost:${DEMO_HTTPS}/api/v1/clubs")" != "200" ]; then
  echo "FAIL: running demo stack degraded after refused deployments" >&2
  exit 1
fi

# Verify password is not leaked in container logs or image history.
if "$INFRA_DIR/scripts/compose.sh" --env-file "$DEMO_ENV" --compose-file "$COMPOSE_FILE" --state-dir "$DEMO_STATE" -- logs backend caddy 2>&1 | grep -Fq "$DEMO_AUTH_PASS"; then
  echo "FAIL: demo password found in container logs!" >&2
  exit 1
fi
echo "OK: running demo stack remained healthy and password did not appear in logs."

echo "=== [AC-10-08 & Prod] 7. Deploying prod with demo disabled: no password prompt and zero sample data ==="
"$INFRA_DIR/scripts/deploy.sh" \
  --env-file "$PROD_ENV" \
  --compose-file "$COMPOSE_FILE" \
  --backend-image "$BACKEND_IMAGE" \
  --caddy-image "$CADDY_IMAGE" \
  --state-dir "$PROD_STATE" \
  --health-timeout 120

PROD_ROOT_CODE="$(curl -ksS -o "$WORK_DIR/prod-root.body" -w '%{http_code}' "https://localhost:${PROD_HTTPS}/")"
PROD_CLUBS_CODE="$(curl -ksS -o "$WORK_DIR/prod-clubs.body" -w '%{http_code}' "https://localhost:${PROD_HTTPS}/api/v1/clubs")"
PROD_COUNTS="$(seed_table_counts "$PROD_ENV" "$PROD_STATE")"
if [ "$PROD_ROOT_CODE" != "200" ] || ! grep -q '<app-root>' "$WORK_DIR/prod-root.body"; then
  echo "FAIL: prod / expected 200 <app-root> without password, got code=${PROD_ROOT_CODE}" >&2
  exit 1
fi
if [ "$PROD_CLUBS_CODE" != "200" ] || [ "$(cat "$WORK_DIR/prod-clubs.body")" != "[]" ]; then
  echo "FAIL: prod /api/v1/clubs expected 200 [], got code=${PROD_CLUBS_CODE} body=$(cat "$WORK_DIR/prod-clubs.body")" >&2
  exit 1
fi
if ! printf '%s\n' "$PROD_COUNTS" | grep -qx 'club:0' || ! printf '%s\n' "$PROD_COUNTS" | grep -qx 'app_user:0'; then
  echo "FAIL: prod database is not empty of sample data:" >&2
  printf '%s\n' "$PROD_COUNTS" >&2
  exit 1
fi
echo "OK: prod with APP_DEMO_ENABLED=false answered 200 without password and loaded zero sample data."

# Also prove AC-11-13 against running prod stack with example MP_ACCESS_TOKEN.
ORIG_PROD_BACKEND_CID="$("$INFRA_DIR/scripts/compose.sh" --env-file "$PROD_ENV" --compose-file "$COMPOSE_FILE" --state-dir "$PROD_STATE" -- ps -q backend)"
BAD_MP_ENV="$WORK_DIR/bad-prod-mp.env"
EXAMPLE_MP="change-me-mp-access-token"
sed "s|^MP_ACCESS_TOKEN=.*|MP_ACCESS_TOKEN=${EXAMPLE_MP}|" "$PROD_ENV" > "$BAD_MP_ENV"
set +e
"$INFRA_DIR/scripts/deploy.sh" \
  --env-file "$BAD_MP_ENV" \
  --compose-file "$COMPOSE_FILE" \
  --backend-image "$BACKEND_IMAGE" \
  --caddy-image "$CADDY_IMAGE" \
  --state-dir "$PROD_STATE" \
  --health-timeout 30 >"$WORK_DIR/out-prod-mp.log" 2>"$WORK_DIR/err-prod-mp.log"
RC_MP=$?
set -e
CUR_PROD_BACKEND_CID="$("$INFRA_DIR/scripts/compose.sh" --env-file "$PROD_ENV" --compose-file "$COMPOSE_FILE" --state-dir "$PROD_STATE" -- ps -q backend)"
if [ "$RC_MP" -eq 0 ] || ! grep -q 'MP_ACCESS_TOKEN' "$WORK_DIR/err-prod-mp.log" || grep -Fq "$EXAMPLE_MP" "$WORK_DIR/err-prod-mp.log" || [ "$CUR_PROD_BACKEND_CID" != "$ORIG_PROD_BACKEND_CID" ]; then
  echo "FAIL: prod example MP_ACCESS_TOKEN guard failed (rc=$RC_MP)" >&2
  cat "$WORK_DIR/err-prod-mp.log" >&2
  exit 1
fi
echo "OK [ac1113-prod-mp-token]: refused naming MP_ACCESS_TOKEN without leaking value; prod container untouched."

echo "PASS: AC-10-07, AC-10-08, and AC-11-13 passed completely."
