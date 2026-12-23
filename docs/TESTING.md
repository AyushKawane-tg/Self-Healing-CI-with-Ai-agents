# Testing

## Architecture

| Layer | Location | Providers | Run in this build |
|---|---|---|---|
| Unit | `tests/unit/**` | mocked | yes |
| Integration | `tests/integration/**` | real Gemini and Tirion | no (API quota) |
| End to end | `tests/e2e/**` | real Gemini and Tirion | no (API quota) |

Philosophy: unit tests mock every external provider and run offline. Real providers appear only in integration and e2e tests.

## Commands

| Command | Purpose |
|---|---|
| `npm run test:unit` | All unit tests |
| `npm run test:integration` | Integration tests. Need real API keys, not run in CI |
| `npm run test:e2e` | Full workflow. Needs `OMEGA_MODEL_API_KEY` and `TIRION_EXECUTABLE` |
| `npm run typecheck` | `tsc --noEmit` over `src`, `tests` and root scripts |
| `npm run build` | Compile to `dist/` |

## Last unit run

354 tests, 353 pass, 0 fail, 1 skipped. The count includes the `events` and `metrics` API tests in the working tree. The previous committed run (FEAT-005) was 348 tests, 347 pass, 1 skipped.

## Unit coverage by file

| File (under `tests/unit/`) | Covers |
|---|---|
| `path-and-workspace.test.ts` | Safe path resolution, junctions, hard links, workspace lifecycle |
| `process-control.test.ts` | `runBounded`, timeouts, process-tree kill, output cap |
| `execution-allowlist.test.ts` | Allowlist rules |
| `validation-engine.test.ts` | Positive control and 9 negative validation cases |
| `redact.test.ts` | Secret redaction and log bounding |
| `repair-service.test.ts` | Repair prompt, error kinds, policy use |
| `retry.test.ts` | Outcome classification, backoff, normalized hash, budget |
| `repair-orchestrator.test.ts` | Retry loop, escalation, report after cleanup |
| `report.test.ts` | Report building, diff, Markdown, redaction |
| `repair-workflow.test.ts` | 15 workflow cases with mock Gemini and Tirion |
| `failure-parser.test.ts`, `failure-policy.test.ts`, `source-discovery.test.ts`, `failure-collector-bounds.test.ts`, `failure-collector.test.ts` | Classification, policy, source discovery, log bounds |
| `quality-gate.test.ts`, `validators.test.ts`, `validators-identity.test.ts`, `dependency-scan.test.ts`, `coverage.test.ts`, `sonarqube-gate.test.ts` | Quality gate and validators |
| `webhook-verifier.test.ts`, `webhook-guard.test.ts`, `workflow-run-parser.test.ts`, `github-permissions.test.ts`, `repository-checkout.test.ts` | GitHub integration pieces |
| `api-config.test.ts`, `api/*.test.ts` | API config, auth, validation, rate limit, approval, webhook and readiness, events, metrics |
| `job-state-machine.test.ts`, `idempotency.test.ts`, `memory-job-queue.test.ts`, `repo-concurrency.test.ts`, `repair-worker.test.ts` | Domain, queue and worker |
| `tirion-contract.test.ts`, `hash.test.ts`, `logger.test.ts`, `tracing.test.ts`, `metrics.test.ts`, `security-policy.test.ts` | Phase 9 security and observability |
| `test-runner.test.ts` | Test runner against the demo fixture |

## Skipped test

`tests/unit/path-and-workspace.test.ts`, "rejects a file symlink". Creating a file symlink needs Windows Developer Mode or admin rights. The directory-junction case covers the same per-segment check.

## Integration tests

Files in `tests/integration/`: omega-model, omega-tirion, tirion, diagnosis, repair, tirion-repair, workspace-patch, repair-validation, tirion-security. Only `repair-validation` and `tirion` and `tirion-security` were run in earlier phases, each once. They were not run in this session.

## Calculator fixture

`demo-repository/src/calculator.js` is intentionally broken. Its SHA-256 is `147B29D9A7CE9F05450C9E27BE350B7CEADAE5A3688D53376C45D9F4356DD429`. Do not modify it.
