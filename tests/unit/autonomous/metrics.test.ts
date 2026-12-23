import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { failureFingerprint } from "../../../src/autonomous/fingerprint.js";
import { computeRunMetrics } from "../../../src/autonomous/metrics.js";
import { readRunLog, RunLog, type JsonObject, type RunEventType } from "../../../src/autonomous/run-log.js";

type Append = (type: RunEventType, data: JsonObject) => void;

// Writes events through the real RunLog and reads them back, so the tests use the same
// on-disk format the runner produces.
function buildLog(writeEvents: (append: Append) => void): ReturnType<typeof readRunLog> {
    const dir = mkdtempSync(join(tmpdir(), "autonomous-metrics-"));

    try {
        const path = join(dir, "run.jsonl");
        const log = new RunLog(path, "run-20261223T120000Z-aaaaaaaa", 0, () => Date.UTC(2026, 11, 23, 12, 0, 0));

        writeEvents((type, data) => {
            log.append(type, data);
        });

        return readRunLog(path);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}
describe("computeRunMetrics", () => {

    it("counts decisions, model calls, files, repairs and tests from the log", () => {
        const parsed = buildLog(append => {
            append("run_start", { hours: 6 });
            append("test_result", { phase: "baseline", failed: 1 });
            append("failure_detected", { fingerprint: "f1" });
            append("model_request", { kind: "diagnosis", ok: true });
            append("model_request", { kind: "repair", ok: true });
            append("file_modified", { path: "src/calculator.js" });
            append("file_modified", { path: "src/calculator.js" });
            append("repair_attempt", { status: "awaiting_human_approval" });
            append("retry_scheduled", { attempt: 1 });
            append("repair_attempt", { status: "escalated" });
            append("cycle", { n: 1, outcome: "job", activeMs: 4000 });
            append("cycle", { n: 2, outcome: "no_failure", activeMs: 500 });
            append("human_intervention", { kind: "stop" });
            append("run_end", { reason: "duration_reached" });
        });

        const m = computeRunMetrics(parsed.events);

        assert.equal(m.failuresDetected, 1);
        assert.equal(m.modelRequests, 2);
        assert.deepEqual(m.modelRequestsByKind, { diagnosis: 1, repair: 1 });
        assert.equal(m.filesModified, 1);
        assert.equal(m.repairsAttempted, 2);
        assert.equal(m.repairsSuccessful, 1);
        assert.equal(m.repairsUnsuccessful, 1);
        assert.equal(m.retryAttempts, 1);
        assert.equal(m.testRuns, 1);
        assert.equal(m.humanInterventions, 1);
        assert.equal(m.cycles, 2);
        assert.equal(m.idleCycles, 1);
        assert.equal(m.activeMs, 4500);
        assert.equal(m.endReason, "duration_reached");
        assert.equal(m.segments, 1);
        assert.equal(m.agentDecisions, 4);
    });

    it("separates active time from idle time and reports the largest gap", () => {
        const parsed = buildLog(append => {
            append("run_start", {});
            append("cycle", { n: 1, outcome: "no_failure", activeMs: 2000 });
        });

        const m = computeRunMetrics(parsed.events);

        assert.equal(m.activeMs, 2000);
        assert.equal(m.wallClockMs, 0);
        assert.equal(m.idleMs, 0);
        assert.equal(m.endReason, null, "no run_end means the run did not end cleanly");
    });

    it("returns zeros for an empty log", () => {
        const m = computeRunMetrics([]);

        assert.equal(m.cycles, 0);
        assert.equal(m.startedAt, null);
        assert.equal(m.wallClockMs, 0);
    });
});

describe("failureFingerprint", () => {

    const files = [
        { path: "src/calculator.js", content: "return a - b;" },
        { path: "tests/calculator.test.js", content: "assert(add(1,1)===2)" }
    ];

    it("is the same for the same files and failing tests in any order", () => {
        const a = failureFingerprint({ files, failedTests: ["adds", "subtracts"] });
        const b = failureFingerprint({ files: [...files].reverse(), failedTests: ["subtracts", "adds"] });

        assert.equal(a, b);
    });

    it("changes when a file changes", () => {
        const before = failureFingerprint({ files, failedTests: ["adds"] });
        const after = failureFingerprint({
            files: [{ path: files[0]!.path, content: "return a + b;" }, files[1]!],
            failedTests: ["adds"]
        });

        assert.notEqual(before, after);
    });

    it("changes when the failing test set changes", () => {
        assert.notEqual(
            failureFingerprint({ files, failedTests: ["adds"] }),
            failureFingerprint({ files, failedTests: ["adds", "subtracts"] })
        );
    });
});