import type { Redis } from "ioredis";

import { Queue, Worker, type ConnectionOptions, type Job } from "bullmq";

// The port BullMqJobQueue codes against. It mirrors BullMQ's manual job processing
// (Worker.getNextJob, job.extendLock, job.moveTo*), so the queue semantics live in
// BullMqJobQueue and run unchanged against a fake in unit tests.
//
// The real adapter below has NOT run against a Redis server in this repository. Only the
// fake port ran. See tests/integration/queue-contract-redis.test.ts for the real check.

// The data stored with every BullMQ job.
export interface QueueItemData<P> {

    payload: P;

    // Reservations started and not released. Counts toward maxAttempts.
    attempts: number;

    cancelRequested: boolean;

    lastError: string | null;

    // Key of the distributed repo lock this item needs, or null.
    lockKey: string | null;
}

export type PortJobState = "waiting" | "active" | "delayed" | "completed" | "failed" | "unknown";

export interface PortJob<D> {

    key: string;

    data: D;

    state: PortJobState;
}

export interface PortCounts {

    waiting: number;

    active: number;

    delayed: number;

    failed: number;
}

export interface BullMqPort<D> {

    // Adds a job whose BullMQ job ID is the key. Returns false when the key already exists.
    add(key: string, data: D): Promise<boolean>;

    // Moves the next available job to active under the lock token. Returns null if none.
    fetchNext(token: string, lockMs: number): Promise<PortJob<D> | null>;

    getJob(key: string): Promise<PortJob<D> | null>;

    updateData(key: string, data: D): Promise<void>;

    // False when the lock is not held under this token.
    extendLock(key: string, token: string, lockMs: number): Promise<boolean>;

    // Each of these throws when the lock is not held under the token.
    moveToCompleted(key: string, token: string): Promise<void>;

    moveToFailed(key: string, token: string, reason: string): Promise<void>;

    moveToDelayed(key: string, token: string, untilMs: number): Promise<void>;

    moveToWait(key: string, token: string): Promise<void>;

    // Active jobs whose lock has expired (a crashed worker). Callers then recover them
    // with moveToWait or moveToFailed using the token ADMIN_TOKEN.
    listExpired(): Promise<PortJob<D>[]>;

    // Moves a completed or failed job back to waiting. False if it is in neither state.
    retryFinished(key: string): Promise<boolean>;

    counts(): Promise<PortCounts>;

    close(): Promise<void>;
}

// BullMQ accepts "0" as a token that skips the lock ownership check.
export const ADMIN_TOKEN = "0";

export interface RedisBullMqPortOptions {

    queueName: string;

    connection: ConnectionOptions;

    // A separate ioredis client, used to read lock keys when looking for expired leases.
    redis: Redis;

    // Lock duration the worker starts with. extendLock changes it per job.
    lockMs: number;

    prefix?: string;
}

// Real adapter over the bullmq package. Not verified against a server here.
export class RedisBullMqPort<D extends object> implements BullMqPort<D> {

    private readonly queue: Queue;

    private readonly worker: Worker;

    constructor(private readonly options: RedisBullMqPortOptions) {

        const shared = { connection: options.connection, ...(options.prefix === undefined ? {} : { prefix: options.prefix }) };

        this.queue = new Queue(options.queueName, shared);

        // autorun false: this process pulls jobs itself with getNextJob.
        this.worker = new Worker(options.queueName, undefined, {

            ...shared,

            autorun: false,

            lockDuration: options.lockMs
        });
    }

    private async toPortJob(job: Job | undefined, state?: PortJobState): Promise<PortJob<D> | null> {

        if (job === undefined || job.id === undefined) {

            return null;
        }

        return { key: job.id, data: job.data as D, state: state ?? await job.getState() as PortJobState };
    }

    async add(key: string, data: D): Promise<boolean> {

        const existing = await this.queue.getJob(key);

        if (existing !== undefined) {

            return false;
        }

        // attempts: 1 and no removal flags, so finished jobs stay and keep the key reserved.
        await this.queue.add("repair", data, { jobId: key, attempts: 1 });

        return true;
    }

    async fetchNext(token: string, lockMs: number): Promise<PortJob<D> | null> {

        const job = await this.worker.getNextJob(token);

        if (job === undefined || job === null) {

            return null;
        }

        // The worker's default lock is lockMs from construction. Apply the caller's value.
        // extendLock resolves to 0 when the lock is already gone. Treat that as no job; the
        // stalled-job recovery in requeueExpired picks it up later.
        if ((await job.extendLock(token, lockMs)) !== 1) {

            return null;
        }

        return this.toPortJob(job, "active");
    }

    async getJob(key: string): Promise<PortJob<D> | null> {

        return this.toPortJob(await this.queue.getJob(key));
    }

    async updateData(key: string, data: D): Promise<void> {

        const job = await this.queue.getJob(key);

        if (job !== undefined) {

            await job.updateData(data);
        }
    }

    async extendLock(key: string, token: string, lockMs: number): Promise<boolean> {

        const job = await this.queue.getJob(key);

        if (job === undefined) {

            return false;
        }

        try {

            // BullMQ resolves to 1 when extended and 0 when the lock expired or changed hands.
            // It does not throw in that case, so the result must be checked.
            return (await job.extendLock(token, lockMs)) === 1;

        } catch {

            return false;
        }
    }

    private async require(key: string): Promise<Job> {

        const job = await this.queue.getJob(key);

        if (job === undefined) {

            throw new Error(`Queue item ${key} does not exist`);
        }

        return job;
    }

    async moveToCompleted(key: string, token: string): Promise<void> {

        await (await this.require(key)).moveToCompleted("done", token, false);
    }

    async moveToFailed(key: string, token: string, reason: string): Promise<void> {

        await (await this.require(key)).moveToFailed(new Error(reason), token, false);
    }

    async moveToDelayed(key: string, token: string, untilMs: number): Promise<void> {

        await (await this.require(key)).moveToDelayed(untilMs, token);
    }

    async moveToWait(key: string, token: string): Promise<void> {

        await (await this.require(key)).moveToWait(token);
    }

    async listExpired(): Promise<PortJob<D>[]> {

        const expired: PortJob<D>[] = [];

        for (const job of await this.queue.getActive()) {

            if (job.id === undefined) {

                continue;
            }

            const lock = await this.options.redis.exists(`${this.queue.toKey(job.id)}:lock`);

            if (lock === 0) {

                expired.push({ key: job.id, data: job.data as D, state: "active" });
            }
        }

        return expired;
    }

    async retryFinished(key: string): Promise<boolean> {

        const job = await this.queue.getJob(key);

        if (job === undefined) {

            return false;
        }

        const state = await job.getState();

        if (state !== "completed" && state !== "failed") {

            return false;
        }

        await job.retry(state);

        return true;
    }

    async counts(): Promise<PortCounts> {

        const counts = await this.queue.getJobCounts("waiting", "active", "delayed", "failed");

        return {

            waiting: counts.waiting ?? 0,

            active: counts.active ?? 0,

            delayed: counts.delayed ?? 0,

            failed: counts.failed ?? 0
        };
    }

    async close(): Promise<void> {

        await this.worker.close();

        await this.queue.close();
    }
}
