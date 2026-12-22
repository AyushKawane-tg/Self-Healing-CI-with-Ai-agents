import assert from "node:assert/strict";

import {
    describe,
    it
} from "node:test";

import {
    summarizeAttempts
} from "../../src/observability/metrics.js";

import type {
    AttemptRecord,
    AttemptStatus
} from "../../src/types/retry.types.js";

function attempt(

    number: number,

    status: AttemptStatus,

    durationMs: number
): AttemptRecord {

    return {

        attempt: number,

        diagnosisId: "diagnosis-1",

        repairId: status === "generation_failed" ? null : `repair-${number}`,

        validationId: null,

        validationStatus: null,

        status,

        durationMs,

        failureReason: status === "validated" ? null : "reason"
    };
}

describe("summarizeAttempts", () => {

    it("returns null rates and zero counts when no attempt ran", () => {

        const summary = summarizeAttempts([], 0);

        assert.equal(summary.attempts, 0);

        assert.equal(summary.retries, 0);

        assert.equal(summary.successRate, null);

        assert.equal(summary.retryRate, null);

        assert.equal(summary.averageAttemptMs, null);
    });

    it("counts successes, retries and validation failures for a job that succeeds on attempt 2", () => {

        const summary = summarizeAttempts(

            [
                attempt(1, "validation_rejected", 100),

                attempt(2, "validated", 300)
            ],

            450
        );

        assert.equal(summary.attempts, 2);

        assert.equal(summary.successes, 1);

        assert.equal(summary.retries, 1);

        assert.equal(summary.validationFailures, 1);

        assert.equal(summary.generationFailures, 0);

        assert.equal(summary.durationMs, 450);

        assert.equal(summary.averageAttemptMs, 200);

        assert.equal(summary.successRate, 0.5);

        assert.equal(summary.retryRate, 0.5);

        assert.equal(summary.validationFailureRate, 0.5);
    });

    it("counts generation failures separately", () => {

        const summary = summarizeAttempts(

            [
                attempt(1, "generation_failed", 10),

                attempt(2, "generation_failed", 10),

                attempt(3, "generation_failed", 10)
            ],

            30
        );

        assert.equal(summary.generationFailures, 3);

        assert.equal(summary.validationFailures, 0);

        assert.equal(summary.successRate, 0);
    });
});
