# Agentic CI/CD Auto-Fix System

Detects failed CI runs, diagnoses them with Omega and Gemini, generates repairs with Tirion, validates them in a temporary workspace, and stops for human approval.

## Status

No CI/CD is wired yet, so status is plain text.

- Overall: PARTIAL. The local pipeline works. Live services are not connected.
- Phases COMPLETED: 6 (immediate fix, 3.8, 3.9, 3.10, 4, documentation)
- Phases PARTIAL: 7 (3.7, 5, 6, 7, 8, 9, 10)
- Phases BLOCKED outright: 0. Each partial phase has a BLOCKED live-service part (see Blockers).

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

| Phase | Title | Status | Blockers |
|---|---|---|---|
| Immediate fix | Syntax check service, tsconfig coverage | COMPLETED | none |
| 3.7 | Repair validation engine | PARTIAL | 1 symlink test skipped (no Developer Mode) |
| 3.8 | Bounded retry mechanism | COMPLETED | none |
| 3.9 | Repair report generation | COMPLETED | none |
| 3.10 | End-to-end local integration | COMPLETED | none |
| 4 | Advanced failure classification | COMPLETED | none |
| 5 | Advanced validation and quality gates | PARTIAL | SonarQube not configured; gate not wired |
| 6 | GitHub and CI/CD integration | PARTIAL | live GitHub App BLOCKED |
| 7 | Backend API and database | PARTIAL | MongoDB BLOCKED |
| 8 | Distributed queue and workers | PARTIAL | Redis/BullMQ BLOCKED |
| 9 | Security and observability | PARTIAL | Docker/OS isolation BLOCKED |
| 10 | Dashboard and production deployment | PARTIAL | scaffold only, live API not connected, Docker BLOCKED |
| Documentation | README and docs/ | COMPLETED | none |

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

## Blockers

1. Docker is not running: no OS-level isolation, no Compose stack.
2. No MongoDB: `DATA_STORE=mongo` is refused.
3. No Redis: the BullMQ adapter is not implemented.
4. No GitHub App: no live webhooks, pull requests or status checks.
5. SonarQube is not configured.
6. Not deployed to a production host.
7. Windows Developer Mode is off, so one symlink test is skipped.

Unblock steps: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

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
