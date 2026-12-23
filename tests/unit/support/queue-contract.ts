import assert from "node:assert/strict";

import { describe, it } from "node:test";

import {
    LeaseLostError,
    QueueFullError,
    type JobQueue
} from "../../../src/queue/job-queue.js";

export interface ContractPayload {

    jobId: string;
}

export interface ContractQueueOptions {

    maxAttempts: number;

    maxWaiting?: number;
}

export interface ContractHarness {

    queue: JobQueue<ContractPayload>;

    // Moves time forward. A fake clock jumps. A real server sleeps.
    advance: (ms: number) => Promise<void>;

    close: () => Promise<void>;
}

export interface QueueContractOptions {

    // Builds an empty queue. Backoff max 10 000 ms, jitter sample 0.5, and base 100 ms unless pastBackoffMs is raised to match.
    create: (options: ContractQueueOptions) => Promise<ContractHarness>;

    // Lease length in ms, default 1000. A remote server needs a lease well above its round-trip
    // time times the calls in one reservation, or the lease expires before the ack.
    leaseMs?: number;

    // How long to wait for a retry backoff to pass, default 200. With a remote server the
    // adapter's backoff must exceed one round trip, or a retry looks immediate; raise both.
    pastBackoffMs?: number;
}

const DEFAULT_LEASE_MS = 1000;

// Backoff is floor(0.5 * 100) = 50 ms. Waiting this long covers it on any clock.
const DEFAULT_PAST_BACKOFF_MS = 200;

async function withQueue(

    options: QueueContractOptions,

    queueOptions: ContractQueueOptions,

    body: (harness: ContractHarness) => Promise<void>

): Promise<void> {

    const harness = await options.create(queueOptions);

    try {

        await body(harness);

    } finally {

        await harness.close();
    }
}

