import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Checkpoint } from "../../../src/autonomous/checkpoint.js";
import type { FingerprintFile } from "../../../src/autonomous/fingerprint.js";
import { BUDGET_REASON_PREFIX, RunState, runAutonomous, type BaselineOutcome, type JobOutcome, type RunnerDeps, type RunnerOptions } from "../../../src/autonomous/runner.js";
import type { JsonObject, RunEventType } from "../../../src/autonomous/run-log.js";

const T0 = Date.UTC(2026, 11, 23, 12, 0, 0);
const HOUR = 3_600_000;

interface Recorded { type: RunEventType; data: JsonObject; atMs: number }

// A fake clock: sleep advances it instantly, so no test waits in real time.
function harness(options: {
    baseline: (call: number) => BaselineOutcome;
    job?: (jobId: string, call: number) => JobOutcome;
    files?: () => FingerprintFile[];
    durationMs?: number;
    maxRepairsPerRun?: number;
    maxAttempts?: number;
    initialState?: RunState;
    abortAfterSleeps?: number;
}) {
    let now = T0;
    let baselineCalls = 0;
    let jobCalls = 0;
    let sleeps = 0;
    const events: Recorded[] = [];
    const checkpoints: Checkpoint[] = [];
    const controller = new AbortController();
    let seq = 0;

    const deps: RunnerDeps = {
        log: {
            get lastSeq() { return seq; },
            append(type, data) {
                seq += 1;
                events.push({ type, data, atMs: now });
                return undefined;
            }
        },
        clock: () => now,
        sleep: async (ms, signal) => {
            sleeps += 1;
            if (options.abortAfterSleeps !== undefined && sleeps >= options.abortAfterSleeps) {
                controller.abort();
            }
            if (!signal.aborted) {
                now += ms;
            }
        },
        random: () => 0.5,
        runBaseline: async () => {
            baselineCalls += 1;
            return options.baseline(baselineCalls);
        },
        fingerprintFiles: async () => (options.files ? options.files() : [{ path: "src/calculator.js", content: "a - b" }]),
        runRepairJob: async (jobId) => {
            jobCalls += 1;
            return options.job ? options.job(jobId, jobCalls) : { status: "awaiting_human_approval", reason: null };
        },
        newJobId: () => `job-${jobCalls + 1}`,
        saveCheckpoint: cp => { checkpoints.push(cp); }
    };

    const runnerOptions: RunnerOptions = {
        durationMs: options.durationMs ?? 6 * HOUR,
        cycleMs: 60_000,
        heartbeatMs: 300_000,
        maxRepairsPerRun: options.maxRepairsPerRun ?? 5,
        retry: { maxAttempts: options.maxAttempts ?? 3, maxModelRequests: 10, maxExecutions: 10, jobDeadlineMs: 600_000, backoffBaseMs: 1000, backoffMaxMs: 30_000 },
        repository: "calculator-demo"
    };

    const state = options.initialState ?? new RunState("run-20261223T120000Z-aaaaaaaa", T0, 20);

    return {
        run: (fresh = true) => runAutonomous(runnerOptions, deps, state, controller.signal, fresh),
        events,
        checkpoints,
        state,
        get jobCalls() { return jobCalls; },
        get baselineCalls() { return baselineCalls; },
        get now() { return now; }
    };
}

const passing: BaselineOutcome = { success: true, failedTests: [], total: 5, passed: 5, failed: 0 };
const failing: BaselineOutcome = { success: false, failedTests: ["should add two numbers"], total: 5, passed: 4, failed: 1 };
const types = (events: Recorded[]): RunEventType[] => events.map(event => event.type);

