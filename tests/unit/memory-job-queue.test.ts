import assert from "node:assert/strict";

import { describe, it } from "node:test";

import { LeaseLostError } from "../../src/queue/job-queue.js";

import { MemoryJobQueue } from "../../src/queue/memory-job-queue.js";

interface Payload {

    jobId: string;
}

const LEASE_MS = 1000;

// A controllable clock, so lease expiry and backoff are exact.
function fakeClock(start = 1_000_000): { now: () => number; advance: (ms: number) => void } {

    let current = start;

    return {

        now: () => current,

        advance: (ms: number) => {

            current += ms;
        }
    };
}

function queueWith(

    clock: { now: () => number },

    overrides: { maxAttempts?: number; random?: () => number } = {}

): MemoryJobQueue<Payload> {

    let counter = 0;

    return new MemoryJobQueue<Payload>({

        maxAttempts: overrides.maxAttempts ?? 3,

        backoffBaseMs: 100,

        backoffMaxMs: 10_000,

        clock: clock.now,

        // Full jitter at its upper bound: the delay equals the ceiling.
        random: overrides.random ?? (() => 0.999999),

        newToken: () => `token-${++counter}`
    });
}

describe("MemoryJobQueue", () => {

    it("enqueues idempotently: a second enqueue with the same key keeps the first item", async () => {

        const clock = fakeClock();

        const queue = queueWith(clock);

        const first = await queue.enqueue("key-a", { jobId: "job-1" });

        const second = await queue.enqueue("key-a", { jobId: "job-2" });

        assert.equal(first.created, true);

        assert.equal(second.created, false);

        assert.deepEqual(await queue.depth(), { waiting: 1, active: 0, deadLetter: 0 });

        const reservation = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

        assert.equal(reservation?.payload.jobId, "job-1");
    });

    it("retries after a nack only once the backoff has elapsed", async () => {

        const clock = fakeClock();

        // Jitter sample 0.5 gives floor(0.5 * 100 ms) = 50 ms for the first retry.
        const queue = queueWith(clock, { random: () => 0.5 });

        await queue.enqueue("key-b", { jobId: "job-b" });

        const first = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

        assert.equal(first?.attempt, 1);

        const outcome = await queue.nack("key-b", first!.leaseToken, "transient");

        assert.equal(outcome, "retry_scheduled");

        // Before the 50 ms backoff passes, nothing is ready.
        assert.equal(await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS }), null);

        clock.advance(49);

        assert.equal(await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS }), null);

        clock.advance(1);

        const second = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

        assert.equal(second?.attempt, 2);
    });

    it("dead-letters an item after maxAttempts failed reservations", async () => {

        const clock = fakeClock();

        const queue = queueWith(clock, { maxAttempts: 2 });

        await queue.enqueue("key-c", { jobId: "job-c" });

        const first = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

        assert.equal(await queue.nack("key-c", first!.leaseToken, "boom"), "retry_scheduled");

        clock.advance(10_000);

        const second = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

        assert.equal(second?.attempt, 2);

        assert.equal(await queue.nack("key-c", second!.leaseToken, "boom again"), "dead_lettered");

        assert.deepEqual(await queue.depth(), { waiting: 0, active: 0, deadLetter: 1 });

        clock.advance(10_000);

        assert.equal(await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS }), null);
    });

    it("requeues an item whose lease expired, so a crashed worker does not lose the job", async () => {

        const clock = fakeClock();

        const queue = queueWith(clock);

        await queue.enqueue("key-d", { jobId: "job-d" });

        const crashed = await queue.reserve({ workerId: "crashed", leaseMs: LEASE_MS });

        assert.equal(crashed?.attempt, 1);

        // The worker never heartbeats. Once the lease passes, another worker takes the job.
        clock.advance(LEASE_MS + 1);

        const recovered = await queue.reserve({ workerId: "survivor", leaseMs: LEASE_MS });

        assert.equal(recovered?.key, "key-d");

        assert.equal(recovered?.attempt, 2);

        // The crashed worker's token no longer works.
        await assert.rejects(() => queue.ack("key-d", crashed!.leaseToken), LeaseLostError);

        await queue.ack("key-d", recovered!.leaseToken);

        assert.deepEqual(await queue.depth(), { waiting: 0, active: 0, deadLetter: 0 });
    });

    it("keeps a lease alive while heartbeats arrive, and reports an expired lease as invalid", async () => {

        const clock = fakeClock();

        const queue = queueWith(clock);

        await queue.enqueue("key-e", { jobId: "job-e" });

        const reservation = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

        clock.advance(LEASE_MS - 1);

        const beat = await queue.heartbeat("key-e", reservation!.leaseToken, LEASE_MS);

        assert.deepEqual(beat, { leaseValid: true, cancelRequested: false });

        clock.advance(LEASE_MS - 1);

        assert.equal((await queue.heartbeat("key-e", reservation!.leaseToken, LEASE_MS)).leaseValid, true);

        clock.advance(LEASE_MS + 1);

        assert.equal((await queue.heartbeat("key-e", reservation!.leaseToken, LEASE_MS)).leaseValid, false);
    });

    it("cancels a waiting item at once and flags an active item for its worker", async () => {

        const clock = fakeClock();

        const queue = queueWith(clock);

        await queue.enqueue("waiting-key", { jobId: "job-w" });

        await queue.enqueue("active-key", { jobId: "job-a" });

        assert.equal(await queue.cancel("waiting-key"), true);

        const reservation = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

        assert.equal(reservation?.key, "active-key", "the cancelled waiting item must not be reserved");

        assert.equal(await queue.cancel("active-key"), true);

        const beat = await queue.heartbeat("active-key", reservation!.leaseToken, LEASE_MS);

        assert.deepEqual(beat, { leaseValid: true, cancelRequested: true });

        assert.equal(await queue.nack("active-key", reservation!.leaseToken, "stopped"), "cancelled");

        assert.equal(await queue.cancel("missing-key"), false);
    });

    it("releases a reservation on shutdown without counting it as an attempt", async () => {

        const clock = fakeClock();

        const queue = queueWith(clock, { maxAttempts: 1 });

        await queue.enqueue("key-r", { jobId: "job-r" });

        const reservation = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

        await queue.release("key-r", reservation!.leaseToken);

        const again = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

        assert.equal(again?.attempt, 1, "the released reservation must not count");
    });

    it("requeues a dead-lettered item with a fresh attempt count", async () => {

        const clock = fakeClock();

        const queue = queueWith(clock, { maxAttempts: 1 });

        await queue.enqueue("key-q", { jobId: "job-q" });

        const reservation = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

        await queue.nack("key-q", reservation!.leaseToken, "boom");

        assert.equal(await queue.requeue("key-q"), true);

        const fresh = await queue.reserve({ workerId: "w1", leaseMs: LEASE_MS });

        assert.equal(fresh?.attempt, 1);
    });
});
