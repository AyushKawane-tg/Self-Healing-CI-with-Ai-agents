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
| `DATA_STORE` | no | `memory` | `memory` only. `mongo` is refused at startup |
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

## Blocked items and how to unblock

1. **Docker.** Not running on this Windows machine. Needed for OS-level isolated Tirion runs and the Compose stack. Install Docker Desktop on a Linux host (or WSL2 with Docker Desktop on Windows), confirm with `docker version`, then run `omega init` without `--sandbox local` to write a Docker sandbox into `omega.agent.json`.
2. **MongoDB.** No server. Needed for `DATA_STORE=mongo`. Install MongoDB Community Server or use a free MongoDB Atlas cluster, and set `MONGODB_URI` in `.env`. The adapter in `src/repositories/mongo/` is not wired. Wire it and test with `DATA_STORE=mongo npm start`.
3. **Redis / BullMQ.** Not running. Needed for a distributed queue. Install Redis (Linux package or Docker image) and set `REDIS_URL`. Implement the BullMQ adapter over the `src/queue/job-queue.ts` port.
4. **GitHub App.** Not created. Needed for webhook delivery, pull requests and status checks. Create a GitHub App in GitHub Settings, record the App ID, generate a private key, set `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY` in `.env`, and point the webhook URL at `/api/webhooks/github`. Create a dedicated test repository.
5. **SonarQube.** Not configured. Start an instance (`docker run -d -p 9000:9000 sonarqube:community`), create a project and token, and set `SONAR_HOST_URL` and `SONAR_TOKEN` in `.env`.
6. **Production hosting.** Not deployed. Provision a Linux server (VM or container host), copy `dist/`, and run `node dist/server.js` with environment variables from a secrets manager.
7. **Windows Developer Mode.** Needed for the skipped symlink test (`tests/unit/path-and-workspace.test.ts`, "rejects a file symlink"). Enable it in Windows Settings, Privacy & Security, For Developers.

## Dockerfile sketch (not implemented, blocked)

```dockerfile
FROM node:26-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig*.json ./
COPY src ./src
RUN npm run build

FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
```

## Docker Compose sketch (not implemented, blocked)

```yaml
services:
  api:
    build: .
    env_file: .env
    ports: ["3000:3000"]
    depends_on: [mongo, redis]
  mongo:
    image: mongo:7
    volumes: ["mongo-data:/data/db"]
  redis:
    image: redis:7
  sonarqube:
    image: sonarqube:community
    ports: ["9000:9000"]
  dashboard:
    build: ./client
    ports: ["8080:80"]
volumes:
  mongo-data:
```

`DATA_STORE=mongo` and the BullMQ queue must be implemented before this stack does anything beyond what the memory store already does.
