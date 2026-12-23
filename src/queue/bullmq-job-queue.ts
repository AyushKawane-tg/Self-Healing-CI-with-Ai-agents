import { randomUUID } from "node:crypto";

import { backoffDelayMs } from "../services/retry.service.js";

import {
    ADMIN_TOKEN,
    type BullMqPort,
    type PortJob,
    type QueueItemData
} from "./bullmq-port.js";

import {
    LeaseLostError,
    QueueFullError,
    type EnqueueResult,
    type HeartbeatResult,
    type JobQueue,
    type NackOutcome,
    type QueueDepth,
    type QueueReservation,
    type ReserveOptions
} from "./job-queue.js";

import type { LockStore } from "./lock-store.js";

// JobQueue on top of BullMQ's manual processing, through BullMqPort. Same semantics as
// MemoryJobQueue: idempotent enqueue, leases with heartbeat, retry with backoff, dead
// letter, cancel, crash recovery and backpressure. Verified against a fake port only,
// unless tests/integration/queue-contract-redis.test.ts ran against a real Redis.
//
// Known differences from the memory queue:
// - A waiting item that was cancelled still counts in depth().waiting until a worker
//   reserves and discards it.
// - When an item needs a repo lock that another worker holds, reserve() returns null for
//   that call and puts the item back, so one blocked item can delay the head of the queue.

export interface BullMqJobQueueOptions<P> {

    port: BullMqPort<ItemData<P>>;

    maxAttempts: number;

    backoffBaseMs: number;

    backoffMaxMs: number;

    maxWaiting?: number;

    // Distributed lock per repository or branch. Both must be given to enable locking.
    lockStore?: LockStore;

    lockKeyOf?: (payload: P) => string | null;

    clock?: () => number;

    random?: () => number;

    newToken?: () => string;
}

export type ItemData<P> = QueueItemData<P> & { leaseToken: string | null };

const MAX_SKIPPED_CANCELLED = 20;

export class BullMqJobQueue<P> implements JobQueue<P> {

    private readonly port: BullMqPort<ItemData<P>>;

    private readonly clock: () => number;

    private readonly random: () => number;

    private readonly newToken: () => string;

    constructor(private readonly options: BullMqJobQueueOptions<P>) {

        if (!Number.isInteger(options.maxAttempts) || options.maxAttempts < 1) {

            throw new RangeError("maxAttempts must be a positive integer");
        }

        this.port = options.port;

        this.clock = options.clock ?? Date.now;

        this.random = options.random ?? Math.random;

        this.newToken = options.newToken ?? randomUUID;
    }

    private async releaseRepoLock(data: ItemData<P>): Promise<void> {

        if (this.options.lockStore !== undefined && data.lockKey !== null && data.leaseToken !== null) {

            await this.options.lockStore.release(data.lockKey, data.leaseToken);
        }
    }

    // Returns the job when it is active under this token. Throws LeaseLostError otherwise.
    private async requireLease(key: string, leaseToken: string): Promise<PortJob<ItemData<P>>> {

        const job = await this.port.getJob(key);

        if (job === null || job.state !== "active" || job.data.leaseToken !== leaseToken) {

            throw new LeaseLostError(key);
        }

        return job;
    }

    // Runs a BullMQ state move. A rejection means the lock expired or changed hands.
    private async move(key: string, action: () => Promise<void>): Promise<void> {

        try {

            await action();

        } catch {

            throw new LeaseLostError(key);
        }
    }

    async enqueue(key: string, payload: P): Promise<EnqueueResult> {

        if ((await this.port.getJob(key)) !== null) {

            return { key, created: false };
        }

        if (this.options.maxWaiting !== undefined) {

            const { waiting } = await this.depth();

            if (waiting >= this.options.maxWaiting) {

                throw new QueueFullError(this.options.maxWaiting);
            }
        }

        const created = await this.port.add(key, {

            payload,

            attempts: 0,

            cancelRequested: false,

            lastError: null,

            lockKey: this.options.lockKeyOf?.(payload) ?? null,

            leaseToken: null
        });

        return { key, created };
    }

    async reserve(options: ReserveOptions): Promise<QueueReservation<P> | null> {

        await this.requeueExpired();

        for (let skipped = 0; skipped <= MAX_SKIPPED_CANCELLED; skipped += 1) {

            const token = this.newToken();

            const job = await this.port.fetchNext(token, options.leaseMs);

            if (job === null) {

                return null;
            }

            if (job.data.cancelRequested) {

                // Cancelled while waiting. Finish it so it never runs.
                await this.port.moveToCompleted(job.key, token);

                continue;
            }

            if (this.options.lockStore !== undefined && job.data.lockKey !== null) {

                const held = await this.options.lockStore.acquire(job.data.lockKey, token, options.leaseMs);

                if (!held) {

                    await this.port.moveToWait(job.key, token);

                    return null;
                }
            }

            const data: ItemData<P> = { ...job.data, attempts: job.data.attempts + 1, leaseToken: token };

            await this.port.updateData(job.key, data);

            return {

                key: job.key,

                payload: data.payload,

                attempt: data.attempts,

                leaseToken: token,

                leaseExpiresAt: this.clock() + options.leaseMs
            };
        }

        return null;
    }

