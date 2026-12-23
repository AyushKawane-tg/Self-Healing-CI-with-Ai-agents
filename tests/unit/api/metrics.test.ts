import assert from "node:assert/strict";

import { randomUUID } from "node:crypto";

import { after, before, describe, it } from "node:test";

import {
    KEYS,
    call,
    seedJob,
    startHarness,
    type Harness
} from "./harness.js";

interface SummaryBody {

    totalFailures: number;

    successfulRepairs: number;

    rejectedRepairs: number;

    pendingApprovals: number;

    successRate: number | null;

    averageDurationMs: number | null;

    durationSampleSize: number;

    queue: { waiting: number; active: number; deadLetter: number };
}

async function seedAttempt(harness: Harness, jobId: string, durationMs: number): Promise<void> {

    await harness.store.attempts.insert({

        id: `${jobId}:${randomUUID()}`,

        jobId,

        attempt: 1,

        status: "validated",

        validationStatus: "passed",

        failureReason: null,

        durationMs,

        createdAt: new Date().toISOString()
    });
}

describe("GET /api/metrics/summary", () => {

    let harness: Harness;

    before(async () => {

        harness = await startHarness();

        // Five jobs: two approved, one awaiting approval, one rejected, one queued.
        await seedJob(harness.store, { state: "approved", validatedPatchSha256: "a".repeat(64) });

        await seedJob(harness.store, { state: "approved", validatedPatchSha256: "a".repeat(64) });

        await seedJob(harness.store, { state: "awaiting_human_approval", validatedPatchSha256: "b".repeat(64) });

        await seedJob(harness.store, { state: "rejected", validatedPatchSha256: "c".repeat(64) });

        const queued = await seedJob(harness.store, { state: "queued" });

        await seedAttempt(harness, queued.id, 100);

        await seedAttempt(harness, queued.id, 300);
    });

    after(async () => {

        await harness.close();
    });

    it("rejects a request with no API key", async () => {

        const reply = await call(harness, "GET", "/api/metrics/summary");

        assert.equal(reply.status, 401);
    });

    it("counts jobs by state and averages attempt durations", async () => {

        const reply = await call(harness, "GET", "/api/metrics/summary", { key: KEYS.viewer });

        assert.equal(reply.status, 200);

        const body = reply.json as SummaryBody;

        assert.equal(body.totalFailures, 5);

        assert.equal(body.successfulRepairs, 3);

        assert.equal(body.rejectedRepairs, 1);

        assert.equal(body.pendingApprovals, 1);

        assert.equal(body.successRate, 0.6);

        assert.equal(body.averageDurationMs, 200);

        assert.equal(body.durationSampleSize, 2);

        assert.equal(body.queue.waiting, 0);

        assert.equal(body.queue.active, 0);

        assert.equal(body.queue.deadLetter, 0);
    });
});

describe("GET /api/metrics/summary with no jobs", () => {

    it("reports null rates instead of dividing by zero", async () => {

        const harness = await startHarness();

        try {

            const reply = await call(harness, "GET", "/api/metrics/summary", { key: KEYS.viewer });

            const body = reply.json as SummaryBody;

            assert.equal(body.totalFailures, 0);

            assert.equal(body.successRate, null);

            assert.equal(body.averageDurationMs, null);
        } finally {

            await harness.close();
        }
    });
});
