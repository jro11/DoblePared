# Operations Runbook

This runbook covers deployment, rollback, database migrations, encrypted backups, restore, secret rotation, and log inspection for `demo` and `prod`.

## Architecture and environments

Each environment (`demo` and `prod`) runs as an isolated Docker Compose project (`infra/compose.prod.yml`) with its own `.env`, PostgreSQL volume, Caddy certificate volume, and domain:

- `caddy` (non-root user `caddy`, listens on internal ports `8080`/`8443`, published to `HTTP_PORT`/`HTTPS_PORT`): terminates TLS, serves the built Angular SPA, enforces security headers and the 64 KB request body limit, disables buffering for `text/event-stream`, exposes only `/actuator/health*` from the actuator, proxies `/api/*` to `backend`, and strips `Authorization` before proxying upstream. When `APP_DEMO_ENABLED=true` (closed demo until T-304), Caddy enforces HTTP Basic Auth on every path except `/actuator/health/**` using `DEMO_AUTH_USER` and the bcrypt hash in `DEMO_AUTH_PASSWORD_HASH`; when `APP_DEMO_ENABLED=false` (`prod`), Basic Auth is omitted completely.
- `backend` (non-root user `app`, no published host port): reachable only by `caddy` on the `edge` bridge network. Runs with `SPRING_PROFILES_ACTIVE=prod` in both `demo` and `prod` so `application-prod.yml` enables Tomcat `RemoteIpValve` (`server.forward-headers-strategy=native`) for forwarded headers and `FakeProviderGuard` enforces payment provider rules. When `APP_DEMO_ENABLED=true`, `seed` loads the repeatable sample dataset on startup; with `prod` and `APP_DEMO_ENABLED=false`, `seed` never loads.
- `postgres` (PostgreSQL 18, no published host port): attached only to the `db` network (`internal: true`), reachable only by `backend`.

Environment templates live in `infra/env/demo.env.example` and `infra/env/prod.env.example`.

## Deploying

### Automated (GitHub Actions)

`.github/workflows/deploy.yml` stays a green no-op until the repository variable `DEPLOY_ENABLED` is set to `true`.

Once a VM and domain exist:

1. Create GitHub Environments `demo` and `prod` (require manual reviewer approval on `prod`).
2. Configure environment secrets `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS`, and optional variable `DEPLOY_PATH` (default `/opt/doblepared/<env>`).
3. Copy `infra/env/<env>.env.example` to `/opt/doblepared/<env>/.env` (`chmod 600`) on the VM and fill real values.
4. Set repository variable `DEPLOY_ENABLED=true`.

After that:
- Merging to `main` builds `linux/amd64` and `linux/arm64` images, pushes them to GHCR, and deploys `demo`.
- `prod` is deployed manually via **Actions -> Deploy -> Run workflow** with `environment=prod` (and an optional `image_tag` to promote a tested SHA).

### Manual CLI deploy (VM or local Docker)

```bash
infra/scripts/deploy.sh \
  --env-file /opt/doblepared/demo/.env \
  --backend-image ghcr.io/<owner>/doblepared-backend:<tag> \
  --caddy-image ghcr.io/<owner>/doblepared-caddy:<tag> \
  --pull
```

`deploy.sh` refuses to run before touching any running container if:
- Any variable in `.env` still keeps an example placeholder value (`change-me...`, or the local dev `APP_MANAGE_TOKEN_SECRET`). The error names the variable and never prints its value.
- `SPRING_PROFILES_ACTIVE` does not contain `prod`.
- `DEPLOY_ENV=prod` with `APP_PAYMENTS_PROVIDER=fake` or `APP_DEMO_ENABLED=true`.
- `APP_DEMO_ENABLED=true` without `DEMO_AUTH_USER` or a valid bcrypt `DEMO_AUTH_PASSWORD_HASH` (missing, lost `$` characters, or unescaped `$` that Docker Compose would expand).

After starting the containers, `deploy.sh` checks container health plus external smoke endpoints through Caddy, bounded by `--health-timeout` (default `90s`). If any check fails, it automatically rolls back to the previous recorded images and exits with status `1`:
- In `prod` (`APP_DEMO_ENABLED=false`): `/actuator/health/readiness` returns HTTP 200 with `"status":"UP"`, `/api/v1/clubs` returns HTTP 200, and `/` returns `<app-root>`.
- In closed `demo` (`APP_DEMO_ENABLED=true`): the server holds only the bcrypt hash (never the plaintext password), so the smoke check runs without credentials. It verifies that `/actuator/health/readiness` returns HTTP 200 with `"status":"UP"` (proving TLS, Caddy, backend, and PostgreSQL are up) and that both `/` and `/api/v1/clubs` return HTTP 401 with `WWW-Authenticate: Basic` (proving Caddy is serving and actively enforcing the password gate on both SPA and API).