describe("autonomous runner", () => {

    it("runs idle cycles on a passing repository and ends at the deadline", async () => {
        const h = harness({ baseline: () => passing, durationMs: HOUR });

        const end = await h.run();

        assert.equal(end.reason, "duration_reached");
        assert.equal(h.jobCalls, 0, "a passing repository never starts a repair");
        assert.ok(types(h.events).includes("heartbeat"));
        assert.equal(h.events.at(-1)?.type, "run_end");
        assert.equal(h.events.at(-1)?.data.reason, "duration_reached");
        assert.ok(h.now - T0 >= HOUR, "the simulated clock reached the window");
    });

    it("repairs a failure once, then records the repeat as already handled", async () => {
        const h = harness({ baseline: () => failing, durationMs: 5 * 60_000 });

        await h.run();

        assert.equal(h.jobCalls, 1, "the same failure is not repaired twice");
        const outcomes = h.events.filter(event => event.type === "cycle").map(event => event.data.outcome);
        assert.ok(outcomes.includes("job"));
        assert.ok(outcomes.includes("already_handled"));
    });

    it("retries a transient provider failure with backoff, then stops at a terminal status", async () => {
        const h = harness({
            baseline: () => failing,
            durationMs: 60_000,
            job: (_id, call) => call === 1
                ? { status: "failed", reason: "Gemini stream ended before a finish_reason" }
                : { status: "awaiting_human_approval", reason: null }
        });

        await h.run();

        assert.equal(h.jobCalls, 2);
        const retry = h.events.find(event => event.type === "retry_scheduled");
        assert.ok(retry, "a retry is recorded");
        assert.equal(retry?.data.attempt, 1);
        assert.equal(typeof retry?.data.delayMs, "number");
    });

    it("does not retry a non-transient failure", async () => {
        const h = harness({
            baseline: () => failing,
            durationMs: 60_000,
            job: () => ({ status: "failed", reason: "Repair violated the execution allowlist" })
        });

        await h.run();

        assert.equal(h.jobCalls, 1);
        assert.equal(h.events.some(event => event.type === "retry_scheduled"), false);
    });

    it("bounds retries so a permanently failing provider cannot loop forever", async () => {
        const h = harness({
            baseline: () => failing,
            durationMs: 60_000,
            maxAttempts: 3,
            job: () => ({ status: "failed", reason: "request timed out" })
        });

        await h.run();

        assert.equal(h.jobCalls, 3, "stops at maxAttempts");
    });

    it("defers a job when the model budget is used up and does not mark it done", async () => {
        const h = harness({
            baseline: () => failing,
            durationMs: 60_000,
            job: () => ({ status: "failed", reason: `${BUDGET_REASON_PREFIX} reached: 20 requests per hour` })
        });

        const end = await h.run();

        assert.equal(end.reason, "duration_reached");
        assert.equal(h.state.completed.size, 0, "a deferred failure is not treated as handled");
        assert.equal(h.state.repairsStarted, 0, "a deferred job does not use the repair budget");
        assert.ok(h.events.some(event => event.type === "budget_exhausted" && event.data.kind === "model_requests_per_hour"));
    });

    it("stops starting repairs after maxRepairsPerRun distinct failures", async () => {
        let version = 0;
        const h = harness({
            baseline: () => failing,
            durationMs: 5 * 60_000,
            maxRepairsPerRun: 1,
            files: () => [{ path: "src/calculator.js", content: `version ${version += 1}` }]
        });

        await h.run();

        assert.equal(h.jobCalls, 1);
        assert.ok(h.events.some(event => event.type === "budget_exhausted" && event.data.kind === "repairs"));
    });

    it("treats a changed file as a new failure", async () => {
        let version = 0;
        const h = harness({
            baseline: () => failing,
            durationMs: 3 * 60_000,
            maxRepairsPerRun: 5,
            files: () => [{ path: "src/calculator.js", content: `version ${version += 1}` }]
        });

        await h.run();

        assert.ok(h.jobCalls >= 2, "each distinct code state is handled once");
    });

    it("logs a baseline error and keeps running on the next cycle", async () => {
        const h = harness({
            baseline: call => {
                if (call === 1) {
                    throw new Error("test runner crashed");
                }

                return passing;
            },
            durationMs: 3 * 60_000
        });

        const end = await h.run();

        assert.equal(end.reason, "duration_reached");
        assert.ok(h.events.some(event => event.type === "cycle" && event.data.outcome === "error"));
    });

    it("stops cleanly on a signal and writes shutdown and run_end", async () => {
        const h = harness({ baseline: () => passing, durationMs: 10 * HOUR, abortAfterSleeps: 2 });

        const end = await h.run();

        assert.equal(end.reason, "signal");
        assert.ok(types(h.events).includes("shutdown"));
        assert.equal(h.events.at(-1)?.data.reason, "signal");
    });

    it("resumes from a checkpoint without repeating a completed repair", async () => {
        const first = harness({ baseline: () => failing, durationMs: 60_000 });
        await first.run();
        const checkpoint = first.checkpoints.at(-1);
        assert.ok(checkpoint, "a checkpoint was written");

        const restored = new RunState(checkpoint.runId, checkpoint.originalStartMs, 20, {
            completedFingerprints: checkpoint.completedFingerprints,
            repairsStarted: checkpoint.repairsStarted,
            modelRequestTimesMs: checkpoint.modelRequestTimesMs
        });
        const second = harness({ baseline: () => failing, durationMs: 120_000, initialState: restored });

        await second.run(false);

        assert.equal(second.jobCalls, 0, "the fingerprint is already completed");
        assert.equal(second.events[0]?.type, "run_resume");
    });

    it("writes a heartbeat while one long cycle is still running", (t) => {
        t.mock.timers.enable({ apis: ["setInterval"] });

        const h = harness({
            baseline: () => failing,
            durationMs: 60_000,
            job: () => {
                // The repair is still running when the heartbeat interval elapses.
                t.mock.timers.tick(300_000);

                return { status: "awaiting_human_approval", reason: null };
            }
        });

        return h.run().then(() => {
            assert.ok(h.events.some(event => event.type === "heartbeat"), "a heartbeat was written during the long cycle");
        });
    });
    it("keeps the model budget as a rolling one-hour window", () => {
        const state = new RunState("run-20261223T120000Z-aaaaaaaa", T0, 2);

        state.reserveModelRequest(T0);
        state.reserveModelRequest(T0 + 1000);
        assert.throws(() => state.reserveModelRequest(T0 + 2000), /model request budget/);
        state.reserveModelRequest(T0 + HOUR + 1000);
    });
});