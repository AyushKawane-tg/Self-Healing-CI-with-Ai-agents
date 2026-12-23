# Deployment

## Overview

Target architecture: GitHub App webhook, then the API and worker processes, then MongoDB for storage, Redis with BullMQ for the queue, Docker-isolated workers running Tirion, SonarQube for quality gates, and the React dashboard served next to the API. Today only the API, in-memory queue, worker and CLI run, on one local machine. Nothing is deployed.

## Local development

```powershell
npm install
Copy-Item .env.example .env   # then fill in credentials
npm run typecheck
npm run test:unit
npm run repair:demo           # real Gemini and Tirion calls, uses quota
$env:API_KEYS = "dev:approver:<long-random-secret>"
$env:DATA_STORE = "memory"
npm run dev                   # API and worker, tsx watch
```

Dashboard: `cd client; npm install; npm run dev` (set `VITE_API_URL` in `client/.env`, see `client/.env.example`).

## Environment variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `OMEGA_MODEL_API_KEY` | for real runs | none | Gemini API key |
| `OMEGA_MODEL_BASE_URL` | no | provider default | Model endpoint |
| `OMEGA_MODEL` | no | `echo` in the scaffold | Model ID, for example `gemini-3.5-flash-lite` |
| `TIRION_EXECUTABLE` | for real runs | none | Path to the Tirion CLI |
| `TIRION_PROVIDER` | no | see `.env.example` | Tirion model provider |
| `TIRION_MODEL` | no | see `.env.example` | Tirion model |
| `TIRION_TIMEOUT_MS` | no | see `src/providers/tirion.provider.ts` | Tirion run timeout |
| `API_KEYS` | yes for the API | none (startup refused) | `id:role:secret`, comma separated |
| `DATA_STORE` | no | `memory` | `memory` or `mongo` (needs `MONGODB_URI`; exits 1 if unreachable) |
| `MONGODB_URI` | for mongo | none | MongoDB connection URI |
| `QUEUE_BACKEND` | no | `memory` | `memory` or `redis` (needs `REDIS_URL`) |
| `REDIS_URL` | for redis | none | Redis connection URL |
| `OTLP_ENDPOINT` | no | none | OTLP collector base URL; spans are exported only when set |
| `MODEL_PRICING_JSON` | no | none | Placeholder you supply, USD per 1M tokens; cost stays null when unset |
| `WORKER_ENABLED` | no | enabled | Set `false` to run the API without the worker |
| `REPAIR_REPOSITORY_ALLOWLIST` | no | none | Repositories the worker may repair. Others end as `manual_review_required` |
| `API_RATE_LIMIT_CAPACITY` | no | see `src/config/api.config.ts` | Token bucket size per key |
| `API_RATE_LIMIT_REFILL_PER_SECOND` | no | see `src/config/api.config.ts` | Token refill rate |
| `GITHUB_WEBHOOK_SECRET` | for webhooks | none (fails closed) | HMAC secret for `X-Hub-Signature-256` |
| `GITHUB_APP_ID` | for live GitHub | none | GitHub App ID (not used yet) |
| `GITHUB_APP_PRIVATE_KEY` | for live GitHub | none | GitHub App private key (not used yet) |
| `SONAR_HOST_URL` | for SonarQube | none | SonarQube server URL |
| `SONAR_TOKEN` | for SonarQube | none | SonarQube token |

Defaults marked "see" are defined in the named source file. Retry limits use `RETRY_*` variables (`src/config/retry.config.ts`).

## Connecting the live services

1. **Docker.** Not running on this Windows machine. Needed for OS-level isolated Tirion runs and the Compose stack. Install Docker Desktop on a Linux host (or WSL2 with Docker Desktop on Windows), confirm with `docker version`, then run `omega init` without `--sandbox local` to write a Docker sandbox into `omega.agent.json`.
2. **MongoDB.** No server. Needed for `DATA_STORE=mongo`. Install MongoDB Community Server or use a free MongoDB Atlas cluster, and set `MONGODB_URI` in `.env`. The adapter in `src/repositories/mongo/` is not wired. Wire it and test with `DATA_STORE=mongo npm start`.
3. **Redis / BullMQ.** Not running. Needed for a distributed queue. Install Redis (Linux package or Docker image) and set `REDIS_URL`. Implement the BullMQ adapter over the `src/queue/job-queue.ts` port.
4. **GitHub App.** Not created. Needed for webhook delivery, pull requests and status checks. Create a GitHub App in GitHub Settings, record the App ID, generate a private key, set `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY` in `.env`, and point the webhook URL at `/api/webhooks/github`. Create a dedicated test repository.
5. **SonarQube.** Not configured. Start an instance (`docker run -d -p 9000:9000 sonarqube:community`), create a project and token, and set `SONAR_HOST_URL` and `SONAR_TOKEN` in `.env`.
6. **Production hosting.** Not deployed. Provision a Linux server (VM or container host), copy `dist/`, and run `node dist/server.js` with environment variables from a secrets manager.
7. **Windows Developer Mode.** Needed for the skipped symlink test (`tests/unit/path-and-workspace.test.ts`, "rejects a file symlink"). Enable it in Windows Settings, Privacy & Security, For Developers.

