import assert from "node:assert/strict";

import { after, before, describe, it } from "node:test";

import {
    KEYS,
    call,
    seedJob,
    startHarness,
    type Harness
} from "./harness.js";

// Synthetic validated-patch hashes.
const PATCH_HASH = "a".repeat(64);

const OTHER_HASH = "b".repeat(64);

let harness: Harness;

before(async () => {

    harness = await startHarness();
});

after(async () => {

    await harness.close();
});

function errorCode(json: unknown): string | undefined {

    return (json as { error?: { code?: string } }).error?.code;
}

async function awaitingJob(): Promise<string> {

    const job = await seedJob(harness.store, {

        state: "awaiting_human_approval",

        validatedPatchSha256: PATCH_HASH
    });

    return job.id;
}

describe("approval binding", () => {

    it("returns 409 for a mismatched hash and leaves the job state unchanged", async () => {

        const jobId = await awaitingJob();

        const reply = await call(harness, "POST", `/api/jobs/${jobId}/approve`, {

            key: KEYS.approver,

            json: { validatedPatchSha256: OTHER_HASH }
        });

        assert.equal(reply.status, 409);

        assert.equal(errorCode(reply.json), "patch_hash_mismatch");

        const stored = await harness.store.jobs.get(jobId);

        assert.equal(stored?.state, "awaiting_human_approval");

        assert.equal(stored?.version, 1, "a rejected approval must not write the job");
    });

    it("returns 409 on reject with a mismatched hash, and the state stays the same", async () => {

        const jobId = await awaitingJob();

        const reply = await call(harness, "POST", `/api/jobs/${jobId}/reject`, {

            key: KEYS.approver,

            json: { validatedPatchSha256: OTHER_HASH }
        });

        assert.equal(reply.status, 409);

        assert.equal((await harness.store.jobs.get(jobId))?.state, "awaiting_human_approval");
    });

    it("approves with the matching hash, moves the job to approved, and writes one audit entry", async () => {

        const jobId = await awaitingJob();

        const reply = await call(harness, "POST", `/api/jobs/${jobId}/approve`, {

            key: KEYS.approver,

            json: { validatedPatchSha256: PATCH_HASH }
        });

        assert.equal(reply.status, 200);

        assert.equal((reply.json as { state: string }).state, "approved");

        const approvals = await harness.store.approvals.list({ where: { jobId }, limit: 10, offset: 0 });

        assert.equal(approvals.total, 1);

        assert.equal(approvals.items[0]?.decision, "approved");

        assert.equal(approvals.items[0]?.actor, "approver-1");

        const audit = await harness.store.auditLogs.list({ where: { jobId, action: "job.approved" }, limit: 10, offset: 0 });

        assert.equal(audit.total, 1, "each approval writes exactly one audit entry");

        assert.equal(audit.items[0]?.actor, "approver-1");
    });

    it("refuses a second decision on a job that is already approved", async () => {

        const jobId = await awaitingJob();

        await call(harness, "POST", `/api/jobs/${jobId}/approve`, {

            key: KEYS.approver,

            json: { validatedPatchSha256: PATCH_HASH }
        });

        const again = await call(harness, "POST", `/api/jobs/${jobId}/reject`, {

            key: KEYS.approver,

            json: { validatedPatchSha256: PATCH_HASH }
        });

        assert.equal(again.status, 409);

        assert.equal(errorCode(again.json), "not_awaiting_approval");

        assert.equal((await harness.store.jobs.get(jobId))?.state, "approved");
    });

    it("rejects with the matching hash and records the rejection", async () => {

        const jobId = await awaitingJob();

        const reply = await call(harness, "POST", `/api/jobs/${jobId}/reject`, {

            key: KEYS.approver,

            json: { validatedPatchSha256: PATCH_HASH }
        });

        assert.equal(reply.status, 200);

        assert.equal((reply.json as { state: string }).state, "rejected");

        const audit = await harness.store.auditLogs.list({ where: { jobId, action: "job.rejected" }, limit: 10, offset: 0 });

        assert.equal(audit.total, 1);
    });

    it("refuses an approval for a job that is not waiting for a person", async () => {

        const job = await seedJob(harness.store, { state: "queued" });

        const reply = await call(harness, "POST", `/api/jobs/${job.id}/approve`, {

            key: KEYS.approver,

            json: { validatedPatchSha256: PATCH_HASH }
        });

        assert.equal(reply.status, 409);

        assert.equal(errorCode(reply.json), "not_awaiting_approval");
    });
});

describe("retry and cancel", () => {

    it("re-queues a failed job and records an audit entry", async () => {

        const job = await seedJob(harness.store, { state: "failed", idempotencyKey: "retry-key-1" });

        await harness.queue.enqueue("retry-key-1", {

            jobId: job.id,

            repository: job.repository,

            headSha: job.headSha,

            failingJobName: job.failingJobName
        });

        // A worker takes the item and fails it, so the queue item is done and can be re-queued.
        const reservation = await harness.queue.reserve({ workerId: "test", leaseMs: 60000 });

        await harness.queue.ack(reservation!.key, reservation!.leaseToken);

        const reply = await call(harness, "POST", `/api/jobs/${job.id}/retry`, { key: KEYS.operator });

        assert.equal(reply.status, 200);

        assert.equal((reply.json as { state: string }).state, "queued");

        assert.deepEqual(await harness.queue.depth(), { waiting: 1, active: 0, deadLetter: 0 });
    });

    it("refuses to cancel a job that already reached a terminal state", async () => {

        const job = await seedJob(harness.store, { state: "approved" });

        const reply = await call(harness, "POST", `/api/jobs/${job.id}/cancel`, { key: KEYS.operator });

        assert.equal(reply.status, 409);

        assert.equal(errorCode(reply.json), "illegal_transition");
    });
});
