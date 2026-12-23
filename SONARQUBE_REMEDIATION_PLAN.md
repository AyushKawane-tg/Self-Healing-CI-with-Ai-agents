# SonarQube Remediation Plan

Status: Phases 1 to 3 are complete for the issues in the export. Phase 6 needs a SonarQube server and is not connected. See SONARQUBE_REMEDIATION_REPORT.md for the result.

Scope of this plan: 34 issues from the SonarQube export (16 Security, 18 Reliability). The export has no Maintainability issues, so the 14 maintainability issues from the baseline are still missing. Also, the baseline reported 18 Security and 19 Reliability issues. The export shows 16 and 18. Either the export is partial or two Security and one Reliability issue were resolved. Confirm with a fresh export before Phase 2.

## 1. Access

| Item | Status |
|---|---|
| SONAR_HOST_URL, SONAR_TOKEN | not set in .env |
| sonar-project.properties, Sonar CI job | not present |
| sonar-scanner CLI | not installed |

Without these, a rescan cannot confirm that a fix worked. Every "Fixed" status below therefore means "fixed and tested locally", not "Sonar rating confirmed".

## 2. Findings

Each row was checked against the code at the given line. "Real" means the code does what Sonar describes. "Hotspot" means the rule asks for a review, not necessarily a code change.

### Security

| ID | Location | Rule summary | Verified cause | Proposed fix | Regression risk | Tests |
|---|---|---|---|---|---|---|
| S1 | client/src/api/token.ts:13 | Browser storage poisoning via unsanitized input | saveToken writes the raw value from TokenForm (user typed) into sessionStorage with no check | Trim and validate the value against the API key format from api.config.ts before storing; reject with a clear error | Low. Valid keys still work. Malformed keys are refused earlier | Unit test: accepts a valid key, rejects empty, whitespace, control characters, over-length |
| S2 | src/services/syntax-check.service.ts:136-137 | Publicly writable directories (TEMP, TMP) | Child process env passes the system TEMP and TMP directories | Test removing TEMP and TMP; if node --check still runs on Windows, remove them. If a tool needs them, point them to a per-run private directory the app creates and deletes | Medium on Windows. Needs a run to confirm | Existing syntax-check tests plus repair-validation integration |
| S3 | src/services/test-runner.service.ts:44-45 | Same rule | Same pattern as S2 | Same decision as S2. Consider reusing one shared env builder instead of a copy | Medium | test-runner tests; repair demo |
| S4 | src/validators/shared.ts:56, 58 | Same rule | Shared allowlist (the env builder used by validators) includes TEMP and TMP | Same decision as S2 applied in one place | Medium, affects all validators | validator tests; quality-gate tests |
| S5 | .github/workflows/ci.yml:18 | Lifecycle scripts run on install (--ignore-scripts) | Plain npm ci | Add --ignore-scripts. First confirm locally with a clean copy that typecheck, build and tests still pass | Low to medium: a package that needs a postinstall step would break | Local clean-copy install, typecheck, build, test:unit |
| S6 | .github/workflows/ci.yml:27 | Same rule | Client npm ci | Add --ignore-scripts; same check against client build | Low to medium | client tsc and build |
| S7 | .github/workflows/ci.yml:28 | npx can install and run packages on demand | npx tsc without --no-install | npx --no-install tsc --noEmit (fails rather than downloading) | Low. Same result when tsc is installed | Run the CI command locally |
| S8 | .github/workflows/ci.yml:28 | Define exact package version | Same line; npx has no version | Same fix as S7. Also consider a typecheck script in client/package.json | Low | Same as S7 |
| S9 | ci.yml:23 (not in export) | Same npx pattern as S7 | npx tsx scripts/secret-scan.ts | Replace with npx --no-install tsx, or npm run script. Flag this to Sonar as a likely next finding | Low | Run the step locally |
| S10 | Dockerfile.api:5, 16 | Lifecycle scripts run on install | npm ci, npm ci --omit=dev | --ignore-scripts on both. Docker build not run on this machine. | Low to medium | Clean-copy install and build locally; Docker build when available |
| S11 | Dockerfile.worker:7, 21 | Same rule | Same pattern | Same fix | Same | Same |
| S12 | client/Dockerfile:5 | Same rule | npm ci | Same fix | Same | client build |

### Reliability

