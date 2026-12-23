import assert from "node:assert/strict";

import { createHash, randomUUID } from "node:crypto";

import { mkdtemp, rm, writeFile } from "node:fs/promises";

import { tmpdir } from "node:os";

import { join } from "node:path";

import { after, afterEach, describe, it } from "node:test";

import { RepoConcurrency } from "../../src/domain/repo-concurrency.js";

import type { RepairJobPayload } from "../../src/domain/repair-job.js";

import { MemoryJobQueue } from "../../src/queue/memory-job-queue.js";

import { createMemoryDataStore } from "../../src/repositories/memory/memory-data-store.js";

import type {
    DataStore,
    JobEntity
} from "../../src/repositories/repository.interfaces.js";

import { createLogger } from "../../src/utils/logger.js";

import { RepairWorker, type RepairWorkerOptions } from "../../src/workers/repair-worker.js";

import type { WorkflowResult } from "../../src/workflows/repair.workflow.js";

import type { JobState } from "../../src/domain/job-state-machine.js";

const REPO = "synthetic-org/calculator-demo";

const HEAD_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

const PATCH_TEXT = "synthetic patch contents\n";

const SILENT = createLogger({ sink: () => undefined });

const tempDirs: string[] = [];

const timers: NodeJS.Timeout[] = [];

afterEach(() => {

    for (const timer of timers.splice(0)) {

        clearTimeout(timer);
    }
});

after(async () => {

    for (const dir of tempDirs.splice(0)) {

        await rm(dir, { recursive: true, force: true });
    }
});

function sleep(ms: number): Promise<void> {

    return new Promise(resolve => {

        timers.push(setTimeout(resolve, ms));
    });
}

function options(overrides: Partial<RepairWorkerOptions> = {}): RepairWorkerOptions {

    return {

        workerId: "test-worker",

        leaseMs: 2000,

        heartbeatMs: 50,

        jobDeadlineMs: 2000,

        shutdownDeadlineMs: 200,

        pollIntervalMs: 5,

        ...overrides
    };
}

function newQueue(maxAttempts = 3): MemoryJobQueue<RepairJobPayload> {

    return new MemoryJobQueue<RepairJobPayload>({

        maxAttempts,

        backoffBaseMs: 1,

        backoffMaxMs: 1,

        random: () => 0.5
    });
}

async function seedJob(store: DataStore, state: JobState = "queued"): Promise<JobEntity> {

    const now = new Date().toISOString();

    const id = randomUUID();

    return store.jobs.insert({

        id,

        idempotencyKey: `key-${id}`,

        repository: REPO,

        headSha: HEAD_SHA,

        failingJobName: "CI",

        runId: 1,

        headBranch: "main",

        state,

        reason: null,

        validatedPatchSha256: null,

        createdAt: now,

        updatedAt: now
    });
}

async function enqueue(

    queue: MemoryJobQueue<RepairJobPayload>,

    job: JobEntity

): Promise<void> {

    await queue.enqueue(job.idempotencyKey, {

        jobId: job.id,

        repository: job.repository,

        headSha: job.headSha,

        failingJobName: job.failingJobName
    });
}

async function reportDirWithPatch(): Promise<string> {

    const dir = await mkdtemp(join(tmpdir(), "cicd-worker-test-"));

    tempDirs.push(dir);

    await writeFile(join(dir, "validated.patch"), PATCH_TEXT, "utf8");

    return dir;
}

function awaitingResult(jobId: string, reportDir: string): WorkflowResult {

    return {

        jobId,

        status: "awaiting_human_approval",

        reason: null,

        states: ["baseline", "collect", "diagnose", "policy", "repair_loop", "report"],

        outcome: {

            jobId,

            status: "validated",

            reason: null,

            attempts: [

                {

                    attempt: 1,

                    diagnosisId: `${jobId}-diagnosis`,

                    repairId: "repair-1",

                    validationId: "validation-1",

                    validationStatus: "validated",

                    status: "validated",

                    durationMs: 5,

                    failureReason: null
                }
            ],

            repairId: "repair-1",

            validation: null,

            reportDir,

            budgetUsed: { attempts: 1, modelRequests: 1, executions: 1 },

            durationMs: 5
        },

        workspacePaths: [],

        durationMs: 5
    };
}

