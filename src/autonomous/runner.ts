import { backoffDelayMs } from "../services/retry.service.js";
import type { RetryConfig } from "../types/retry.types.js";

import type { Checkpoint } from "./checkpoint.js";
import type { FingerprintFile } from "./fingerprint.js";
import { failureFingerprint } from "./fingerprint.js";
import type { JsonObject, RunEventType } from "./run-log.js";

// Final statuses of the existing repair workflow that end a job. A validated repair waits
// for a person, so it is terminal for the agent too.
export const TERMINAL_JOB_STATUSES: readonly string[] = [
    "awaiting_human_approval",
    "manual_review_required",
    "escalated"
];

// Failure text that means the provider or network is temporarily unavailable. Only these
// are retried. Every other failure is final, so a broken repair is not retried forever.
const TRANSIENT_PATTERN = /timed out|timeout|stream ended|ECONNRESET|ETIMEDOUT|ECONNREFUSED|\b429\b|\b503\b|rate limit|temporarily unavailable/i;

export function isTransientFailure(reason: string | null): boolean {

    return reason !== null && TRANSIENT_PATTERN.test(reason);
}

export const BUDGET_REASON_PREFIX = "model request budget";

export class ModelBudgetError extends Error {
    constructor(limit: number) {
        super(`${BUDGET_REASON_PREFIX} reached: ${limit} requests per hour`);
    }
}

const HOUR_MS = 60 * 60 * 1000;

// State that survives a restart. Written to the checkpoint after every cycle.
export class RunState {
    readonly completed: Set<string>;
    repairsStarted: number;
    cycles: number;
    activeMs: number;
    private modelTimesMs: number[];

    constructor(
        readonly runId: string,
        readonly originalStartMs: number,
        private readonly maxModelRequestsPerHour: number,
        init: Partial<Pick<Checkpoint, "completedFingerprints" | "repairsStarted" | "modelRequestTimesMs" | "cycles" | "activeMs">> = {}
    ) {
        this.completed = new Set(init.completedFingerprints ?? []);
        this.repairsStarted = init.repairsStarted ?? 0;
        this.modelTimesMs = [...(init.modelRequestTimesMs ?? [])];
        this.cycles = init.cycles ?? 0;
        this.activeMs = init.activeMs ?? 0;
    }

    // Counts a model request against the rolling one-hour budget. Throws before the request
    // is sent when the budget is used up.
    reserveModelRequest(nowMs: number): void {
        this.modelTimesMs = this.modelTimesMs.filter(time => nowMs - time < HOUR_MS);

        if (this.modelTimesMs.length >= this.maxModelRequestsPerHour) {
            throw new ModelBudgetError(this.maxModelRequestsPerHour);
        }

        this.modelTimesMs.push(nowMs);
    }

    toCheckpoint(lastSeq: number, nowIso: string): Checkpoint {

        return {
            version: 1,
            runId: this.runId,
            originalStartMs: this.originalStartMs,
            lastSeq,
            completedFingerprints: [...this.completed].sort(),
            repairsStarted: this.repairsStarted,
            cycles: this.cycles,
            activeMs: this.activeMs,
            modelRequestTimesMs: [...this.modelTimesMs],
            updatedAt: nowIso
        };
    }
}

export interface EventSink {
    readonly lastSeq: number;
    append(type: RunEventType, data: JsonObject): unknown;
}

export interface BaselineOutcome {
    success: boolean;
    failedTests: string[];
    total: number | null;
    passed: number | null;
    failed: number | null;
}

export interface JobOutcome {
    status: string;
    reason: string | null;
}

export interface RunnerOptions {
    // Length of the run window, measured from the first segment's start.
    durationMs: number;
    // Poll interval between cycles. Idle waiting, not padding.
    cycleMs: number;
    heartbeatMs: number;
    maxRepairsPerRun: number;
    retry: RetryConfig;
    repository: string;
}

export interface RunnerDeps {
    log: EventSink;
    clock: () => number;
    // Resolves after ms, or as soon as the signal aborts.
    sleep: (ms: number, signal: AbortSignal) => Promise<void>;
    random: () => number;
    runBaseline: () => Promise<BaselineOutcome>;
    fingerprintFiles: () => Promise<FingerprintFile[]>;
    runRepairJob: (jobId: string, signal: AbortSignal) => Promise<JobOutcome>;
    newJobId: () => string;
    saveCheckpoint: (checkpoint: Checkpoint) => void;
}

export type CycleOutcome =
    | "no_failure"
    | "already_handled"
    | "budget_exhausted"
    | "job"
    | "deferred"
    | "interrupted";

export type RunEndReason = "duration_reached" | "signal" | "error";

export interface RunEndSummary {
    reason: RunEndReason;
    cycles: number;
    repairsStarted: number;
}