| ID | Location | Rule summary | Verified cause | Proposed fix | Regression risk | Tests |
|---|---|---|---|---|---|---|
| R1 | src/integrations/github/github.port.ts:126 | Provide a compare function for sort | Default sort on repository names | Add an explicit code-unit comparator. Sonar's wording suggests localeCompare, but localeCompare is locale-dependent and can reorder results between machines | None: a code-unit comparator gives the same order as the default sort | Existing github.port tests; add an ordering test |
| R2 | src/services/workspace.service.ts:110 | Same rule | Default sort on file paths used by the patch allowlist | Same comparator | None | Existing workspace tests |
| R3 | src/observability/otlp.ts:31 | Super-linear regex | /\/+$/ on the endpoint. Backtracks on long runs of slashes | Replace with a loop that trims trailing slashes | None for valid input | Unit tests on endpoints with 0, 1 and many trailing slashes |
| R4 | src/server.ts:191 | Promise not awaited, returned, caught or marked void | Shutdown chain drain.finally(...) runs without await. A rejection from worker.stop() would be unhandled | Make the shutdown handler async and await each step with catch, then process.exit(0). Exit code stays 0 | Low | Shutdown test with a stop that rejects |
| R5 | src/services/retry.service.ts:178 | Super-linear regex | /[ \t]+$/ per line in model output (untrusted) | Replace with a loop that removes trailing spaces and tabs | None | Unit test: trailing space and tab removed; other whitespace kept |
| R6 | src/services/sonar-analysis.service.ts:161 | Super-linear regex | /\/+$/ on the host URL | Same as R3 | None | Unit test |
| R7 | src/services/source-discovery.service.ts:41 | Super-linear regex | LOCATION_PATTERN with lazy quantifiers and repeated colon-digit suffix on test logs. Input is bounded to 16 KB head and tail, so the risk is bounded but real | Narrow the path class so it excludes ':' after the drive letter. Windows drive paths and file:/// URLs must still parse. Verify with the existing source-discovery fixtures | Medium: path parsing changes | Existing source-discovery tests; add Windows drive, file URL, and long-line cases |
| R8 | src/services/source-discovery.service.ts:45 | Super-linear regex | \s*\(?\s* has two adjacent \s* groups, so long whitespace runs backtrack | Rewrite as \s*(?:\(\s*)?. Same set of matches | None | Existing tests |
| R9 | src/services/source-discovery.service.ts:48 | Group operator precedence | Top-level alternation without grouping | Wrap alternatives explicitly with (?:...). Same matches | None | Existing tests |
| R10 | src/utils/diagnosis.parser.ts:37 | Super-linear regex | /\s*```$/ on model output | Trim the end, then remove a trailing ``` if present. Same result after the existing trim | None | Parser unit tests, including whitespace before the fence |
| R11 | src/utils/repair.parser.ts:19 | Same as R10 | Same | Same | None | Same |
| R12 | src/utils/failure.parser.ts:125 | Super-linear regex | Lazy capture with optional suffix and end anchor | Simplify to a single capture and trim in code | Low | Existing failure parser fixture |
| R13 | src/utils/failure.parser.ts:133, 137 | Super-linear regex | /^\s*expected:\s*(.+?),?\s*$/m. Trailing whitespace makes it quadratic | Capture the rest of the line, then trim and strip a trailing comma in code | Low | Fixture with expected and actual values, trailing spaces and commas |
| R14 | src/validators/regression-test.validator.ts:24 | Super-linear regex | /^\s*ok \d+ - (.+?)\s*$/ on TAP output | Capture the rest of the line, trim in code | Low | Existing validator tests |
| R15 | src/validators/regression-test.validator.ts:28 | Super-linear regex | \s+#\s*(skip|todo) with a leading run of spaces | \s#\s* (the last space before # is enough) | None | Existing tests with skip and todo |
| R16 | src/validators/regression-test.validator.ts:33 | Same | /\s+#\s.*$/ | \s#\s.*$; output is trimmed afterward, so the result is the same | None | Existing tests |
| R17 | src/validators/test-identity.validator.ts:24 | Super-linear regex | Same shape as R14 | Same fix | Low | Existing tests |

Every regex rewrite (R3, R5 to R17) changes the implementation but not the intended matches. Each one gets a test with the original input and the expected output, written before the change.

## 3. Phase plan

| Phase | Work | Status |
|---|---|---|
| 1 | Inventory, verify each finding in code, document | Done for the 34 findings in the export |
| 2 | Security fixes S1 to S12 | Done in code; tests pass; SonarQube rescan not run |
| 3 | Reliability fixes R1 to R17 | Done in code; tests pass; SonarQube rescan not run |
| 4 | Maintainability: 14 issues | Not addressed: not in the export |
| 5 | Coverage: LCOV output and tests for new code | Not done: no coverage tool wired into CI yet |
| 6 | CI: Sonar job with quality-gate wait | Not connected: needs SONAR_HOST_URL, project key and token |
| 7 | Regression: tests, typecheck, build, API contracts, rescan | Tests, typecheck, build and client checks pass; rescan not run |
| 8 | SONARQUBE_REMEDIATION_REPORT.md | Written |
## 4. Decisions (applied)

D1. Token storage (S1). Applied: validation only, sessionStorage kept. Validation only is the minimal fix. sessionStorage stays readable by any script on the page, so an XSS bug would still expose the key. Moving the token to memory-only storage fixes that but means users re-enter the key after a page reload. Choose one. Default: validation only.

D2. TEMP and TMP (S2 to S4). Applied: removed from child environments. Removing them is the cleanest. A per-run private directory is the safer fallback if a tool needs them. On Windows, file permissions cannot be enforced the same way as on Linux, so the Sonar hotspot may stay open after either change. Choose one. Default: remove, then test. Fall back to a per-run directory only if a test fails.

Still needed for a rescan: the Sonar host, project key and token as environment variables.

## 5. Security notes

- The Mongo and Redis passwords were pasted into this chat earlier. Rotate both after the submission.
- .env stays git-ignored. Do not commit it.
- The workflow actions in ci.yml are pinned to version tags (for example actions/checkout@v4), not commit SHAs. Sonar does not flag this, but it is a supply-chain risk. Pin them to SHAs in a later phase.

## 6. Verified clean

- API key check: SHA-256 digest, timingSafeEqual over fixed-length digests (src/api/middleware/auth.ts).
- Webhook signature: HMAC-SHA256, timingSafeEqual (src/integrations/github/webhook-verifier.ts).
- Child processes: shell disabled (src/utils/process.util.ts).
- Startup errors name variables, not values (src/server.ts).