# Decisions

Records of decisions that change how the pipeline behaves. The full D1 to D12 set from the plan is added by FEAT-006.

## FEAT-004-01: Policy gate runs after diagnosis

Status: accepted (FEAT-004, plan item 10.1 amended).

Context: The workflow order in plan item 10.1 ran the repair policy before diagnosis. The failure collector labels the calculator failure `test_failure`, and `FAILURE_POLICY` maps `test_failure` to `escalate`. The policy therefore stopped the run before Omega could name the root cause. Section 12 of `promt.txt` lists a logical bug as a repair target.

Decision: The state order is `baseline -> collect -> diagnose -> policy -> repair_loop -> report`. The policy gate uses Omega's `diagnosis.category` and `diagnosis.riskLevel` through `evaluateFailurePolicy`. `FAILURE_POLICY` is unchanged. The collector's category no longer decides whether a repair runs.

Consequence: Each failure now gets one Gemini diagnosis call before the policy can stop it. Failures that the policy stops would not have reached a diagnosis call under the old order.

## FEAT-002-01: Non-transient generator errors are policy stops

Status: accepted. A provider error that is not transient (an unknown failure, or an empty Tirion response) is classified as `policy` and is not retried. Only a null exit code (timeout or kill) or rate-limit text is transient. This fails closed.

## FEAT-002-02: Which rejections are retried

Status: accepted. Allowlist gate rejections, integrity checks and correlation checks are policy stops. Syntax failures, failing tests and timeouts are retried, with the reason passed to the next generation as feedback.

## FEAT-002-03: AttemptRecord.diagnosisId source

Status: accepted. `AttemptRecord.diagnosisId` comes from `RepairJob.diagnosisId`, because the `Diagnosis` type has no ID field.

## FEAT-003-01: syntax_error diagnoses may reach repair generation

Status: accepted. `repair.service.ts` lets `syntax_error` diagnoses through, as the section 12 category table requires. The plan said to keep `logical_bug` as the only target. The allowlist gate still limits what can execute.

## FEAT-003-02: assertion_failure renamed to test_failure

Status: accepted. The Node.js test runner reports a failed test, so the category is `test_failure`. Tests were updated to the new value and no assertion was removed.

## FEAT-003-03: eslint runs its JS entry file

Status: accepted. The validator runs `node_modules/eslint/bin/eslint.js`, because the `.bin` shim cannot be spawned without a shell on Windows.

## FEAT-003-04: build and dependency-scan run npm's CLI through Node

Status: accepted. For the same Windows spawn reason, these validators run npm's CLI script with the current Node binary. The CLI is found through `npm_execpath` or the Node install directory.

## FEAT-003-05: patch-limits compares lines by position

Status: accepted, known limitation. An inserted line shifts later lines, so the changed-line percentage can be overcounted.

## FEAT-005-01: Webhook route uses the GitHub signature, not an API key

Status: accepted. GitHub does not send an API key. The route verifies `X-Hub-Signature-256` instead.

## FEAT-005-02: DATA_STORE=mongo is refused at startup

Status: accepted. The Mongo adapter is not wired and no server exists, so startup fails with a BLOCKED message rather than silently using memory.

## FEAT-005-03: Validated patch hash

Status: accepted. The hash is SHA-256 over the bytes of `validated.patch` in the report directory. The approver reads it from `GET /api/jobs/:jobId/report` and sends it as `validatedPatchSha256`. A mismatch returns 409.

## FEAT-004-02: OTLP export is blocked

Status: accepted. No collector and no exporter package exist. Spans are created but not exported.

## FEAT-004-03: @opentelemetry/api pinned to ~1.9.1

Status: accepted. `@opentelemetry/sdk-trace-base` 2.x requires an API version below 1.10.