Running image tags (`BACKEND_IMAGE`, `CADDY_IMAGE`) are stored in one place only: `.deploy-state-<COMPOSE_PROJECT_NAME>/current.env` (written by `deploy.sh` and `rollback.sh`). Do not put image tags in `.env`. All operational commands below use `infra/scripts/compose.sh`, which loads `current.env` automatically so backups, restores, secret rotations, restarts, and logs always use the currently deployed release.

## Rolling back

Automatic rollback runs inside `deploy.sh` whenever a deployment fails health or smoke checks.

Measured local rollback downtime (`infra/tests/test-ac-11-07-deploy-rollback.sh`, `--health-timeout 25`):
- **Unhealthy / bad-response image (HTTP 503)**: **39 s** total downtime (25 s health timeout + ~14 s to recreate and warm up the previous backend).
- **Crash-on-start image (immediate exit 1)**: **12 s** total downtime (detected immediately on restart + ~10 s to recreate and warm up the previous backend).

To roll back manually to the previous release:

```bash
infra/scripts/rollback.sh --env-file /opt/doblepared/prod/.env
```

To roll back to a specific known-good tag:

```bash
infra/scripts/rollback.sh \
  --env-file /opt/doblepared/prod/.env \
  --backend-image ghcr.io/<owner>/doblepared-backend:<good-tag> \
  --caddy-image ghcr.io/<owner>/doblepared-caddy:<good-tag>
```

### Expand, then contract (database migrations)

**Rolling back application containers does NOT undo Flyway database migrations.**

Every schema change must follow expand-then-contract:
1. **Expand** (release N): add new nullable columns, tables, or indexes while keeping old columns/constraints compatible with release N-1. If release N rolls back, release N-1 continues working against the expanded schema.
2. **Migrate data**: backfill new columns and switch reads/writes once release N is stable.
3. **Contract** (release N+1): drop obsolete columns, tables, or constraints only after release N has been running cleanly and rollback to N-1 is no longer needed.

Never combine a destructive drop/rename with code that might need a rollback.

## Backups and restore

### Nightly encrypted backup

`infra/scripts/backup.sh` runs `pg_dump --format=custom`, encrypts the stream with AES-256-CBC (PBKDF2, 100,000 iterations) using `BACKUP_ENCRYPTION_PASSPHRASE`, writes atomically to a `.tmp` file (never leaving an empty or partial `.dump.enc` file on failure), runs the optional offsite upload command, and prunes local backups older than `BACKUP_RETENTION_DAYS` (default `14`).

Example root/operator crontab entry (runs nightly at 03:15 UTC):

```cron
15 3 * * * /opt/doblepared/prod/infra/scripts/backup.sh --env-file /opt/doblepared/prod/.env >> /var/log/doblepared-backup.log 2>&1
```

### Offsite copy (configurable)

Where offsite backups are stored is not decided yet. `backup.sh` exposes a single hook variable in `.env`:

```bash
BACKUP_OFFSITE_CMD='rclone copy "$BACKUP_FILE" offsite:doblepared-prod-backups/'
```

When `BACKUP_OFFSITE_CMD` is set, `backup.sh` exports `BACKUP_FILE` and executes the command; a non-zero exit fails the backup job so monitoring/cron alerts immediately. Leave it empty only for local testing.

### Restoring a backup

1. Stop the `backend` container so no writes race the restore:
   ```bash
   /opt/doblepared/prod/infra/scripts/compose.sh --env-file /opt/doblepared/prod/.env -- stop backend
   ```
2. Run `restore.sh` (add `--clean` when restoring over a non-empty database; omit `--clean` for an empty database):
   ```bash
   /opt/doblepared/prod/infra/scripts/restore.sh \
     --env-file /opt/doblepared/prod/.env \
     --backup-file /var/backups/doblepared/prod/<file>.dump.enc
   ```
3. Start `backend` again and verify readiness:
   ```bash
   /opt/doblepared/prod/infra/scripts/compose.sh --env-file /opt/doblepared/prod/.env -- start backend
   curl -fsS https://<domain>/actuator/health/readiness
   ```

### Verified restore log

| Date (UTC) | Environment | Verification |
|---|---|---|
| 2026-12-23 | local Docker (`t109-ac1104-src` -> `t109-ac1104-dst`) | Verified by `infra/tests/test-ac-11-04-backup-restore.sh`: encrypted backup (`52,944` bytes, AES-256-CBC PBKDF2) restored into an empty PostgreSQL 18 container; all 19 table row counts matched (`app_user:1`, `flyway_schema_history:4`, `outbox_message:1`, `spring_session:1`, `spring_session_attributes:1`, `user_token:1`); backend started and answered `/actuator/health/readiness` UP and `/api/v1/clubs` HTTP 200. |

