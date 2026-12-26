#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

ENV_FILE=""
COMPOSE_FILE="$INFRA_DIR/compose.prod.yml"
BACKEND_IMAGE_ARG=""
CADDY_IMAGE_ARG=""
STATE_DIR=""
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-90}"
SMOKE_URL=""
PULL_IMAGES="${DEPLOY_PULL:-false}"

usage() {
  cat <<'EOF'
Usage: deploy.sh --env-file <path> --backend-image <ref> --caddy-image <ref> [options]

Options:
  --compose-file <path>    Path to compose file (default: infra/compose.prod.yml)
  --state-dir <path>       Directory to store current/previous release refs
  --health-timeout <sec>   Seconds to wait for health + smoke check (default: 90)
  --smoke-url <url>        Base URL for smoke check (default: https://<APP_DOMAIN>:<HTTPS_PORT>)
  --pull                   Pull images before starting containers
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --env-file) ENV_FILE="$2"; shift 2 ;;
    --compose-file) COMPOSE_FILE="$2"; shift 2 ;;
    --backend-image) BACKEND_IMAGE_ARG="$2"; shift 2 ;;
    --caddy-image) CADDY_IMAGE_ARG="$2"; shift 2 ;;
    --state-dir) STATE_DIR="$2"; shift 2 ;;
    --health-timeout) HEALTH_TIMEOUT="$2"; shift 2 ;;
    --smoke-url) SMOKE_URL="$2"; shift 2 ;;
    --pull) PULL_IMAGES="true"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [ -z "$ENV_FILE" ] || [ ! -f "$ENV_FILE" ]; then
  echo "Error: --env-file is required and must exist." >&2
  exit 2
fi
if [ -z "$BACKEND_IMAGE_ARG" ] || [ -z "$CADDY_IMAGE_ARG" ]; then
  echo "Error: --backend-image and --caddy-image are required." >&2
  exit 2
fi

# Prevent caller shell environment from overriding or masking values from --env-file.
unset DEPLOY_ENV COMPOSE_PROJECT_NAME APP_DOMAIN HTTPS_PORT \
  SPRING_PROFILES_ACTIVE APP_DEMO_ENABLED APP_PAYMENTS_PROVIDER \
  APP_MANAGE_TOKEN_SECRET POSTGRES_PASSWORD BACKUP_ENCRYPTION_PASSPHRASE \
  MP_ACCESS_TOKEN MP_WEBHOOK_SECRET SPRING_MAIL_PASSWORD \
  DEMO_AUTH_USER DEMO_AUTH_PASSWORD_HASH

ENV_KEYS=()
ENV_RAW_VALS=()
ENV_VALS=()

