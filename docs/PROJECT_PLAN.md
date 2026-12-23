# Project Plan

## Goal

Build an autonomous Agentic CI/CD system that detects pipeline failures, diagnoses root causes with Omega, generates repairs with Tirion, validates them in isolated workspaces, and opens pull requests for human approval. The AI is never the sole authority on whether a repair is safe or correct.

## Phases

Status values come from `promt_track.txt`.

| Phase | Title | Status | Blockers |
|---|---|---|---|
| Immediate fix | Syntax check service, tsconfig coverage | COMPLETED | none |
| 3.7 | Repair validation engine | Done | Two symlink tests skipped without Windows Developer Mode |
| 3.8 | Bounded retry mechanism | COMPLETED | none |
| 3.9 | Repair report generation | COMPLETED | none |
| 3.10 | End-to-end local integration | COMPLETED | none |
| 4 | Advanced failure classification | COMPLETED | none |
| 5 | Advanced validation and quality gates | Done locally | Gate runs inside validateRepair. SonarQube not connected. The saved report still shows gates as not run (known gap). |
| 6 | GitHub and CI/CD integration | Built, not connected | Live GitHub App not connected |
| 7 | Backend API and database | Repository connected to MongoDB Atlas | API on MongoDB not run end to end |
| 8 | Distributed queue and workers | Queue connected to Redis | API and worker on Redis not run end to end |
| 9 | Security and observability | Built, not connected | Docker isolation and OTLP collector not run |
| 10 | Dashboard and production deployment | Built, not connected | Dashboard not run against a live API; deployment not run |
| Documentation | README and docs/ | COMPLETED | none (this run) |

## Technology stack

| Component | Technology |
|---|---|
| Programming language | TypeScript |
| Runtime | Node.js |
| Agentic framework | Omega by Future AGI |
| Coding agent | Tirion by Sonar |
| LLM provider | Google Gemini |
| Current model | gemini-3.5-flash-lite |
| Omega SDK | @future-agi/omega-core |
| TypeScript execution | tsx |
| Testing | Node.js test runner |
| Version control | Git |
| CI/CD target | GitHub Actions |
| Backend target | Express.js |
| Database target | MongoDB |
| Queue target | BullMQ |
| Cache and queue storage | Redis |
| Code quality | SonarQube |
| Execution isolation | Docker / isolated Linux workers |
| Observability | OpenTelemetry |
| Frontend target | React |

## Acceptance criteria (promt.txt section 21)

The project is complete when it can:

- [~] Detect a real failed GitHub Actions pipeline. Parser done; live delivery not connected.
- [x] Collect relevant failure evidence.
- [x] Diagnose the failure using Omega.
- [x] Generate a repair using Tirion.
- [~] Apply the repair in an isolated workspace. (temp directory, no OS isolation)
- [~] Verify syntax, compilation, tests and security. (gate built, not wired)
- [x] Retry eligible failures within a fixed budget.
- [x] Generate a structured repair report.
- [~] Persist execution history. Repository connected to MongoDB; API on MongoDB not run.
- [~] Create a GitHub pull request. Client tested with a fake transport; live call not run.
- [~] Display the complete execution lifecycle on a dashboard. (scaffold)
- [x] Enforce human approval. (API; in-memory store)
- [~] Process concurrent repair jobs safely. (in-process locks only)
- [~] Recover from worker and infrastructure failures. (in-process lease requeue)
- [~] Deploy to a verified environment. Files written; not run.

Legend: `[x]` done, `[~]` built and tested, live service not run.
