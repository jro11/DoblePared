#!/usr/bin/env bash
set -euo pipefail

# Wrapper around `docker compose` that always loads the currently deployed image
# versions from `<state-dir>/current.env` (single source of truth written by deploy.sh
# and rollback.sh), so operational commands (backup, restore, secret rotation, stop,
# start, logs) never require images in `.env` and never revert to a stale image tag.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

ENV_FILE=""
COMPOSE_FILE="$INFRA_DIR/compose.prod.yml"
STATE_DIR=""
ALLOW_UNDEPLOYED="false"

usage() {
  cat <<'EOF'
Usage: compose.sh --env-file <path> [--compose-file <path>] [--state-dir <path>] [--allow-undeployed] -- <docker compose args...>
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --env-file) ENV_FILE="$2"; shift 2 ;;
    --compose-file) COMPOSE_FILE="$2"; shift 2 ;;
    --state-dir) STATE_DIR="$2"; shift 2 ;;
    --allow-undeployed) ALLOW_UNDEPLOYED="true"; shift ;;
    --) shift; break ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [ -z "$ENV_FILE" ] || [ ! -f "$ENV_FILE" ]; then
  echo "Error: --env-file is required and must exist." >&2
  exit 2
fi
if [ $# -eq 0 ]; then
  echo "Error: docker compose arguments are required after --." >&2
  exit 2
fi

unset DEPLOY_ENV COMPOSE_PROJECT_NAME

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
    # Unset every key from --env-file so docker compose parses --env-file directly.
    if [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]]; then
      unset "$key"
      if [ "$key" = "DEPLOY_ENV" ] || [ "$key" = "COMPOSE_PROJECT_NAME" ]; then
        printf -v "$key" '%s' "$value"
      fi
    fi
  done < "$file"
}

parse_env_file "$ENV_FILE"

DEPLOY_ENV="${DEPLOY_ENV:-prod}"
COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-doblepared-$DEPLOY_ENV}"

if [ -z "$STATE_DIR" ]; then
  STATE_DIR="$(cd "$(dirname "$ENV_FILE")" && pwd)/.deploy-state-$COMPOSE_PROJECT_NAME"
fi

CURRENT_STATE_FILE="$STATE_DIR/current.env"
ENV_FILE_ARGS=(--env-file "$ENV_FILE")

if [ -f "$CURRENT_STATE_FILE" ]; then
  ENV_FILE_ARGS+=(--env-file "$CURRENT_STATE_FILE")
  # Clear any inherited BACKEND_IMAGE/CADDY_IMAGE so current.env is authoritative.
  unset BACKEND_IMAGE CADDY_IMAGE
elif [ "$ALLOW_UNDEPLOYED" = "true" ]; then
  export BACKEND_IMAGE="${BACKEND_IMAGE:-undeployed-db-only}"
  export CADDY_IMAGE="${CADDY_IMAGE:-undeployed-db-only}"
else
  echo "Error: no deployed release state found at $CURRENT_STATE_FILE. Run deploy.sh first." >&2
  exit 1
fi

exec docker compose \
  --project-name "$COMPOSE_PROJECT_NAME" \
  "${ENV_FILE_ARGS[@]}" \
  -f "$COMPOSE_FILE" \
  "$@"
