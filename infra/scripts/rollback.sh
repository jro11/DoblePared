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

usage() {
  cat <<'EOF'
Usage: rollback.sh --env-file <path> [options]

Options:
  --compose-file <path>    Path to compose file (default: infra/compose.prod.yml)
  --state-dir <path>       Directory storing current/previous release refs
  --backend-image <ref>    Explicit backend image to roll back to (defaults to previous.env)
  --caddy-image <ref>      Explicit caddy image to roll back to (defaults to previous.env)
  --health-timeout <sec>   Seconds to wait for health + smoke check (default: 90)
  --smoke-url <url>        Base URL for smoke check (default: https://<APP_DOMAIN>:<HTTPS_PORT>)
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --env-file) ENV_FILE="$2"; shift 2 ;;
    --compose-file) COMPOSE_FILE="$2"; shift 2 ;;
    --state-dir) STATE_DIR="$2"; shift 2 ;;
    --backend-image) BACKEND_IMAGE_ARG="$2"; shift 2 ;;
    --caddy-image) CADDY_IMAGE_ARG="$2"; shift 2 ;;
    --health-timeout) HEALTH_TIMEOUT="$2"; shift 2 ;;
    --smoke-url) SMOKE_URL="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [ -z "$ENV_FILE" ] || [ ! -f "$ENV_FILE" ]; then
  echo "Error: --env-file is required and must exist." >&2
  exit 2
fi

unset DEPLOY_ENV COMPOSE_PROJECT_NAME APP_DOMAIN HTTPS_PORT APP_DEMO_ENABLED \
  DEMO_AUTH_USER DEMO_AUTH_PASSWORD_HASH

parse_env_file() {
  local file="$1"
  local line key value
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    case "$line" in
      ""|\#*) continue ;;
    esac
    if [[ "$line" != *=* ]]; then
      continue
    fi
    key="${line%%=*}"
    value="${line#*=}"
    if [[ "$value" == \"*\" && "$value" == *\" && ${#value} -ge 2 ]]; then
      value="${value:1:${#value}-2}"
    elif [[ "$value" == \'*\' && "$value" == *\' && ${#value} -ge 2 ]]; then
      value="${value:1:${#value}-2}"
    fi
    if [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]]; then
      unset "$key"
      printf -v "$key" '%s' "$value"
    fi
  done < "$file"
}

parse_env_file "$ENV_FILE"

DEPLOY_ENV="${DEPLOY_ENV:-prod}"
COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-doblepared-$DEPLOY_ENV}"
HTTPS_PORT="${HTTPS_PORT:-443}"
APP_DOMAIN="${APP_DOMAIN:-localhost}"
APP_DEMO_ENABLED="${APP_DEMO_ENABLED:-false}"

if [ -z "$STATE_DIR" ]; then
  STATE_DIR="$(cd "$(dirname "$ENV_FILE")" && pwd)/.deploy-state-$COMPOSE_PROJECT_NAME"
fi
mkdir -p "$STATE_DIR"

CURRENT_STATE_FILE="$STATE_DIR/current.env"
PREVIOUS_STATE_FILE="$STATE_DIR/previous.env"

if [ -z "$BACKEND_IMAGE_ARG" ] || [ -z "$CADDY_IMAGE_ARG" ]; then
  if [ ! -f "$PREVIOUS_STATE_FILE" ]; then
    echo "Error: no previous release found in $PREVIOUS_STATE_FILE and no explicit images provided." >&2
    exit 1
  fi
  # shellcheck disable=SC1090
  source "$PREVIOUS_STATE_FILE"
  BACKEND_IMAGE_ARG="${BACKEND_IMAGE_ARG:-${BACKEND_IMAGE:-}}"
  CADDY_IMAGE_ARG="${CADDY_IMAGE_ARG:-${CADDY_IMAGE:-}}"
fi

if [ -z "$BACKEND_IMAGE_ARG" ] || [ -z "$CADDY_IMAGE_ARG" ]; then
  echo "Error: could not resolve rollback images." >&2
  exit 1
fi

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

compose_cmd() {
  BACKEND_IMAGE="$BACKEND_IMAGE_ARG" \
  CADDY_IMAGE="$CADDY_IMAGE_ARG" \
  docker compose \
    --project-name "$COMPOSE_PROJECT_NAME" \
    --env-file "$ENV_FILE" \
    -f "$COMPOSE_FILE" \
    "$@"
}

echo "Rolling back project=${COMPOSE_PROJECT_NAME} to backend=${BACKEND_IMAGE_ARG} caddy=${CADDY_IMAGE_ARG}"
compose_cmd up -d --remove-orphans

deadline=$((SECONDS + HEALTH_TIMEOUT))
while [ "$SECONDS" -lt "$deadline" ]; do
  backend_cid="$(compose_cmd ps -q backend 2>/dev/null || true)"
  if [ -n "$backend_cid" ]; then
    backend_health="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$backend_cid" 2>/dev/null || echo "unknown")"
    if [ "$backend_health" = "healthy" ]; then
      readiness_body="$(smoke_curl "${SMOKE_URL}/actuator/health/readiness" 2>/dev/null || true)"
      if printf '%s' "$readiness_body" | grep -q '"status":"UP"'; then
        smoke_ok="false"
        if [ "$APP_DEMO_ENABLED" = "true" ]; then
          clubs_headers="$(smoke_curl -D - -o /dev/null "${SMOKE_URL}/api/v1/clubs" 2>/dev/null | tr -d '\r' || true)"
          root_headers="$(smoke_curl -D - -o /dev/null "${SMOKE_URL}/" 2>/dev/null | tr -d '\r' || true)"
          if is_basic_auth_challenge "$clubs_headers" && is_basic_auth_challenge "$root_headers"; then
            smoke_ok="true"
          fi
        else
          clubs_code="$(smoke_curl -o /dev/null -w '%{http_code}' "${SMOKE_URL}/api/v1/clubs" 2>/dev/null || echo "000")"
          root_body="$(smoke_curl "${SMOKE_URL}/" 2>/dev/null || true)"
          if [ "$clubs_code" = "200" ] && printf '%s' "$root_body" | grep -q '<app-root>'; then
            smoke_ok="true"
          fi
        fi

        if [ "$smoke_ok" = "true" ]; then
          cat > "$CURRENT_STATE_FILE" <<EOF
BACKEND_IMAGE=${BACKEND_IMAGE_ARG}
CADDY_IMAGE=${CADDY_IMAGE_ARG}
EOF
          echo "Rollback completed and verified."
          exit 0
        fi
      fi
    fi
  fi
  sleep 2
done

echo "Error: rollback did not become healthy within ${HEALTH_TIMEOUT}s." >&2
exit 1