async function waitForState(store: DataStore, jobId: string, state: JobState, timeoutMs = 2000): Promise<JobEntity> {

    const deadline = Date.now() + timeoutMs;

    for (;;) {

        const job = await store.jobs.get(jobId);

        if (job?.state === state) {

            return job;
        }

        if (Date.now() > deadline) {

            throw new Error(`job did not reach ${state}; it is ${job?.state ?? "missing"}`);
        }

        await sleep(5);
    }
}

describe("repair worker", () => {

    it("runs a queued job to awaiting_human_approval and stores the validated patch hash", async () => {

        const store = createMemoryDataStore();

        const queue = newQueue();

        const job = await seedJob(store);

        await enqueue(queue, job);

        const reportDir = await reportDirWithPatch();

        const worker = new RepairWorker({

            queue,

            store,

            runJob: async (payload) => awaitingResult(payload.jobId, reportDir),

            log: SILENT
        }, options());

        assert.equal(await worker.processOne(), "processed");

        const stored = await store.jobs.get(job.id);

        assert.equal(stored?.state, "awaiting_human_approval");

        const expectedHash = createHash("sha256").update(PATCH_TEXT, "utf8").digest("hex");

        assert.equal(stored?.validatedPatchSha256, expectedHash);

        const report = await store.reports.get(job.id);

        assert.equal(report?.validatedPatchSha256, expectedHash);

        const attempts = await store.attempts.list({ where: { jobId: job.id }, limit: 10, offset: 0 });

        assert.equal(attempts.total, 1);

        assert.deepEqual(await queue.depth(), { waiting: 0, active: 0, deadLetter: 0 });
    });

    it("fails a job that passes its deadline, and aborts the workflow signal", async () => {

        const store = createMemoryDataStore();

        const queue = newQueue();

        const job = await seedJob(store);

        await enqueue(queue, job);

        let sawAbort = false;

        const worker = new RepairWorker({

            queue,

            store,

            runJob: (_payload, signal) => new Promise<WorkflowResult>(resolve => {

                signal.addEventListener("abort", () => {

                    sawAbort = true;

                    resolve({} as WorkflowResult);
                });
            }),

            log: SILENT
        }, options({ jobDeadlineMs: 40 }));

        await worker.processOne();

        const stored = await store.jobs.get(job.id);

        assert.equal(stored?.state, "failed");

        assert.match(stored?.reason ?? "", /deadline/);

        assert.equal(sawAbort, true, "the deadline must abort the workflow signal");

        assert.deepEqual(await queue.depth(), { waiting: 0, active: 0, deadLetter: 0 });
    });

    it("lets an in-flight job finish during a graceful shutdown", async () => {

        const store = createMemoryDataStore();

        const queue = newQueue();

        const job = await seedJob(store);

        await enqueue(queue, job);

        const reportDir = await reportDirWithPatch();

        const worker = new RepairWorker({

            queue,

            store,

            runJob: async (payload) => {

                await sleep(40);

                return awaitingResult(payload.jobId, reportDir);
            },

            log: SILENT
        }, options({ shutdownDeadlineMs: 1000 }));

        const processing = worker.processOne();

        await waitForState(store, job.id, "running");

        await worker.stop();

        assert.equal(await processing, "processed");

        assert.equal((await store.jobs.get(job.id))?.state, "awaiting_human_approval");
    });

    it("re-queues an unfinished job when shutdown passes its deadline, so another worker can run it", async () => {

        const store = createMemoryDataStore();

        const queue = newQueue();

        const job = await seedJob(store);

        await enqueue(queue, job);

        const worker = new RepairWorker({

            queue,

            store,

            runJob: () => new Promise<WorkflowResult>(() => undefined),

            log: SILENT
        }, options({ shutdownDeadlineMs: 30 }));

        const processing = worker.processOne();

        await waitForState(store, job.id, "running");

        await worker.stop();

        assert.equal(await processing, "processed");

        assert.equal((await store.jobs.get(job.id))?.state, "queued");

        assert.deepEqual(await queue.depth(), { waiting: 1, active: 0, deadLetter: 0 });
    });

    it("recovers a job whose worker crashed, once its lease expires", async () => {

        const store = createMemoryDataStore();

        const queue = newQueue();

        const job = await seedJob(store, "running");

        await enqueue(queue, job);

        // The first worker reserves the item, moves the job to running, and then dies without a heartbeat.
        const crashed = await queue.reserve({ workerId: "crashed-worker", leaseMs: 30 });

        assert.equal(crashed?.key, job.idempotencyKey);

        await sleep(50);

        const reportDir = await reportDirWithPatch();

        const survivor = new RepairWorker({

            queue,

            store,

            runJob: async (payload) => awaitingResult(payload.jobId, reportDir),

            log: SILENT
        }, options({ pollIntervalMs: 5 }));

        const loop = survivor.start();

        await waitForState(store, job.id, "awaiting_human_approval");

        await survivor.stop();

        await loop;

        assert.deepEqual(await queue.depth(), { waiting: 0, active: 0, deadLetter: 0 });
    });

    it("defers a job when its repository is at the concurrency limit, and does not run it", async () => {

        const store = createMemoryDataStore();

        const queue = newQueue();

        const job = await seedJob(store);

        await enqueue(queue, job);

        const concurrency = new RepoConcurrency(1);

        const held = concurrency.tryAcquire(REPO, "agentic-cicd/repair/other-job");

        assert.equal(held.acquired, true);

        let ran = false;

        const worker = new RepairWorker({

            queue,

            store,

            concurrency,

            runJob: async () => {

                ran = true;

                return awaitingResult(job.id, await reportDirWithPatch());
            },

            log: SILENT
        }, options());

        assert.equal(await worker.processOne(), "deferred");

        assert.equal(ran, false);

        assert.equal((await store.jobs.get(job.id))?.state, "queued");

        assert.deepEqual(await queue.depth(), { waiting: 1, active: 0, deadLetter: 0 });
    });

    it("re-queues a job when its runner throws, and dead-letters it after the last attempt", async () => {

        const store = createMemoryDataStore();

        const queue = newQueue(2);

        const job = await seedJob(store);

        await enqueue(queue, job);

        const worker = new RepairWorker({

            queue,

            store,

            runJob: async () => {

                throw new Error("synthetic runner failure");
            },

            log: SILENT
        }, options());

        await worker.processOne();

        assert.equal((await store.jobs.get(job.id))?.state, "queued");

        await sleep(5);

        await worker.processOne();

        const stored = await store.jobs.get(job.id);

        assert.equal(stored?.state, "dead_letter");

        assert.match(stored?.reason ?? "", /synthetic runner failure/);

        assert.deepEqual(await queue.depth(), { waiting: 0, active: 0, deadLetter: 1 });
    });

    it("cancels a running job when its queue item is cancelled, seen through the heartbeat", async () => {

        const store = createMemoryDataStore();

        const queue = newQueue();

        const job = await seedJob(store);

        await enqueue(queue, job);

        const worker = new RepairWorker({

            queue,

            store,

            runJob: (_payload, signal) => new Promise<WorkflowResult>(resolve => {

                signal.addEventListener("abort", () => resolve({} as WorkflowResult));
            }),

            log: SILENT
        }, options({ heartbeatMs: 10 }));

        const processing = worker.processOne();

        await waitForState(store, job.id, "running");

        assert.equal(await queue.cancel(job.idempotencyKey), true);

        assert.equal(await processing, "processed");

        assert.equal((await store.jobs.get(job.id))?.state, "cancelled");

        assert.deepEqual(await queue.depth(), { waiting: 0, active: 0, deadLetter: 0 });
    });
});