## Rotating secrets

Secrets live only in `/opt/doblepared/<env>/.env` (mode `0600`). They are never baked into Docker images or committed to Git.

1. **`APP_MANAGE_TOKEN_SECRET` / `MP_ACCESS_TOKEN` / `MP_WEBHOOK_SECRET` / SMTP password**:
   - Update the value in `.env`.
   - Recreate the backend container (using `compose.sh` so the currently deployed image in `current.env` is preserved):
     ```bash
     /opt/doblepared/prod/infra/scripts/compose.sh --env-file /opt/doblepared/prod/.env -- up -d backend
     ```
   - Note: rotating `APP_MANAGE_TOKEN_SECRET` invalidates previously issued guest booking management links.
2. **`POSTGRES_PASSWORD`**:
   - First open `psql` inside the PostgreSQL container (single-quoting `sh -c '...'` so `$POSTGRES_USER` and `$POSTGRES_DB` are expanded inside the container, not in the operator's shell) and change the password interactively with `\password` so it never enters shell history:
     ```bash
     /opt/doblepared/prod/infra/scripts/compose.sh --env-file /opt/doblepared/prod/.env -- exec postgres \
       sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
     ```
     At the `psql` prompt, run `\password`, enter the new password twice, and exit with `\q`.
   - Update `POSTGRES_PASSWORD` in `.env` and recreate `backend`:
     ```bash
     /opt/doblepared/prod/infra/scripts/compose.sh --env-file /opt/doblepared/prod/.env -- up -d backend
     ```
3. **`BACKUP_ENCRYPTION_PASSPHRASE`**:
   - Update in `.env`. Keep the previous passphrase in your password manager until the 14-day retention window passes so older backups remain decryptable.
4. **Closed demo password (`DEMO_AUTH_USER` / `DEMO_AUTH_PASSWORD_HASH`, until T-304)**:
   - Only the bcrypt hash lives in `/opt/doblepared/demo/.env`; never put the plaintext password in `.env`, Git, Docker images, or shell history.
   - Generate a new bcrypt hash interactively with Caddy:
     ```bash
     docker run --rm -it caddy:2-alpine caddy hash-password
     ```
   - Put the resulting `$2a$14$...` hash in `/opt/doblepared/demo/.env` **wrapped in single quotes** so Docker Compose reads `$` characters literally instead of expanding them as environment variables (do not leave it unquoted or wrap it in double quotes):
     ```env
     DEMO_AUTH_USER=demo
     DEMO_AUTH_PASSWORD_HASH='$2a$14$...'
     ```
   - Apply the change by recreating `caddy` via `compose.sh` (which keeps the currently deployed image tag from `current.env`):
     ```bash
     /opt/doblepared/demo/infra/scripts/compose.sh --env-file /opt/doblepared/demo/.env -- up -d caddy
     ```

## Reading logs

Logs are written to container stdout/stderr (backend emits structured logs including `requestId`; no passwords, tokens, cookies, full emails, or phones).

```bash
# Follow all services
/opt/doblepared/prod/infra/scripts/compose.sh --env-file /opt/doblepared/prod/.env -- logs -f --tail=100

# Backend only, filtered by requestId
/opt/doblepared/prod/infra/scripts/compose.sh --env-file /opt/doblepared/prod/.env -- logs --tail=500 backend | grep "<requestId>"

# Check external readiness
curl -fsS https://<domain>/actuator/health/readiness
```

## What could not be verified without a VM and a domain

The following items require a real Linux VM, DNS domain, and external accounts (see `docs/human-checklist.md`) and were therefore verified only locally or deferred:

- Public ACME / Let's Encrypt certificate issuance and renewal (local tests use Caddy's `tls internal`).
- Publishing multi-arch images to GHCR and SSH execution from `.github/workflows/deploy.yml` (workflow is intentionally gated behind `vars.DEPLOY_ENABLED == 'true'`).
- Uploading encrypted backups to a real offsite storage provider (local tests verify `BACKUP_OFFSITE_CMD` with a local copy command).
- Running `prod` end-to-end with the Mercado Pago provider (arrives in T-201; `prod` profile and `fake`-provider refusal were verified locally).
- External uptime monitor against `/actuator/health/readiness` and the club page.
- Native runtime execution on an `arm64` host (images are built for both `linux/amd64` and `linux/arm64` via Buildx; runtime tests ran on `linux/amd64`).