async function runCycle(
    options: RunnerOptions,
    deps: RunnerDeps,
    state: RunState,
    signal: AbortSignal
): Promise<CycleOutcome> {
    const baseline = await deps.runBaseline();

    deps.log.append("test_result", {
        phase: "baseline",
        success: baseline.success,
        total: baseline.total,
        passed: baseline.passed,
        failed: baseline.failed
    });

    if (baseline.success) {

        return "no_failure";
    }

    const files = await deps.fingerprintFiles();
    const fingerprint = failureFingerprint({ files, failedTests: baseline.failedTests });

    deps.log.append("failure_detected", {
        fingerprint,
        failedTests: baseline.failedTests.slice(0, 10),
        failedCount: baseline.failedTests.length,
        repository: options.repository
    });

    if (state.completed.has(fingerprint)) {

        return "already_handled";
    }

    if (state.repairsStarted >= options.maxRepairsPerRun) {
        deps.log.append("budget_exhausted", { kind: "repairs", limit: options.maxRepairsPerRun });

        return "budget_exhausted";
    }

    state.repairsStarted += 1;

    const maxAttempts = Math.max(1, options.retry.maxAttempts);

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {

        if (signal.aborted) {
            state.repairsStarted -= 1;

            return "interrupted";
        }

        const jobId = deps.newJobId();
        let outcome: JobOutcome;

        try {
            outcome = await deps.runRepairJob(jobId, signal);
        } catch (error) {
            outcome = { status: "failed", reason: error instanceof Error ? error.message : String(error) };
        }

        deps.log.append("repair_attempt", {
            jobId,
            fingerprint,
            attempt,
            status: outcome.status,
            reason: outcome.reason
        });

        if (TERMINAL_JOB_STATUSES.includes(outcome.status)) {
            state.completed.add(fingerprint);

            return "job";
        }

        if (outcome.reason?.startsWith(BUDGET_REASON_PREFIX) === true) {
            // Deferred, not failed: the job did not run. It is retried after the window moves.
            state.repairsStarted -= 1;
            deps.log.append("budget_exhausted", { kind: "model_requests_per_hour", fingerprint });

            return "deferred";
        }

        if (outcome.status === "failed" && isTransientFailure(outcome.reason) && attempt < maxAttempts) {
            const delayMs = backoffDelayMs(attempt, deps.random, options.retry);

            deps.log.append("retry_scheduled", { jobId, fingerprint, attempt, delayMs, reason: outcome.reason });

            await deps.sleep(delayMs, signal);

            continue;
        }

        state.completed.add(fingerprint);

        return "job";
    }

    return "job";
}

export async function runAutonomous(
    options: RunnerOptions,
    deps: RunnerDeps,
    state: RunState,
    signal: AbortSignal,
    fresh: boolean
): Promise<RunEndSummary> {
    deps.log.append(fresh ? "run_start" : "run_resume", {
        runId: state.runId,
        durationMs: options.durationMs,
        cycleMs: options.cycleMs,
        heartbeatMs: options.heartbeatMs,
        maxRepairsPerRun: options.maxRepairsPerRun,
        maxAttempts: options.retry.maxAttempts,
        repository: options.repository,
        priorCycles: state.cycles
    });

    const deadline = state.originalStartMs + options.durationMs;
    let lastHeartbeat = deps.clock();
    let reason: RunEndReason = "duration_reached";

    const save = (): void => {
        deps.saveCheckpoint(state.toCheckpoint(deps.log.lastSeq, new Date(deps.clock()).toISOString()));
    };

    // Writes a heartbeat. Called between cycles and during long cycles, so a slow model call
    // is not mistaken for a stopped process.
    const beat = (): void => {
        const elapsedMs = deps.clock() - state.originalStartMs;

        deps.log.append("heartbeat", {
            elapsedMs,
            activeMs: state.activeMs,
            idleMs: Math.max(0, elapsedMs - state.activeMs),
            cycles: state.cycles,
            repairsStarted: state.repairsStarted
        });

        lastHeartbeat = deps.clock();
    };

    try {
        for (;;) {
            if (signal.aborted) {
                reason = "signal";
                break;
            }

            if (deps.clock() >= deadline) {
                reason = "duration_reached";
                break;
            }

            state.cycles += 1;
            const cycleStart = deps.clock();
            let outcome: CycleOutcome | "error";

            const timer = setInterval(beat, options.heartbeatMs);

            try {
                outcome = await runCycle(options, deps, state, signal);
            } catch (error) {
                outcome = "error";
                deps.log.append("cycle", {
                    n: state.cycles,
                    outcome,
                    activeMs: deps.clock() - cycleStart,
                    reason: error instanceof Error ? error.message : String(error)
                });
            } finally {
                clearInterval(timer);
            }

            const activeMs = deps.clock() - cycleStart;
            state.activeMs += activeMs;

            if (outcome !== "error") {
                deps.log.append("cycle", { n: state.cycles, outcome, activeMs });
            }

            if (deps.clock() - lastHeartbeat >= options.heartbeatMs) {
                beat();
            }

            save();

            const remaining = deadline - deps.clock();
            const waitMs = Math.min(options.cycleMs, remaining);

            if (waitMs > 0) {
                await deps.sleep(waitMs, signal);
            }
        }
    } catch (error) {
        reason = "error";
        deps.log.append("run_end", { reason, cycles: state.cycles, repairsStarted: state.repairsStarted, message: error instanceof Error ? error.message : String(error) });
        save();

        throw error;
    }

    if (reason === "signal") {
        deps.log.append("shutdown", { reason: "signal", cycles: state.cycles });
    }

    deps.log.append("run_end", { reason, cycles: state.cycles, repairsStarted: state.repairsStarted });
    save();

    return { reason, cycles: state.cycles, repairsStarted: state.repairsStarted };
}