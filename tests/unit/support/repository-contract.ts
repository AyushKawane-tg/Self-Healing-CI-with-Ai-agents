import assert from "node:assert/strict";

import { describe, it } from "node:test";

import {
    StoreError,
    type DataStore,
    type DiagnosisEntity,
    type JobEntity,
    type RepairProposalEntity
} from "../../../src/repositories/repository.interfaces.js";

export interface RepositoryContractOptions {

    // Returns a store with no data. Called once per test.
    createStore: () => Promise<DataStore>;

    // True when the store enforces the unique indexes (Mongo). The memory store does not.
    enforcesUniqueIndexes: boolean;
}

function job(id: string, overrides: Partial<JobEntity> = {}): Omit<JobEntity, "version"> {

    return {

        id,

        idempotencyKey: `key-${id}`,

        repository: "acme/app",

        headSha: "a".repeat(40),

        failingJobName: "test",

        runId: null,

        headBranch: null,

        state: "queued",

        reason: null,

        validatedPatchSha256: null,

        createdAt: "2026-01-01T00:00:00.000Z",

        updatedAt: "2026-01-01T00:00:00.000Z",

        ...overrides
    } as Omit<JobEntity, "version">;
}

// One contract for every DataStore. The memory store runs it in unit tests. The Mongo
// store runs it only when a server is reachable.
export function runRepositoryContract(name: string, options: RepositoryContractOptions): void {

    describe(`repository contract: ${name}`, () => {

        it("inserts at version 1 and reads the entity back", async () => {

            const store = await options.createStore();

            const stored = await store.jobs.insert(job("job-1"));

            assert.equal(stored.version, 1);

            const read = await store.jobs.get("job-1");

            assert.deepEqual(read, stored);

            assert.equal(await store.jobs.get("missing"), null);
        });

        it("rejects a duplicate id with a duplicate error", async () => {

            const store = await options.createStore();

            await store.jobs.insert(job("job-1"));

            await assert.rejects(

                () => store.jobs.insert(job("job-1", { idempotencyKey: "other" })),

                (error: unknown) => error instanceof StoreError && error.code === "duplicate"
            );
        });

        it("replaces at the expected version and bumps it", async () => {

            const store = await options.createStore();

            const first = await store.jobs.insert(job("job-1"));

            const second = await store.jobs.replace({ ...first, state: "diagnosing" }, 1);

            assert.equal(second.version, 2);

            assert.equal((await store.jobs.get("job-1"))?.state, "diagnosing");
        });

        it("rejects a replace with a stale version", async () => {

            const store = await options.createStore();

            const first = await store.jobs.insert(job("job-1"));

            await store.jobs.replace({ ...first, state: "diagnosing" }, 1);

            await assert.rejects(

                () => store.jobs.replace({ ...first, state: "failed" }, 1),

                (error: unknown) => error instanceof StoreError && error.code === "version_conflict"
            );

            assert.equal((await store.jobs.get("job-1"))?.state, "diagnosing");
        });

        it("rejects a replace of a missing entity with not_found", async () => {

            const store = await options.createStore();

            await assert.rejects(

                () => store.jobs.replace({ ...job("ghost"), version: 1 } as JobEntity, 1),

                (error: unknown) => error instanceof StoreError && error.code === "not_found"
            );
        });

        it("lets exactly one of several concurrent replaces win", async () => {

            const store = await options.createStore();

            const first = await store.jobs.insert(job("job-1"));

            const results = await Promise.allSettled(

                ["diagnosing", "repairing", "validating", "failed"].map(state =>

                    store.jobs.replace({ ...first, state: state as JobEntity["state"] }, 1)
                )
            );

            const wins = results.filter(result => result.status === "fulfilled");

            assert.equal(wins.length, 1);

            for (const result of results) {

                if (result.status === "rejected") {

                    assert.ok(result.reason instanceof StoreError);

                    assert.equal(result.reason.code, "version_conflict");
                }
            }

            assert.equal((await store.jobs.get("job-1"))?.version, 2);
        });

        it("lists with a where filter, limit and offset, and reports the total", async () => {

            const store = await options.createStore();

            for (let index = 1; index <= 5; index += 1) {

                await store.jobs.insert(job(`job-${index}`, {

                    repository: index <= 3 ? "acme/app" : "acme/other",

                    // Distinct, increasing timestamps give a stable newest-first order.
                    updatedAt: `2026-01-01T00:00:0${index}.000Z`,

                    createdAt: `2026-01-01T00:00:0${index}.000Z`
                }));
            }

            const all = await store.jobs.list({ limit: 10, offset: 0 });

            assert.equal(all.total, 5);

            assert.equal(all.items.length, 5);

            const filtered = await store.jobs.list({ where: { repository: "acme/app" }, limit: 10, offset: 0 });

            assert.equal(filtered.total, 3);

            assert.ok(filtered.items.every(item => item.repository === "acme/app"));

            const page = await store.jobs.list({ limit: 2, offset: 1 });

            assert.equal(page.items.length, 2);

            assert.equal(page.total, 5);

            assert.equal(page.limit, 2);

            assert.equal(page.offset, 1);

            const ids = new Set([

                ...(await store.jobs.list({ limit: 2, offset: 0 })).items.map(item => item.id),

                ...(await store.jobs.list({ limit: 2, offset: 2 })).items.map(item => item.id),

                ...(await store.jobs.list({ limit: 2, offset: 4 })).items.map(item => item.id)
            ]);

            assert.equal(ids.size, 5, "pages must not overlap or skip rows");
        });

        it("stores diagnoses and repair proposals", async () => {

            const store = await options.createStore();

            const diagnosis: Omit<DiagnosisEntity, "version"> = {

                id: "diag-1",

                jobId: "job-1",

                category: "logic",

                rootCause: "off by one",

                confidence: 0.8,

                createdAt: "2026-01-01T00:00:00.000Z"
            };

            const proposal: Omit<RepairProposalEntity, "version"> = {

                id: "job-1:1",

                jobId: "job-1",

                attempt: 1,

                patchSha256: "b".repeat(64),

                status: "proposed",

                createdAt: "2026-01-01T00:00:00.000Z"
            };

            assert.equal((await store.diagnoses.insert(diagnosis)).version, 1);

            assert.equal((await store.repairProposals.insert(proposal)).version, 1);

            assert.equal((await store.diagnoses.get("diag-1"))?.rootCause, "off by one");

            assert.equal((await store.repairProposals.get("job-1:1"))?.patchSha256, "b".repeat(64));

            const byJob = await store.repairProposals.list({ where: { jobId: "job-1" }, limit: 10, offset: 0 });

            assert.equal(byJob.total, 1);
        });

        it("enforces unique indexes where the store has them", async (t) => {

            if (!options.enforcesUniqueIndexes) {

                t.skip("the memory store has no secondary unique indexes");

                return;
            }

            const store = await options.createStore();

            await store.jobs.insert(job("job-1", { idempotencyKey: "same" }));

            await assert.rejects(

                () => store.jobs.insert(job("job-2", { idempotencyKey: "same" })),

                (error: unknown) => error instanceof StoreError && error.code === "duplicate"
            );

            await store.repairProposals.insert({

                id: "p1",

                jobId: "job-1",

                attempt: 1,

                patchSha256: "c".repeat(64),

                status: "proposed",

                createdAt: "2026-01-01T00:00:00.000Z"
            });

            await assert.rejects(

                () => store.repairProposals.insert({

                    id: "p2",

                    jobId: "job-1",

                    attempt: 1,

                    patchSha256: "d".repeat(64),

                    status: "proposed",

                    createdAt: "2026-01-01T00:00:00.000Z"
                }),

                (error: unknown) => error instanceof StoreError && error.code === "duplicate"
            );
        });
    });
}