    async heartbeat(key: string, leaseToken: string, leaseMs: number): Promise<HeartbeatResult> {

        const job = await this.port.getJob(key);

        if (job === null) {

            return { leaseValid: false, cancelRequested: false };
        }

        const cancelRequested = job.data.cancelRequested;

        if (job.state !== "active" || job.data.leaseToken !== leaseToken) {

            return { leaseValid: false, cancelRequested };
        }

        if (!(await this.port.extendLock(key, leaseToken, leaseMs))) {

            return { leaseValid: false, cancelRequested };
        }

        if (this.options.lockStore !== undefined && job.data.lockKey !== null) {

            await this.options.lockStore.acquire(job.data.lockKey, leaseToken, leaseMs);
        }

        return { leaseValid: true, cancelRequested };
    }

    async ack(key: string, leaseToken: string): Promise<void> {

        const job = await this.requireLease(key, leaseToken);

        await this.move(key, () => this.port.moveToCompleted(key, leaseToken));

        await this.releaseRepoLock(job.data);
    }

    async nack(key: string, leaseToken: string, reason: string): Promise<NackOutcome> {

        const job = await this.requireLease(key, leaseToken);

        const data: ItemData<P> = { ...job.data, lastError: reason };

        await this.port.updateData(key, data);

        let outcome: NackOutcome;

        if (data.cancelRequested) {

            await this.move(key, () => this.port.moveToCompleted(key, leaseToken));

            outcome = "cancelled";

        } else if (data.attempts >= this.options.maxAttempts) {

            await this.move(key, () => this.port.moveToFailed(key, leaseToken, reason));

            outcome = "dead_lettered";

        } else {

            const until = this.clock() + backoffDelayMs(data.attempts, this.random, {

                backoffBaseMs: this.options.backoffBaseMs,

                backoffMaxMs: this.options.backoffMaxMs
            });

            await this.move(key, () => this.port.moveToDelayed(key, leaseToken, until));

            outcome = "retry_scheduled";
        }

        await this.releaseRepoLock(data);

        return outcome;
    }

    async release(key: string, leaseToken: string): Promise<void> {

        const job = await this.requireLease(key, leaseToken);

        // The reservation never ran the job, so it does not count.
        await this.port.updateData(key, {

            ...job.data,

            attempts: Math.max(0, job.data.attempts - 1),

            leaseToken: null
        });

        await this.move(key, () => this.port.moveToWait(key, leaseToken));

        await this.releaseRepoLock(job.data);
    }

    async cancel(key: string): Promise<boolean> {

        const job = await this.port.getJob(key);

        if (job === null || job.data.cancelRequested) {

            return false;
        }

        if (job.state !== "waiting" && job.state !== "delayed" && job.state !== "active") {

            return false;
        }

        await this.port.updateData(key, { ...job.data, cancelRequested: true });

        return true;
    }

    async requeue(key: string): Promise<boolean> {

        const job = await this.port.getJob(key);

        if (job === null || job.data.cancelRequested) {

            return false;
        }

        if (job.state !== "completed" && job.state !== "failed") {

            return false;
        }

        await this.port.updateData(key, {

            ...job.data,

            attempts: 0,

            lastError: null,

            leaseToken: null
        });

        return await this.port.retryFinished(key);
    }

    async requeueExpired(): Promise<number> {

        const expired = await this.port.listExpired();

        let recovered = 0;

        for (const job of expired) {

            try {

                if (job.data.cancelRequested) {

                    await this.port.moveToCompleted(job.key, ADMIN_TOKEN);

                } else if (job.data.attempts >= this.options.maxAttempts) {

                    await this.port.updateData(job.key, { ...job.data, lastError: "lease expired after the final attempt" });

                    await this.port.moveToFailed(job.key, ADMIN_TOKEN, "lease expired after the final attempt");

                } else {

                    await this.port.updateData(job.key, { ...job.data, lastError: "lease expired", leaseToken: null });

                    await this.port.moveToWait(job.key, ADMIN_TOKEN);
                }

                recovered += 1;

            } catch {

                // Another process recovered it first.
            }
        }

        return recovered;
    }

    async depth(): Promise<QueueDepth> {

        const counts = await this.port.counts();

        return {

            waiting: counts.waiting + counts.delayed,

            active: counts.active,

            deadLetter: counts.failed
        };
    }
}
