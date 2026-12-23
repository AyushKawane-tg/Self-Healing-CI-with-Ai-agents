# Agentic CI/CD Auto-Fix System

Detects failed CI runs, diagnoses them with Omega and Gemini, generates repairs with Tirion, validates them in a temporary workspace, and stops for human approval.

## Status

Verified on this machine:

- The repair pipeline runs end to end on `demo-repository` with real Gemini (through Omega) and real Tirion. The run ends in `awaiting_human_approval`, and the calculator fixture is unchanged.
- `npm run typecheck`, `npm run build` and `npm run test:unit` pass. The unit suite has 522 tests: 519 pass, 3 are skipped (see below).
- The dashboard in `client/` type-checks and builds.
- Production dependencies and the dashboard have 0 known vulnerabilities in `npm audit`.
- The shared repository contract passes against a real MongoDB Atlas cluster (9 of 9).
- The shared queue contract passes against a real Redis instance (10 of 10).

Not connected in this submission. These parts are built and tested with fakes, but were not run against the live service:

- GitHub App: webhooks, pull requests and check runs.
- Docker: OS-level sandbox isolation and the Compose stack. The Docker daemon is not running on the build machine.
- SonarQube: the analysis and quality gate are not run inside the repair pipeline.
- The API and worker running together on MongoDB and Redis.
- The dashboard against a live API.
- Deployment: the Dockerfiles, Compose file and CI workflow have not run.
- OpenTelemetry export: tested only against a local fake collector.

Skipped unit tests (3 of 522):

- Two tests create a file symlink, which Windows allows only with Developer Mode or elevated rights. They run on any machine that has it.
- One repository-contract check needs a store with unique indexes. The in-memory store does not enforce them, so the check is skipped there. The MongoDB run covers it.
## Quick start

```powershell
git clone <this repository>
cd agentic-cicd
npm install
Copy-Item .env.example .env   # fill in credentials
npm run typecheck
npm run test:unit
npm run repair:demo           # real Gemini and Tirion calls, uses quota
```

Dashboard:

```powershell
cd client; npm install; npm run dev
```

## Autonomous execution

The agent runs unattended. It checks the demo repository on a fixed interval. When the tests fail, it diagnoses the failure with Omega and Gemini, generates a repair with Tirion, validates it in an isolated workspace, and stops at human approval. It never merges or deploys.

Start a six-hour run (PowerShell, from the project folder):

```powershell
npm run auto:start -- --hours 6
```

Keep the terminal open. Press Ctrl+C to stop. The run finishes the current step, writes `shutdown` and `run_end`, and records the stop as a human intervention. Resume a stopped or crashed run with `npm run auto:start -- --resume <run-id>`.

Commands:

| Command | What it does |
|---|---|
| `npm run auto:start -- --hours 6` | Start a run. Options: `--cycle-seconds`, `--heartbeat-seconds`, `--max-model-per-hour`, `--max-repairs`, `--resume`. |
| `npm run auto:status` | Show whether a run is active, its progress, and time since the last event. |
| `npm run auto:summary` | Write `runs/<run-id>.summary.md` and `.json` from the event log. |
| `npm run auto:validate -- --require-window` | Check the log. Exit 1 if it was edited or does not show the required window. |

Options for `summary` and `validate`: `--run <run-id>` (default: the newest run), `--required-hours`, `--max-gap-seconds` (default 180).

What a run records: every cycle, failure, model request, tool call, file change, validation, retry, budget limit, heartbeat and shutdown, each with a UTC timestamp. Active time (test runs, diagnosis, repair) is kept apart from idle time (waiting for the next cycle). A gap longer than the limit between events means the process was not running, and the validator reports it.

Safeguards:

- A failure is repaired once per fingerprint. The fingerprint covers the failing tests and the source files, so an unchanged failure is never repeated, and an edited one is handled again.
- At most `--max-repairs` repair jobs per run (default 5).
- Model requests are limited to `--max-model-per-hour` per rolling hour (default 20). A job that hits the limit is deferred, not failed.
- Retries apply only to transient provider errors (timeouts, rate limits, dropped streams), with exponential backoff and jitter, up to the configured attempt count.
- Only one run can hold `runs/.lock` at a time. A lock left by a stopped process is replaced.
- Credentials from `.env` are redacted before anything is written. Local paths are replaced with `<workspace>` and `<home>`.