// One contract for every JobQueue adapter.
export function runQueueContract(name: string, options: QueueContractOptions): void {

    const LEASE_MS = options.leaseMs ?? DEFAULT_LEASE_MS;

    const PAST_BACKOFF_MS = options.pastBackoffMs ?? DEFAULT_PAST_BACKOFF_MS;

    describe(`queue contract: ${name}`, () => {

        it("enqueues idempotently: a second enqueue with the same key keeps the first item", () =>

            withQueue(options, { maxAttempts: 3 }, async ({ queue }) => {

                const first = await queue.enqueue("key-a", { jobId: "job-1" });

                const second = await queue.enqueue("key-a", { jobId: "job-2" });

                assert.equal(first.created, true);

                assert.equal(second.created, false);

                assert.deepEqual(await queue.depth(), { waiting: 1, active: 0, deadLetter: 0 });

                const reservation = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

                assert.equal(reservation?.payload.jobId, "job-1");
            }));

        it("hands one item to only one of two concurrent reservers", () =>

            withQueue(options, { maxAttempts: 3 }, async ({ queue }) => {

                await queue.enqueue("key-x", { jobId: "job-x" });

                const results = await Promise.all([

                    queue.reserve({ workerId: "w1", leaseMs: LEASE_MS }),

                    queue.reserve({ workerId: "w2", leaseMs: LEASE_MS })
                ]);

                assert.equal(results.filter(result => result !== null).length, 1);
            }));

        it("retries after a nack once the backoff has elapsed", () =>

            withQueue(options, { maxAttempts: 3 }, async ({ queue, advance }) => {

                await queue.enqueue("key-b", { jobId: "job-b" });

                const first = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

                assert.equal(first?.attempt, 1);

                assert.equal(await queue.nack("key-b", first!.leaseToken, "transient"), "retry_scheduled");

                assert.equal(await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS }), null);

                await advance(PAST_BACKOFF_MS);

                const second = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

                assert.equal(second?.attempt, 2);
            }));

        it("dead-letters an item after maxAttempts failed reservations", () =>

            withQueue(options, { maxAttempts: 2 }, async ({ queue, advance }) => {

                await queue.enqueue("key-c", { jobId: "job-c" });

                const first = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

                assert.equal(await queue.nack("key-c", first!.leaseToken, "boom"), "retry_scheduled");

                await advance(PAST_BACKOFF_MS);

                const second = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

                assert.equal(second?.attempt, 2);

                assert.equal(await queue.nack("key-c", second!.leaseToken, "boom again"), "dead_lettered");

                assert.deepEqual(await queue.depth(), { waiting: 0, active: 0, deadLetter: 1 });

                await advance(PAST_BACKOFF_MS);

                assert.equal(await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS }), null);
            }));

        it("requeues an item whose lease expired, so a crashed worker does not lose the job", () =>

            withQueue(options, { maxAttempts: 3 }, async ({ queue, advance }) => {

                await queue.enqueue("key-d", { jobId: "job-d" });

                const crashed = await queue.reserve({ workerId: "crashed", leaseMs: LEASE_MS });

                assert.equal(crashed?.attempt, 1);

                await advance(LEASE_MS + 500);

                const recovered = await queue.reserve({ workerId: "survivor", leaseMs: LEASE_MS });

                assert.equal(recovered?.key, "key-d");

                assert.equal(recovered?.attempt, 2);

                await assert.rejects(() => queue.ack("key-d", crashed!.leaseToken), LeaseLostError);

                await queue.ack("key-d", recovered!.leaseToken);

                assert.deepEqual(await queue.depth(), { waiting: 0, active: 0, deadLetter: 0 });
            }));

        it("keeps a lease alive while heartbeats arrive, and reports an expired lease as invalid", () =>

            withQueue(options, { maxAttempts: 3 }, async ({ queue, advance }) => {

                await queue.enqueue("key-e", { jobId: "job-e" });

                const reservation = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

                await advance(LEASE_MS * 0.6);

                assert.deepEqual(

                    await queue.heartbeat("key-e", reservation!.leaseToken, LEASE_MS),

                    { leaseValid: true, cancelRequested: false }
                );

                await advance(LEASE_MS * 0.6);

                assert.equal((await queue.heartbeat("key-e", reservation!.leaseToken, LEASE_MS)).leaseValid, true);

                await advance(LEASE_MS + 500);

                assert.equal((await queue.heartbeat("key-e", reservation!.leaseToken, LEASE_MS)).leaseValid, false);
            }));

        it("cancels a waiting item so it is never reserved, and flags an active item for its worker", () =>

            withQueue(options, { maxAttempts: 3 }, async ({ queue }) => {

                await queue.enqueue("waiting-key", { jobId: "job-w" });

                await queue.enqueue("active-key", { jobId: "job-a" });

                assert.equal(await queue.cancel("waiting-key"), true);

                const reservation = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

                assert.equal(reservation?.key, "active-key", "the cancelled waiting item must not be reserved");

                assert.equal(await queue.cancel("active-key"), true);

                assert.deepEqual(

                    await queue.heartbeat("active-key", reservation!.leaseToken, LEASE_MS),

                    { leaseValid: true, cancelRequested: true }
                );

                assert.equal(await queue.nack("active-key", reservation!.leaseToken, "stopped"), "cancelled");

                assert.equal(await queue.cancel("missing-key"), false);
            }));

        it("releases a reservation on shutdown without counting it as an attempt", () =>

            withQueue(options, { maxAttempts: 1 }, async ({ queue }) => {

                await queue.enqueue("key-r", { jobId: "job-r" });

                const reservation = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

                await queue.release("key-r", reservation!.leaseToken);

                const again = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

                assert.equal(again?.attempt, 1, "the released reservation must not count");
            }));

        it("requeues a dead-lettered item with a fresh attempt count", () =>

            withQueue(options, { maxAttempts: 1 }, async ({ queue }) => {

                await queue.enqueue("key-q", { jobId: "job-q" });

                const reservation = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

                assert.equal(await queue.nack("key-q", reservation!.leaseToken, "boom"), "dead_lettered");

                assert.equal(await queue.requeue("key-q"), true);

                const fresh = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

                assert.equal(fresh?.attempt, 1);
            }));

        it("rejects a new key with QueueFullError when maxWaiting items already wait", () =>

            withQueue(options, { maxAttempts: 3, maxWaiting: 2 }, async ({ queue }) => {

                await queue.enqueue("k1", { jobId: "1" });

                await queue.enqueue("k2", { jobId: "2" });

                await assert.rejects(() => queue.enqueue("k3", { jobId: "3" }), QueueFullError);

                assert.equal((await queue.enqueue("k1", { jobId: "1" })).created, false, "an existing key is not refused");

                await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

                assert.equal((await queue.enqueue("k3", { jobId: "3" })).created, true, "space frees after a reservation");
            }));
    });
}