parse_env_file() {
  local file="$1"
  local line key raw_val val idx found
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    case "$line" in
      ""|\#*) continue ;;
    esac
    if [[ "$line" != *=* ]]; then
      continue
    fi
    key="${line%%=*}"
    raw_val="${line#*=}"
    val="$raw_val"
    if [[ "$val" == \"*\" && "$val" == *\" && ${#val} -ge 2 ]]; then
      val="${val:1:${#val}-2}"
    elif [[ "$val" == \'*\' && "$val" == *\' && ${#val} -ge 2 ]]; then
      val="${val:1:${#val}-2}"
    fi

    found="-1"
    for ((idx = 0; idx < ${#ENV_KEYS[@]}; idx++)); do
      if [ "${ENV_KEYS[$idx]}" = "$key" ]; then
        found="$idx"
        break
      fi
    done
    if [ "$found" -ge 0 ]; then
      ENV_RAW_VALS[$found]="$raw_val"
      ENV_VALS[$found]="$val"
    else
      ENV_KEYS+=("$key")
      ENV_RAW_VALS+=("$raw_val")
      ENV_VALS+=("$val")
    fi

    # Set non-exported shell variables so docker compose parses --env-file directly.
    if [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]]; then
      unset "$key"
      printf -v "$key" '%s' "$val"
    fi
  done < "$file"
}

get_env_raw_value() {
  local target="$1"
  local idx
  for ((idx = 0; idx < ${#ENV_KEYS[@]}; idx++)); do
    if [ "${ENV_KEYS[$idx]}" = "$target" ]; then
      printf '%s' "${ENV_RAW_VALS[$idx]}"
      return 0
    fi
  done
  return 1
}

parse_env_file "$ENV_FILE"

DEPLOY_ENV="${DEPLOY_ENV:-prod}"
COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-doblepared-$DEPLOY_ENV}"
HTTPS_PORT="${HTTPS_PORT:-443}"
APP_DOMAIN="${APP_DOMAIN:-localhost}"
APP_DEMO_ENABLED="${APP_DEMO_ENABLED:-false}"

compose_cmd() {
  local backend_img="$1"
  local caddy_img="$2"
  shift 2
  BACKEND_IMAGE="$backend_img" \
  CADDY_IMAGE="$caddy_img" \
  docker compose \
    --project-name "$COMPOSE_PROJECT_NAME" \
    --env-file "$ENV_FILE" \
    -f "$COMPOSE_FILE" \
    "$@"
}

# Preflight checks: every guard must fail before creating state or touching running containers.

# 1. AC-11-13: refuse any variable that still holds an example placeholder value (name the variable, never its value).
for ((idx = 0; idx < ${#ENV_KEYS[@]}; idx++)); do
  key="${ENV_KEYS[$idx]}"
  val="${ENV_VALS[$idx]}"
  val_lower="$(printf '%s' "$val" | tr '[:upper:]' '[:lower:]')"
  if [[ "$val_lower" == change-me* ]]; then
    echo "Error: ${key} still has an example value in ${ENV_FILE}. Refusing to deploy." >&2
    exit 1
  fi
  if [ "$key" = "APP_MANAGE_TOKEN_SECRET" ] && [ "$val" = "local-development-only-secret-not-for-production" ]; then
    echo "Error: APP_MANAGE_TOKEN_SECRET still has the local development default value in ${ENV_FILE}. Refusing to deploy." >&2
    exit 1
  fi
done

# 2. Validate Spring profile and environment rules.
PROFILES="${SPRING_PROFILES_ACTIVE:-}"
if ! printf '%s' "$PROFILES" | grep -Eq '(^|,)prod(,|$)'; then
  echo "Error: SPRING_PROFILES_ACTIVE must include 'prod' (got '${PROFILES:-<empty>}'). Refusing to deploy." >&2
  exit 1
fi

if [ "$APP_DEMO_ENABLED" != "true" ] && [ "$APP_DEMO_ENABLED" != "false" ]; then
  echo "Error: APP_DEMO_ENABLED must be 'true' or 'false'. Refusing to deploy." >&2
  exit 1
fi

if [ "$DEPLOY_ENV" = "prod" ]; then
  if [ "${APP_PAYMENTS_PROVIDER:-}" = "fake" ]; then
    echo "Error: APP_PAYMENTS_PROVIDER=fake is refused in prod. Refusing to deploy." >&2
    exit 1
  fi
  if [ "$APP_DEMO_ENABLED" = "true" ]; then
    echo "Error: APP_DEMO_ENABLED=true is refused in prod. Refusing to deploy." >&2
    exit 1
  fi
fi

# 3. Validate closed-demo Basic Auth configuration and Docker Compose '$' handling before touching containers.
if [ "$APP_DEMO_ENABLED" = "true" ]; then
  if [ -z "${DEMO_AUTH_USER:-}" ] || [[ "${DEMO_AUTH_USER}" =~ [[:space:]\"\'] ]]; then
    echo "Error: DEMO_AUTH_USER is required and must not contain whitespace or quotes when APP_DEMO_ENABLED=true. Refusing to deploy." >&2
    exit 1
  fi

  if [ -z "${DEMO_AUTH_PASSWORD_HASH:-}" ]; then
    echo "Error: DEMO_AUTH_PASSWORD_HASH is required when APP_DEMO_ENABLED=true. Refusing to deploy." >&2
    exit 1
  fi

  RAW_DEMO_HASH="$(get_env_raw_value "DEMO_AUTH_PASSWORD_HASH" || true)"
  if ! { [[ "$RAW_DEMO_HASH" == \'*\' ]] && [ ${#RAW_DEMO_HASH} -ge 2 ]; }; then
    STRIPPED_DOLLARS="${RAW_DEMO_HASH//\$\$/}"
    if [[ "$STRIPPED_DOLLARS" == *\$* ]]; then
      echo "Error: DEMO_AUTH_PASSWORD_HASH contains unescaped '\$' characters that Docker Compose will expand. Wrap it in single quotes ('...') or escape '\$' as '\$\$' in ${ENV_FILE}. Refusing to deploy." >&2
      exit 1
    fi
  fi
fi

# 4. Validate rendered Compose configuration (read-only) and verify the resolved bcrypt hash reaches Caddy intact.
COMPOSE_CONFIG_OUT=""
if ! COMPOSE_CONFIG_OUT="$(compose_cmd "$BACKEND_IMAGE_ARG" "$CADDY_IMAGE_ARG" config 2>/dev/null)"; then
  echo "Error: docker compose config validation failed for ${ENV_FILE}. Check required variables before deploying." >&2
  exit 1
fi

if [ "$APP_DEMO_ENABLED" = "true" ]; then
  RESOLVED_DEMO_HASH="$(printf '%s\n' "$COMPOSE_CONFIG_OUT" | awk '
    /^[[:space:]]*caddy:[[:space:]]*$/ { in_caddy=1; next }
    in_caddy && /^  [A-Za-z0-9_-]+:[[:space:]]*$/ { in_caddy=0 }
    in_caddy && /^[[:space:]]*DEMO_AUTH_PASSWORD_HASH:[[:space:]]*/ {
      sub(/^[[:space:]]*DEMO_AUTH_PASSWORD_HASH:[[:space:]]*/, "")
      gsub(/\r$/, "")
      print
      exit
    }
  ')"
  if [[ "$RESOLVED_DEMO_HASH" == \"*\" && "$RESOLVED_DEMO_HASH" == *\" && ${#RESOLVED_DEMO_HASH} -ge 2 ]]; then
    RESOLVED_DEMO_HASH="${RESOLVED_DEMO_HASH:1:${#RESOLVED_DEMO_HASH}-2}"
  elif [[ "$RESOLVED_DEMO_HASH" == \'*\' && "$RESOLVED_DEMO_HASH" == *\' && ${#RESOLVED_DEMO_HASH} -ge 2 ]]; then
    RESOLVED_DEMO_HASH="${RESOLVED_DEMO_HASH:1:${#RESOLVED_DEMO_HASH}-2}"
  fi
  # docker compose config re-escapes literal '$' as '$$' in YAML output.
  RESOLVED_DEMO_HASH="${RESOLVED_DEMO_HASH//\$\$/\$}"
  BCRYPT_REGEX='^\$2[aby]\$[0-9]{2}\$[./A-Za-z0-9]{53}$'
  if ! [[ "$RESOLVED_DEMO_HASH" =~ $BCRYPT_REGEX ]]; then
    echo "Error: DEMO_AUTH_PASSWORD_HASH did not resolve to a valid bcrypt hash through Docker Compose (check for missing '\$' signs or unescaped '\$' expansion). Refusing to deploy." >&2
    exit 1
  fi
fi

if [ -z "$STATE_DIR" ]; then
  STATE_DIR="$(cd "$(dirname "$ENV_FILE")" && pwd)/.deploy-state-$COMPOSE_PROJECT_NAME"
fi
mkdir -p "$STATE_DIR"

if [ -z "$SMOKE_URL" ]; then
  SMOKE_URL="https://${APP_DOMAIN}:${HTTPS_PORT}"
fi

smoke_curl() {
  curl -ksS --max-time 5 --resolve "${APP_DOMAIN}:${HTTPS_PORT}:127.0.0.1" "$@"
}

is_basic_auth_challenge() {
  local headers="$1"
  printf '%s\n' "$headers" | grep -Eq '^HTTP/[0-9.]+ 401([[:space:]]|$)' \
    && printf '%s\n' "$headers" | grep -Eiq '^www-authenticate:[[:space:]]*basic([[:space:]]|$)'
}

CURRENT_STATE_FILE="$STATE_DIR/current.env"
PREVIOUS_STATE_FILE="$STATE_DIR/previous.env"

PREV_BACKEND_IMAGE=""
PREV_CADDY_IMAGE=""
if [ -f "$CURRENT_STATE_FILE" ]; then
  # shellcheck disable=SC1090
  source "$CURRENT_STATE_FILE"
  PREV_BACKEND_IMAGE="${BACKEND_IMAGE:-}"
  PREV_CADDY_IMAGE="${CADDY_IMAGE:-}"
fi

wait_for_stack() {
  local backend_img="$1"
  local caddy_img="$2"
  local timeout="$3"
  local deadline=$((SECONDS + timeout))

  while [ "$SECONDS" -lt "$deadline" ]; do
    local backend_cid caddy_cid backend_status backend_health backend_restarts caddy_status caddy_restarts
    backend_cid="$(compose_cmd "$backend_img" "$caddy_img" ps -q backend 2>/dev/null || true)"
    caddy_cid="$(compose_cmd "$backend_img" "$caddy_img" ps -q caddy 2>/dev/null || true)"

    if [ -n "$backend_cid" ]; then
      backend_status="$(docker inspect -f '{{.State.Status}}' "$backend_cid" 2>/dev/null || echo "unknown")"
      backend_health="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$backend_cid" 2>/dev/null || echo "unknown")"
      backend_restarts="$(docker inspect -f '{{.RestartCount}}' "$backend_cid" 2>/dev/null || echo "0")"

      if [ "$backend_status" = "exited" ] || [ "$backend_status" = "dead" ] || [ "$backend_restarts" -ge 1 ]; then
        echo "Backend container failed to stay running (status=$backend_status, restarts=$backend_restarts)." >&2
        return 1
      fi
      if [ "$backend_health" = "unhealthy" ]; then
        echo "Backend container reported unhealthy." >&2
        return 1
      fi
    else
      backend_health="missing"
    fi

    if [ -n "$caddy_cid" ]; then
      caddy_status="$(docker inspect -f '{{.State.Status}}' "$caddy_cid" 2>/dev/null || echo "unknown")"
      caddy_restarts="$(docker inspect -f '{{.RestartCount}}' "$caddy_cid" 2>/dev/null || echo "0")"
      if [ "$caddy_status" = "exited" ] || [ "$caddy_status" = "dead" ] || [ "$caddy_restarts" -ge 1 ]; then
        echo "Caddy container failed to stay running (status=$caddy_status, restarts=$caddy_restarts)." >&2
        return 1
      fi
    fi

    if [ "$backend_health" = "healthy" ] && [ -n "$caddy_cid" ]; then
      local readiness_body
      readiness_body="$(smoke_curl "${SMOKE_URL}/actuator/health/readiness" 2>/dev/null || true)"
      if printf '%s' "$readiness_body" | grep -q '"status":"UP"'; then
        if [ "$APP_DEMO_ENABLED" = "true" ]; then
          # Closed demo: the server stores only the bcrypt hash, never the password.
          # Health 200 UP proves TLS -> Caddy -> backend -> PostgreSQL readiness;
          # 401 + WWW-Authenticate: Basic on both / and /api/v1/clubs proves the password gate is active.
          local clubs_headers root_headers
          clubs_headers="$(smoke_curl -D - -o /dev/null "${SMOKE_URL}/api/v1/clubs" 2>/dev/null | tr -d '\r' || true)"
          root_headers="$(smoke_curl -D - -o /dev/null "${SMOKE_URL}/" 2>/dev/null | tr -d '\r' || true)"
          if is_basic_auth_challenge "$clubs_headers" && is_basic_auth_challenge "$root_headers"; then
            return 0
          fi
        else
          local clubs_code root_body
          clubs_code="$(smoke_curl -o /dev/null -w '%{http_code}' "${SMOKE_URL}/api/v1/clubs" 2>/dev/null || echo "000")"
          root_body="$(smoke_curl "${SMOKE_URL}/" 2>/dev/null || true)"
          if [ "$clubs_code" = "200" ] && printf '%s' "$root_body" | grep -q '<app-root>'; then
            return 0
          fi
        fi
      fi
    fi

    sleep 2
  done

  echo "Timed out after ${timeout}s waiting for healthy stack and smoke checks." >&2
  return 1
}

echo "Deploying environment=${DEPLOY_ENV} project=${COMPOSE_PROJECT_NAME}"
echo "  backend=${BACKEND_IMAGE_ARG}"
echo "  caddy=${CADDY_IMAGE_ARG}"

if [ "$PULL_IMAGES" = "true" ]; then
  compose_cmd "$BACKEND_IMAGE_ARG" "$CADDY_IMAGE_ARG" pull backend caddy
fi

UP_FAILED="false"
if ! compose_cmd "$BACKEND_IMAGE_ARG" "$CADDY_IMAGE_ARG" up -d --remove-orphans; then
  UP_FAILED="true"
fi

if [ "$UP_FAILED" = "false" ] && wait_for_stack "$BACKEND_IMAGE_ARG" "$CADDY_IMAGE_ARG" "$HEALTH_TIMEOUT"; then
  if [ -n "$PREV_BACKEND_IMAGE" ] && [ -n "$PREV_CADDY_IMAGE" ] && \
     { [ "$PREV_BACKEND_IMAGE" != "$BACKEND_IMAGE_ARG" ] || [ "$PREV_CADDY_IMAGE" != "$CADDY_IMAGE_ARG" ]; }; then
    cat > "$PREVIOUS_STATE_FILE" <<EOF
BACKEND_IMAGE=${PREV_BACKEND_IMAGE}
CADDY_IMAGE=${PREV_CADDY_IMAGE}
EOF
  fi
  cat > "$CURRENT_STATE_FILE" <<EOF
BACKEND_IMAGE=${BACKEND_IMAGE_ARG}
CADDY_IMAGE=${CADDY_IMAGE_ARG}
EOF
  echo "Deployment succeeded and passed health + smoke checks."
  exit 0
fi

echo "Deployment failed. Recent backend logs:" >&2
compose_cmd "$BACKEND_IMAGE_ARG" "$CADDY_IMAGE_ARG" logs --tail=30 backend >&2 || true

if [ -n "$PREV_BACKEND_IMAGE" ] && [ -n "$PREV_CADDY_IMAGE" ]; then
  echo "Rolling back automatically to previous images:" >&2
  echo "  backend=${PREV_BACKEND_IMAGE}" >&2
  echo "  caddy=${PREV_CADDY_IMAGE}" >&2
  if "$SCRIPT_DIR/rollback.sh" \
      --env-file "$ENV_FILE" \
      --compose-file "$COMPOSE_FILE" \
      --state-dir "$STATE_DIR" \
      --backend-image "$PREV_BACKEND_IMAGE" \
      --caddy-image "$PREV_CADDY_IMAGE" \
      --health-timeout "$HEALTH_TIMEOUT" \
      --smoke-url "$SMOKE_URL"; then
    echo "Automatic rollback succeeded; previous version is serving again." >&2
  else
    echo "CRITICAL: automatic rollback also failed." >&2
  fi
else
  echo "No previous release recorded; cannot roll back automatically." >&2
fi

exit 1
