import { randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import { createRealWorkflowDeps } from "../composition/real-deps.js";
import type { RetryConfig } from "../types/retry.types.js";
import { runTests } from "../services/test-runner.service.js";
import { listWorkspaceFiles } from "../services/workspace.service.js";
import { extractFailedTests } from "../utils/failure.parser.js";
import { runRepairWorkflow, type WorkflowDeps } from "../workflows/repair.workflow.js";

import type { FingerprintFile } from "./fingerprint.js";
import type { JobOutcome, BaselineOutcome, EventSink, RunState } from "./runner.js";

// The only repository the autonomous agent works on. Same root as the repair CLI.
export const DEMO_ROOT = resolve(process.cwd(), "demo-repository");
export const REPOSITORY_NAME = "calculator-demo";

const MAX_FINGERPRINT_FILE_BYTES = 100 * 1024;
const FINGERPRINT_PATTERN = /^(src|tests)\/.*\.(js|ts|json)$/;

// Wraps the existing workflow dependencies and records each model call, tool call, file
// change and validation as an event. The behaviour of every step is unchanged.
export function instrumentWorkflowDeps(
    base: WorkflowDeps,
    log: EventSink,
    state: RunState,
    clock: () => number
): WorkflowDeps {
    return {
        ...base,

        diagnose: async context => {
            state.reserveModelRequest(clock());
            const started = clock();

            try {
                const result = await base.diagnose(context);

                log.append("model_request", { kind: "diagnosis", ok: true, durationMs: clock() - started });

                return result;
            } catch (error) {
                log.append("model_request", {
                    kind: "diagnosis",
                    ok: false,
                    durationMs: clock() - started,
                    reason: error instanceof Error ? error.message : String(error)
                });

                throw error;
            }
        },

        generate: async (context, diagnosis, feedback) => {
            state.reserveModelRequest(clock());
            const started = clock();

            try {
                const result = await base.generate(context, diagnosis, feedback);

                log.append("model_request", { kind: "repair", ok: result.success, durationMs: clock() - started, feedbackItems: feedback.length });

                return result;
            } catch (error) {
                log.append("model_request", {
                    kind: "repair",
                    ok: false,
                    durationMs: clock() - started,
                    reason: error instanceof Error ? error.message : String(error)
                });

                throw error;
            }
        },

        applyRepair: async (workspace, proposal, context) => {
            const result = await base.applyRepair(workspace, proposal, context);

            log.append("tool_call", { tool: "apply_patch", ok: result.success });

            for (const change of result.appliedChanges) {
                log.append("file_modified", {
                    path: change.path,
                    originalHash: change.originalHash,
                    updatedHash: change.updatedHash
                });
            }

            return result;
        },

        validate: async (workspace, context, patch, baseline) => {
            const result = await base.validate(workspace, context, patch, baseline);

            log.append("tool_call", { tool: "validate", ok: result.success });
            log.append("validation", {
                validationId: result.validationId,
                status: result.status,
                success: result.success,
                passedBefore: result.before.passedTests,
                failedBefore: result.before.failedTests,
                passedAfter: result.after?.passedTests ?? null,
                failedAfter: result.after?.failedTests ?? null,
                requiresHumanApproval: result.requiresHumanApproval
            });

            return result;
        }
    };
}

// Runs the repository's own test suite locally. No model is involved.
export async function runBaselineTests(): Promise<BaselineOutcome> {
    const result = await runTests({ timeoutMs: 30_000 });

    const failedTests = result.success
        ? []
        : extractFailedTests(`${result.stdout}\n${result.stderr}`).map(test => test.name);

    return {
        success: result.success,
        failedTests,
        total: result.totalTests,
        passed: result.passedTests,
        failed: result.failedTests
    };
}

// Source and test files of the repository, read as text. A change to any of them gives a
// new fingerprint, so an edited repository is handled again.
export async function readFingerprintFiles(): Promise<FingerprintFile[]> {
    const paths = (await listWorkspaceFiles(DEMO_ROOT)).filter(path => FINGERPRINT_PATTERN.test(path));

    return paths.map(path => {
        const full = join(DEMO_ROOT, path);

        if (statSync(full).size > MAX_FINGERPRINT_FILE_BYTES) {
            throw new Error(`Fingerprint file is larger than 100 KB: ${path}`);
        }

        return { path, content: readFileSync(full, "utf8") };
    });
}

export function createSleep(): (ms: number, signal: AbortSignal) => Promise<void> {

    return (ms, signal) => new Promise<void>(resolveSleep => {
        if (signal.aborted) {
            resolveSleep();

            return;
        }

        const timer = setTimeout(resolveSleep, ms);

        signal.addEventListener("abort", () => {
            clearTimeout(timer);
            resolveSleep();
        }, { once: true });
    });
}

export function createRepairJobRunner(
    retry: RetryConfig,
    log: EventSink,
    state: RunState,
    clock: () => number
): (jobId: string, signal: AbortSignal) => Promise<JobOutcome> {
    const deps = instrumentWorkflowDeps(createRealWorkflowDeps(), log, state, clock);

    return async (jobId, signal) => {
        const result = await runRepairWorkflow(
            { jobId, repository: REPOSITORY_NAME, config: retry, signal },
            deps
        );

        return { status: result.status, reason: result.reason };
    };
}

export function newJobId(): string {

    return randomUUID();
}