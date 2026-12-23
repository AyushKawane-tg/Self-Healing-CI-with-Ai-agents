# SonarQube Remediation Report

## 1. Executive summary

The Security and Reliability findings from the SonarQube export were fixed in code. Each fix was checked with the project's typecheck, build and unit tests, and the client's typecheck, build and audit. A SonarQube rescan was not run, because no SonarQube server is configured on the build machine. The Sonar ratings and the Quality Gate are therefore not confirmed. Maintainability issues (14 in the baseline) were not in the export and were not changed.

## 2. Metrics

| Metric | Baseline (reported) | After changes | Notes |
|---|---|---|---|
| Security issues open | 18 (export shows 16) | Not measured | 16 fixed in code. Rescan needed to confirm the rating |
| Reliability issues open | 19 (export shows 18) | Not measured | 18 fixed in code. Rescan needed to confirm the rating |
| Maintainability issues open | 14 | 14 (unchanged) | Not in the export |
| Coverage on new code | Not available | Not measured | No LCOV report in CI |
| Duplication | 0.5% | Not measured | |
| Quality Gate | Awaiting analysis | Not run | Needs SonarQube |
| Unit tests | 509 | 522 (519 pass, 3 skipped) | 13 new tests |
| Typecheck, build | Pass | Pass | |
| Production dependency audit | 0 known vulnerabilities | 0 known vulnerabilities | Re-run after the client upgrade |
| Client dependency audit | 1 critical, 1 moderate (vite, esbuild) | 0 | Vite 5 to 8, plugin-react 4 to 6 |

## 3. Issues resolved

Security (16 in the export):

- S1 `client/src/api/token.ts:13`: the API key is trimmed and checked before it is stored. The rule matches the server (16 or more characters, no commas, no control characters or line breaks), plus a 512-character cap.
- S2 to S4 `syntax-check.service.ts`, `test-runner.service.ts`, `validators/shared.ts`: `TEMP` and `TMP` were removed from the child-process environment.
- S5 and S6 `ci.yml`, S10 to S12 Dockerfiles and `client/Dockerfile`: `npm ci` runs with `--ignore-scripts`. Only `esbuild` and `msgpackr-extract` have install scripts. Both work without them: `esbuild` finds its platform binary through optional dependencies, and `msgpackr-extract` is an optional speedup with a JavaScript fallback.
- S7 to S9 `ci.yml`: `npx` runs with `--no-install`, so it fails instead of downloading a package. The same change covers the secret-scan step, which the export did not list.
- The two GitHub Actions in `ci.yml` are pinned to commit SHAs (`actions/checkout` and `actions/setup-node`, v4).
- The dashboard's Vite and plugin-react packages were upgraded to versions with no known vulnerabilities.

Reliability (18 in the export):

- R1, R2 `github.port.ts`, `workspace.service.ts`: `sort()` now uses an explicit code-unit comparator. The order is the same as before, and it no longer depends on the host.
- R3, R6 `otlp.ts`, `sonar-analysis.service.ts`: trailing-slash removal uses a loop instead of a backtracking regex.
- R4 `server.ts`: the shutdown path no longer leaves a promise unhandled. Each step logs its own error, and the process still exits with code 0.
- R5 `retry.service.ts`: trailing-blank removal uses a loop.
- R7 to R9 `source-discovery.service.ts`: the three regexes are rewritten. The path pattern is bounded to 512 characters and no longer matches a colon inside a path. Windows drive letters and `file:///` URLs still match.
- R10, R11 `diagnosis.parser.ts`, `repair.parser.ts`: the trailing fence is removed without a backtracking regex.
- R12, R13 `failure.parser.ts`: the title, expected and actual captures no longer use lazy quantifiers with end anchors.
- R14 to R17 `regression-test.validator.ts`, `test-identity.validator.ts`: the TAP regexes are simplified. The same lines match and the same names are produced.

## 4. Tests added

- `tests/unit/client-token.test.ts`: 5 tests for API key validation.
- `tests/unit/text-util.test.ts`: 8 tests for the new string helpers, including long inputs that would have caused backtracking.

Existing tests cover the parsers, source discovery, validators and server behavior that were changed. The shutdown rewrite in `server.ts` has no dedicated test. It was checked by typecheck only.

## 5. Coverage

Not measured. No coverage tool writes an LCOV report in CI yet. The target of 80% on new code is not met or measured.

## 6. CI and build changes

