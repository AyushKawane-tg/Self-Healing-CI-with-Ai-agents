import assert from "node:assert/strict";

import { describe, it } from "node:test";

import { BullMqJobQueue, type ItemData } from "../../src/queue/bullmq-job-queue.js";

import { MemoryLockStore } from "../../src/queue/lock-store.js";

import { MemoryJobQueue } from "../../src/queue/memory-job-queue.js";

import { FakeBullMqPort } from "./support/fake-bullmq-port.js";

import { runQueueContract, type ContractPayload } from "./support/queue-contract.js";

const BASE = { backoffBaseMs: 100, backoffMaxMs: 10_000 };

function fakeClock(start = 1_000_000): { now: () => number; advance: (ms: number) => Promise<void> } {

    let current = start;

    return {

        now: () => current,

        advance: async (ms: number) => {

            current += ms;
        }
    };
}

runQueueContract("MemoryJobQueue", {

    create: async options => {

        const clock = fakeClock();

        let counter = 0;

        return {

            queue: new MemoryJobQueue<ContractPayload>({

                ...BASE,

                ...options,

                clock: clock.now,

                random: () => 0.5,

                newToken: () => `token-${++counter}`
            }),

            advance: clock.advance,

            close: async () => undefined
        };
    }
});

runQueueContract("BullMqJobQueue with the fake port (no Redis)", {

    create: async options => {

        const clock = fakeClock();

        let counter = 0;

        const port = new FakeBullMqPort<ItemData<ContractPayload>>(clock.now);

        return {

            queue: new BullMqJobQueue<ContractPayload>({

                ...BASE,

                ...options,

                port,

                clock: clock.now,

                random: () => 0.5,

                newToken: () => `token-${++counter}`
            }),

            advance: clock.advance,

            close: () => port.close()
        };
    }
});

describe("BullMqJobQueue repo lock", () => {

    interface RepoPayload {

        repository: string;
    }

    function build(): { queue: BullMqJobQueue<RepoPayload>; clock: ReturnType<typeof fakeClock> } {

        const clock = fakeClock();

        let counter = 0;

        const queue = new BullMqJobQueue<RepoPayload>({

            ...BASE,

            maxAttempts: 3,

            port: new FakeBullMqPort<ItemData<RepoPayload>>(clock.now),

            lockStore: new MemoryLockStore(clock.now),

            lockKeyOf: payload => `repo:${payload.repository}`,

            clock: clock.now,

            random: () => 0.5,

            newToken: () => `token-${++counter}`
        });

        return { queue, clock };
    }

    it("does not give two items of the same repository to two workers at once", async () => {

        const { queue } = build();

        await queue.enqueue("a", { repository: "acme/app" });

        await queue.enqueue("b", { repository: "acme/app" });

        const first = await queue.reserve({ workerId: "w1", leaseMs: 1000 });

        assert.equal(first?.key, "a");

        assert.equal(await queue.reserve({ workerId: "w2", leaseMs: 1000 }), null, "the repo is locked");

        await queue.ack("a", first!.leaseToken);

        const second = await queue.reserve({ workerId: "w2", leaseMs: 1000 });

        assert.equal(second?.key, "b");

        assert.equal(second?.attempt, 1);
    });

    it("lets items of different repositories run together", async () => {

        const { queue } = build();

        await queue.enqueue("a", { repository: "acme/app" });

        await queue.enqueue("b", { repository: "acme/other" });

        assert.ok(await queue.reserve({ workerId: "w1", leaseMs: 1000 }));

        assert.ok(await queue.reserve({ workerId: "w2", leaseMs: 1000 }));
    });

    it("frees the repo lock when the lease expires after a crash", async () => {

        const { queue, clock } = build();

        await queue.enqueue("a", { repository: "acme/app" });

        await queue.enqueue("b", { repository: "acme/app" });

        await queue.reserve({ workerId: "crashed", leaseMs: 1000 });

        await clock.advance(1500);

        const next = await queue.reserve({ workerId: "w2", leaseMs: 1000 });

        assert.ok(next, "a crashed worker must not hold the repo forever");
    });
});

describe("MemoryLockStore", () => {

    it("grants one owner, refuses another, lets the owner renew, and releases by owner only", async () => {

        const clock = fakeClock();

        const store = new MemoryLockStore(clock.now);

        assert.equal(await store.acquire("k", "a", 1000), true);

        assert.equal(await store.acquire("k", "b", 1000), false);

        assert.equal(await store.acquire("k", "a", 1000), true);

        assert.equal(await store.release("k", "b"), false);

        await clock.advance(1001);

        assert.equal(await store.acquire("k", "b", 1000), true, "an expired lock is free");

        assert.equal(await store.release("k", "b"), true);
    });
});