## Deployment files (not run on this machine)
None of these files has been built, started or run. The Docker client exists on the authoring machine, but the Docker daemon was not running (`docker info` could not reach the engine). Only `docker compose config -q` was executed (exit 0, static check, with `API_KEYS` set to a dummy value). Nothing here is a production-readiness claim.

| File | Purpose |
|---|---|
| `Dockerfile.api` | API image, multi-stage, `npm ci`, runs as `node`, `HEALTHCHECK` on `/health`, `WORKER_ENABLED=false` |
| `Dockerfile.worker` | Same entrypoint (`dist/server.js`) with `WORKER_ENABLED=true`, adds git. The Tirion CLI is not installed; supply it and set `TIRION_EXECUTABLE` |
| `client/Dockerfile`, `client/nginx.conf` | Dashboard built with Vite, served by non-root nginx on 8080, `/api/` proxied to `api:3000` with buffering off for SSE |
| `docker-compose.yml` | api, worker, mongo, redis (AOF on), sonarqube, client. Secrets are `${VAR}` references only |
| `config/env/{development,staging,production}.env.example` | Placeholder values only |
| `.github/workflows/ci.yml` | typecheck, build, unit tests, `npm audit --omit=dev --audit-level=high`, `scripts/secret-scan.ts`, client tsc and build. Never run on GitHub, action pins unchecked |
| `scripts/secret-scan.ts` | Repo-local scan of tracked files; prints file and line, never the match |

Run (on a Linux host with Docker; not run here): `$env:API_KEYS="ops:approver:<secret>"; docker compose up --build`.

## Secret management
Keep real values out of git. Provide them through the shell, an untracked `.env`, or the host's secret manager, and reference them from Compose with `${VAR}`. Rotate `API_KEYS`, `GITHUB_WEBHOOK_SECRET`, the GitHub App key and `SONAR_TOKEN` if exposed. Run `npx tsx scripts/secret-scan.ts` before committing.

## Backup and recovery (procedure; not tested)
- **MongoDB.** Schedule `mongodump --uri "$MONGODB_URI" --archive=<file> --gzip` (for example daily, with retention you choose) and copy archives off the host. Restore with `mongorestore --uri ... --archive=<file> --gzip --drop` into a scratch instance first. Run a restore test on a schedule and check job and audit counts. No dump or restore has been run.
- **Redis.** Compose starts Redis with `--appendonly yes` and a volume. The queue holds in-flight work only; jobs and history live in MongoDB. After a Redis loss, restart the stack and re-enqueue jobs left in a non-terminal state. Recovery of leases has been tested against a fake only.
- **Reports.** `reports/` holds `report.json` and patches per job. Back it up with the host's volume snapshots if the dashboard needs historic diffs.

## Rollback (procedure; not tested)
1. Tag every image with the git SHA (`docker build -t agentic-cicd-api:<sha> -f Dockerfile.api .`) and pin those tags in Compose instead of building in place.
2. To roll back, set the previous tags and run `docker compose up -d api worker client`.
3. Database policy: there are no migrations today, only index creation at startup. If a release adds a schema change, make it additive and keep the previous version able to read it. Take a `mongodump` before upgrading.
4. Drain first: stop the worker (`docker compose stop worker`, graceful shutdown waits for the job deadline) before replacing it.

## Connecting the live services
1. **Docker daemon.** Not running here. Start Docker (Linux host preferred), confirm with `docker info`, then build the images and run `docker compose up`.
2. **MongoDB and Redis.** Adapters exist and are tested against fakes. Run the stack or point `MONGODB_URI` and `REDIS_URL` at real servers, then run the integration tests.
3. **GitHub App.** Not created. Set `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY`, point the webhook at `/api/webhooks/github`. The live client is not yet constructed by `server.ts`.
4. **SonarQube.** Needs a project, token and `SONAR_HOST_URL`, `SONAR_TOKEN`, `SONAR_PROJECT_KEY`.
5. **Tirion in the worker image.** The CLI is not in `Dockerfile.worker`, and the repair workflow clones only the allowlisted repository path the services support.
6. **Linux host.** Required for any deployment verification. Nothing is deployed.
7. **Windows Developer Mode.** Needed for the skipped symlink tests.