# GitLab CI/CD Dashboard

Self-hosted dashboard for GitLab CI/CD: pipelines, jobs, logs, runners, artifacts, DORA metrics and
alerts, in GitLab's own look (Pajamas design, GitLab Sans and GitLab Mono, light and dark).
Works with GitLab.com and self-managed GitLab. Runs as three containers: the app, PostgreSQL and
Redis.

MIT licensed. No feature limits, nothing leaves your server.

![Overview, dark theme](docs/screenshots/overview-dark.png)

| | |
|---|---|
| ![Pipeline stage graph, light theme](docs/screenshots/pipeline-graph-light.png) | ![Job log with collapsible sections](docs/screenshots/job-log-dark.png) |
| ![DORA metrics](docs/screenshots/analytics-dark.png) | ![Overview, light theme](docs/screenshots/overview-light.png) |
| ![Projects](docs/screenshots/projects-dark.png) | ![Runners](docs/screenshots/runners-dark.png) |

## Features

- **Overview**: running, passed and failed pipelines across projects, active jobs, live refresh
  that pauses in background tabs
- **Pipelines**: stage graph, retry, cancel and play manual jobs
- **Job logs**: ANSI colours, collapsible sections with durations, search and level filters,
  follow mode (GitLab Runner 17+ timestamped traces included)
- **Projects, runners, artifacts, container registry**: browse, download, delete, star
- **Analytics**: DORA metrics (deployment frequency, lead time, change failure rate, MTTR) and trends
- **Alerting**: GitLab webhooks to Slack, Telegram or Discord, with history and CSV export
- **Teams**: organizations with owner, admin, member and viewer roles
- **Installable PWA**, responsive layout

## Quick start

Needs Docker Engine with Compose and `curl`.

```bash
curl -fsSL https://raw.githubusercontent.com/ismoilovdevml/gitlab-ci-dashboard/main/scripts/install.sh | bash
```

The installer downloads `docker-compose.yml`, writes `.env` with random secrets (an existing `.env`
is never overwritten), starts the stack, waits for `/api/health` and prints the URL and admin
password. Options go on the `bash` side of the pipe:

```bash
curl -fsSL https://raw.githubusercontent.com/ismoilovdevml/gitlab-ci-dashboard/main/scripts/install.sh | DASHBOARD_PORT=8080 INSTALL_DIR=/opt/gitlab-ci-dashboard bash
```

Then open the dashboard, sign in, and connect GitLab under **Settings**.

Manual install:

```bash
git clone https://github.com/ismoilovdevml/gitlab-ci-dashboard.git && cd gitlab-ci-dashboard
./scripts/generate-env.sh   # writes .env and prints the admin password
docker compose up -d
```

Database migrations run on every start. HTTPS, reverse proxies, backups and upgrades are covered in
[DEPLOY.md](DEPLOY.md).

## Configuration

Everything lives in `.env`; apply changes with `docker compose up -d`.

| Variable | Required | Description |
|----------|----------|-------------|
| `POSTGRES_PASSWORD`, `REDIS_PASSWORD` | yes | Database and cache passwords |
| `SESSION_SECRET` | yes | Signs sessions and CSRF tokens (`openssl rand -hex 32`) |
| `ADMIN_PASSWORD` | yes | Initial admin password, 12+ characters; used only on first start |
| `ADMIN_USERNAME`, `ADMIN_EMAIL` | no | Initial admin, default `admin` |
| `TOKEN_ENCRYPTION_KEY` | recommended | Encrypts GitLab tokens and alert channel secrets at rest (AES-256-GCM). Back it up |
| `GITLAB_WEBHOOK_SECRET` | for alerts | Webhook secret. Without it the webhook endpoint answers 503 |
| `DASHBOARD_PORT` | no | Host port, `3000` by default; `127.0.0.1:3000` for localhost only |
| `TRUST_PROXY` | behind a proxy | `true` (or the number of proxy hops) to trust `X-Forwarded-For` for rate limiting |
| `ALLOW_PRIVATE_WEBHOOK_TARGETS` | no | `true` to allow alert webhooks to private/intranet addresses |
| `ALLOW_PRIVATE_ARTIFACT_REDIRECTS` | no | `true` if artifact downloads redirect to private object storage (e.g. MinIO) |

PostgreSQL 15 or newer is recommended. Health check: `GET /api/health` returns 200 when the
database is reachable (Redis is reported but optional).

## GitLab access token

Set the GitLab URL and token in **Settings**. The token stays on the server, encrypted in
PostgreSQL; the browser only talks to the dashboard's allowlisted `/api/gitlab/v4` proxy.

| Scope | Allows |
|-------|--------|
| `read_api` | Everything read-only |
| `api` | Also retry, cancel and play jobs, delete artifacts and registry tags, star projects |

## Alerts

1. **Alerting** → add a Slack, Telegram or Discord channel.
2. Copy the webhook URL and secret token shown there (per organization:
   `https://<dashboard>/api/webhook/gitlab?org=<id>`).
3. In GitLab, **Settings → Webhooks**: paste both and select **Pipeline events**.

GitLab must be able to reach the dashboard URL (`localhost` won't work).

## Upgrading

```bash
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > backup-$(date +%F).dump
docker compose pull && docker compose up -d
```

Images: `ismoilovdevml/gitlab-ci-dashboard:latest` is the latest release, `:X.Y.Z` / `:X.Y` pin
one, `:main` follows the main branch. Built for `linux/amd64` and `linux/arm64`.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities privately as described in
[SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). GitLab Sans and GitLab Mono are under the SIL Open Font License
(`src/app/fonts/`).