Limitations, stated plainly:

- The only repository the agent works on is `demo-repository`. There is no external job queue. A repair is started only for a failing test in that repository.
- On a repository with no failing tests, the agent waits, and the log records those cycles as idle.
- Windows can sleep or power down the machine. Set sleep to "Never" while plugged in, or the log will show a gap and the requirement check will fail.
- The run does not use GitHub, MongoDB, Redis or Docker.
## Architecture

A GitHub failure reaches the webhook, the API queues a job, a worker runs the repair workflow, Omega diagnoses, Tirion repairs, the validation pipeline checks the patch, a report is written, and a person approves. Locally the queue is in memory and the GitHub steps are ports without a live client. Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

```mermaid
flowchart LR
  A[GitHub CI/CD failure] --> B[Webhook]
  B --> C[Backend API]
  C --> D[BullMQ queue]
  D --> E[Repair worker]
  E --> F[Omega orchestrator]
  F --> G[Tirion repair agent]
  G --> H[Validation pipeline]
  H --> I[Report]
  I --> J[GitHub PR]
  J --> K[Human approval]
```

## Phases

| Phase | Title | Status | Notes |
|---|---|---|---|
| Immediate fix | Syntax check service, tsconfig coverage | Done | |
| 3.7 | Repair validation engine | Done | One symlink test skipped without Windows Developer Mode |
| 3.8 | Bounded retry mechanism | Done | |
| 3.9 | Repair report generation | Done | |
| 3.10 | End-to-end local integration | Done | Verified with real Gemini and Tirion |
| 4 | Advanced failure classification | Done | |
| 5 | Validation and quality gates | Done locally | SonarQube not connected. Saved reports still show gates as not run (known gap). |
| 6 | GitHub and CI/CD integration | Built and tested with fakes | Live GitHub App not connected |
| 7 | Backend API and database | Repository verified on MongoDB Atlas | API on MongoDB not run end to end |
| 8 | Distributed queue and workers | Queue verified on Redis | API and worker not run end to end on Redis |
| 9 | Security and observability | Local controls done | Docker isolation not available on this machine; OTLP tested with a fake collector |
| 10 | Dashboard and deployment | Dashboard builds | Not run against a live API; deployment files not run |
| Documentation | README and docs/ | Done | |
## Scripts

| Script | Description |
|---|---|
| `npm run dev` | API and worker with `tsx watch` |
| `npm start` | Run `dist/server.js` (needs `API_KEYS`) |
| `npm run build` | Compile to `dist/` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run test:unit` | Offline unit tests |
| `npm run test:integration` | Real Gemini and Tirion tests (quota) |
| `npm run test:e2e` | Full workflow on `demo-repository` (quota) |
| `npm run repair:demo` | Run the repair workflow on `demo-repository` |

## Connecting the live services

Each item below needs an account, a server or a machine. The steps are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

1. Docker: start the daemon, then run `docker compose up --build` on a Linux host.
2. MongoDB: set `MONGODB_URI` and `DATA_STORE=mongo`.
3. Redis: set `REDIS_URL` and `QUEUE_BACKEND=redis`.
4. GitHub App: set `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` and `GITHUB_WEBHOOK_SECRET`, and install the app on a test repository.
5. SonarQube: set `SONAR_HOST_URL` and `SONAR_TOKEN`.
6. Windows Developer Mode: turn it on to run the skipped symlink test.
## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Project plan](docs/PROJECT_PLAN.md)
- [Progress](docs/PROGRESS.md)
- [API](docs/API.md)
- [Security](docs/SECURITY.md)
- [Deployment](docs/DEPLOYMENT.md)
- [Testing](docs/TESTING.md)
- [Decisions](docs/DECISIONS.md)
- [Original Omega scaffold README](docs/OMEGA_SCAFFOLD.md)

## Security

Never commit `.env`, API keys, webhook secrets or GitHub App private keys.
