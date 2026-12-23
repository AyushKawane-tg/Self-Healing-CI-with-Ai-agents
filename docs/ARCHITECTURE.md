# Architecture

Agentic CI/CD Auto-Fix System. When a GitHub Actions run fails, the system collects the failure evidence, asks Omega (with Gemini) to diagnose it, asks Tirion to generate a repair, validates the repair in a temporary workspace, writes a report, and stops at `awaiting_human_approval`. A human approves or rejects through the API. Repairs are never merged automatically. Today the full loop runs locally against `demo-repository`. Live GitHub, MongoDB, Redis and Docker are not connected (see [DEPLOYMENT.md](DEPLOYMENT.md)).

## Pipeline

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

Current reality: the webhook route, API, in-memory queue and worker run locally. The BullMQ step is a port with an in-memory implementation. The GitHub PR step is a port without a live client.

## Components

| Component | Technology | Files | Status |
|---|---|---|---|
| Webhook intake | HMAC-SHA256, zod | `src/integrations/github/webhook-verifier.ts`, `webhook-guard.ts`, `workflow-run-parser.ts` | IMPLEMENTED |
| GitHub client (list jobs, logs, PR, checks) | GitHub App | `src/integrations/github/github.port.ts` (port only) | Built, not connected |
| Repository checkout and branch | git CLI | `src/services/repository-checkout.service.ts` | IMPLEMENTED (no push) |
| REST API | Express 5.3, zod 4.6 | `src/api/`, `src/controllers/`, `src/server.ts` | IMPLEMENTED |
| Data store, memory | in-process | `src/repositories/memory/` | IMPLEMENTED |
| Data store, MongoDB | MongoDB | `src/repositories/mongo/` (adapter, not wired) | Built, not connected |
| Job state machine, idempotency, repo locks | TypeScript | `src/domain/` | IMPLEMENTED (in-process) |
| Queue port and memory queue | TypeScript | `src/queue/job-queue.ts`, `memory-job-queue.ts` | IMPLEMENTED |
| Queue, BullMQ over Redis | BullMQ, Redis | none | Built, not connected |
| Repair worker | TypeScript | `src/workers/repair-worker.ts` | IMPLEMENTED |
| Repair workflow | TypeScript, OpenTelemetry spans | `src/workflows/repair.workflow.ts` | IMPLEMENTED |
| Failure collection and classification | TypeScript | `src/services/failure-collector.service.ts`, `src/utils/failure.parser.ts`, `src/config/failure-policy.config.ts` | IMPLEMENTED |
| Diagnosis | Omega + Gemini | `src/services/diagnosis.service.ts`, `src/agents/` | IMPLEMENTED |
| Repair generation | Tirion CLI | `src/providers/tirion.provider.ts`, `src/services/repair.service.ts` | IMPLEMENTED |
| Bounded retry | TypeScript | `src/services/retry.service.ts`, `repair-orchestrator.service.ts` | IMPLEMENTED |
| Validation engine and allowlist | TypeScript | `src/services/validation.service.ts`, `execution-allowlist.ts` | IMPLEMENTED |
| Quality gate and 13 validators | TypeScript | `src/services/quality-gate.service.ts`, `src/validators/` | Done locally. Runs inside validateRepair; saved reports show gates as not run (known gap) |
| SonarQube validator | SonarQube | `src/validators/` | Built, not connected |
| Reports | TypeScript, git diff | `src/services/report.service.ts` | IMPLEMENTED |
| Logging and redaction | TypeScript | `src/utils/logger.ts`, `redact.util.ts` | IMPLEMENTED |
| Tracing | OpenTelemetry API | `src/observability/tracing.ts` | Built, not connected (OTLP exporter wired, tested with a fake collector) |
| OS-level isolation | Docker | none | Built, not connected |
| Dashboard | Vite, React 18, TypeScript | `client/` | Built, not connected (live API not run) |

## Directory structure

```
agentic-cicd/
  src/
    agents/          Omega agent definitions (diagnosis, orchestrator)
    api/             createApp, middleware/ (auth, rate limit, errors), routes/
    composition/     real-deps.ts: wires Omega/Gemini and Tirion into the workflow
    config/          api, retry and failure-policy configuration
    controllers/     request handlers for jobs, repositories, webhooks
    domain/          job state machine, idempotency, repo concurrency
    integrations/    github/ (webhook verifier, guard, parser, port)
    observability/   tracing and metrics
    providers/       gemini and tirion providers
    queue/           job-queue port and memory implementation
    repositories/    store interfaces, memory/, mongo/ (adapter, not wired)
    services/        diagnosis, repair, validation, retry, report, workspace, checkout, quality gate
    tools/           Omega tools (invoke_tirion)
    types/           shared types
    utils/           hash, path, process, redact, logger, parsers
    validators/      quality gate plugins
    workers/         repair-worker.ts
    workflows/       repair.workflow.ts
    main.ts          CLI (repair:demo)
    server.ts        API and worker entry point
  tests/
    unit/            offline tests with mocks
    integration/     real Gemini or Tirion
    e2e/             full workflow on demo-repository
  client/            React dashboard (separate sub-project)
  demo-repository/   intentionally broken calculator fixture
  docs/
  reports/           generated per-job reports (gitignored)
```

The plan listed `src/middleware/`, `src/models/` and `src/routes/` as top-level folders. The code keeps middleware and routes under `src/api/`, and there is no `src/models/` folder.

## Repair workflow

```mermaid
sequenceDiagram
  participant W as Worker
  participant F as Workflow
  participant T as Test runner
  participant O as Omega + Gemini
  participant R as Tirion
  participant V as Validation
  W->>F: runRepairWorkflow(job)
  F->>T: baseline: run tests
  T-->>F: failing tests
  F->>F: collect: logs, failed tests, source files
  F->>O: diagnose
  O-->>F: category, risk, root cause
  F->>F: policy: evaluateFailurePolicy
  loop up to maxAttempts
    F->>R: generate repair
    R-->>F: proposal
    F->>V: validate in fresh workspace
    V-->>F: validated or rejected with feedback
  end
  F->>F: report: report.json, report.md, validated.patch
  F-->>W: awaiting_human_approval / manual_review_required / escalated / failed
```

## Job states

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> running
  queued --> cancelled
  running --> diagnosing
  diagnosing --> repairing
  repairing --> validating
  validating --> repairing: retry with feedback
  validating --> awaiting_human_approval
  running --> awaiting_human_approval
  running --> failed
  running --> escalated
  running --> manual_review_required
  running --> cancelled
  running --> queued: shutdown requeue
  failed --> queued: retry
  escalated --> queued: retry
  failed --> dead_letter
  dead_letter --> queued: retry
  awaiting_human_approval --> approved
  awaiting_human_approval --> rejected
  approved --> [*]
  rejected --> [*]
  cancelled --> [*]
  manual_review_required --> [*]
```

The authoritative transition table is `src/domain/job-state-machine.ts`. The diagram shows the intended paths. The worker moves a job from `running` straight to its final state, because the workflow reports only its final state, so `diagnosing`, `repairing` and `validating` are defined but not entered today.

## Dependencies

| Dependency | Version / note |
|---|---|
| Omega (`@future-agi/omega-core`) | 1.9.0 |
| Tirion | v0.5.0 |
| Gemini model | gemini-3.5-flash-lite |
| Node.js | v26 |
| TypeScript | 5.8 |
| Express | 5.3 |
| Zod | 4.6 |
| `@opentelemetry/api` | ~1.9.1 (sdk-trace-base 2.x requires api below 1.10) |
| BullMQ | port only, not wired |
| MongoDB | port and adapter only, not wired |