- `ci.yml`: `npm ci --ignore-scripts` for the root and the client, `npx --no-install` for `tsc` and `tsx`, pinned action SHAs, and a client `npm audit` step.
- Dockerfiles: `--ignore-scripts` on every install. Not built on this machine (no Docker daemon).
- No SonarQube job was added, because no server is available. Adding one needs `SONAR_HOST_URL`, a project key and a token.

## 7. Files modified

Application code: `src/server.ts`, `src/services/{syntax-check,test-runner,retry,sonar-analysis,source-discovery,workspace}*.ts`, `src/services/syntax-check.service.ts`, `src/observability/otlp.ts`, `src/integrations/github/github.port.ts`, `src/utils/{diagnosis,repair,failure}.parser.ts`, `src/validators/{shared,regression-test.validator,test-identity.validator}.ts`, new `src/utils/text.util.ts`.

Client: `client/src/api/token.ts`, `client/package.json`, `client/package-lock.json`, `client/Dockerfile`.

Infrastructure: `.github/workflows/ci.yml`, `Dockerfile.api`, `Dockerfile.worker`.

Tests: new `tests/unit/client-token.test.ts`, `tests/unit/text-util.test.ts`.

Docs: `README.md`, `docs/PROGRESS.md`, `docs/PROJECT_PLAN.md`, `docs/ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, `docs/DECISIONS.md`, `SONARQUBE_REMEDIATION_PLAN.md`, this report.

Configuration not in git: `.env` gained one line, `TIRION_EXECUTABLE`, which points to the installed Tirion CLI. No secret was added.

## 8. Root causes

- Missing comparators on `sort()`: the default sort is correct for ASCII, but Sonar flags the implicit form, and the order is only guaranteed by convention.
- Regexes with a lazy quantifier followed by an end anchor, or two adjacent `\s*` groups, backtrack quadratically on long input. The input here is model output, test logs and configuration strings.
- Child processes inherited the system `TEMP` and `TMP` directories, which Sonar flags as publicly writable.
- Install scripts ran during `npm ci`, and `npx` could download packages at build time.
- The dashboard token was stored without validation. The Vite 5 toolchain had a critical advisory.

## 9. Security improvements

- Dashboard: validated API key before storage.
- Child processes: no `TEMP`/`TMP`.
- CI and Docker: no install scripts, no on-demand `npx` downloads, pinned action SHAs, client audit step.
- Dashboard tooling: Vite 8 and plugin-react 6, with 0 vulnerabilities in `npm audit`.

## 10. Reliability improvements

- Deterministic sorting.
- Shutdown never leaves a promise unhandled, and each step logs its own failure.
- Bounded regexes and string loops on untrusted model output and test logs.

## 11. Maintainability improvements

None. The export had no maintainability findings.

## 12. Breaking changes

- The dashboard rejects an API key that is shorter than 16 characters, longer than 512, or contains a comma, a control character or a line break. The server applies the same rules except the 512-character cap, so a key the server accepts can be refused by the dashboard only when it is longer than 512 characters.
- Child processes no longer receive `TEMP` and `TMP`.
- Shutdown logs a warning or error for each failed step instead of failing silently. The exit code is unchanged.

No API request or response shape changed.

## 13. Known limitations and remaining risks

- SonarQube was not rescanned. The Sonar ratings, the Quality Gate and the coverage figure are unknown.
- The export had 16 Security and 18 Reliability issues, not the 18 and 19 in the baseline. A fresh export is needed to confirm the list is complete.
- Maintainability (14 issues) is not addressed.
- The saved repair report always shows quality gates as "Not run", even when the gate ran (known gap in `report.service.ts`).
- The `TEMP`/`TMP` removal was verified with the unit tests and one real repair run. A real repair run on Windows with a tool that needs `TEMP` could still fail.
- The `server.ts` shutdown change has no dedicated test.
- Dockerfiles and the CI workflow have not run.
- The dashboard token is still in `sessionStorage`. A script running on the page could read it. Memory-only storage would fix this and was not chosen.
- Mongo and Redis passwords were pasted into a chat. They must be rotated.

## 14. Rollback

Each change is a commit (see `git log`). To roll back all remediation changes, revert the commits that follow `6420a21` in reverse order. To roll back only the dashboard token check, revert the commit that touches `client/src/api/token.ts`. The Vite upgrade is in the client commit; revert it together with `client/package-lock.json`.

## 15. Production readiness

Not ready for production. The code passes the local checks, but the live services (GitHub App, Docker sandbox, SonarQube, deployment) have not run. Treat the Sonar ratings as unknown until a rescan is done.