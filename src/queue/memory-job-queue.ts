import { randomUUID } from "node:crypto";

import { backoffDelayMs } from "../services/retry.service.js";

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

// Single-process reference adapter. Items live in this process's memory, so a restart
// drops them, and two processes never see each other's items. Use it for local runs
// and tests. The BullMQ adapter (Redis) is the multi-process implementation (BLOCKED).

export interface MemoryJobQueueOptions {

    // Reservations allowed per item before it is dead-lettered.
    maxAttempts: number;

    backoffBaseMs: number;

    backoffMaxMs: number;

    // Backpressure: enqueue of a new key throws QueueFullError at this many waiting items.
    maxWaiting?: number;

    clock?: () => number;

    random?: () => number;

    newToken?: () => string;
}

type ItemState = "waiting" | "active" | "done" | "dead" | "cancelled";

interface Lease {

    token: string;

    workerId: string;

    expiresAt: number;
}

interface Item<P> {

    key: string;

    payload: P;

    state: ItemState;

    attempts: number;

    availableAt: number;

    lease: Lease | null;

    cancelRequested: boolean;

    lastError: string | null;
}

export class MemoryJobQueue<P> implements JobQueue<P> {

    private readonly items = new Map<string, Item<P>>();

    private readonly options: Required<Omit<MemoryJobQueueOptions, "maxWaiting">> & { maxWaiting?: number };

    constructor(options: MemoryJobQueueOptions) {

        if (!Number.isInteger(options.maxAttempts) || options.maxAttempts < 1) {

            throw new RangeError("maxAttempts must be a positive integer");
        }

        this.options = {

            ...options,

            clock: options.clock ?? Date.now,

            random: options.random ?? Math.random,

            newToken: options.newToken ?? randomUUID
        };
    }

    private now(): number {

        return this.options.clock();
    }

    private assertLease(key: string, leaseToken: string): Item<P> {

        const item = this.items.get(key);

        if (
            item === undefined ||
            item.state !== "active" ||
            item.lease === null ||
            item.lease.token !== leaseToken
        ) {

            throw new LeaseLostError(key);
        }

        return item;
    }

    async enqueue(key: string, payload: P): Promise<EnqueueResult> {

        if (this.items.has(key)) {

            return { key, created: false };
        }

        if (this.options.maxWaiting !== undefined) {

            const { waiting } = await this.depth();

            if (waiting >= this.options.maxWaiting) {

                throw new QueueFullError(this.options.maxWaiting);
            }
        }

        this.items.set(key, {

            key,

            payload,

            state: "waiting",

            attempts: 0,

            availableAt: this.now(),

            lease: null,

            cancelRequested: false,

            lastError: null
        });

        return { key, created: true };
    }

    async reserve(options: ReserveOptions): Promise<QueueReservation<P> | null> {

        await this.requeueExpired();

        const now = this.now();

        for (const item of this.items.values()) {

            if (item.state !== "waiting" || item.availableAt > now || item.cancelRequested) {

                continue;
            }

            item.attempts += 1;

            item.state = "active";

            item.lease = {

                token: this.options.newToken(),

                workerId: options.workerId,

                expiresAt: now + options.leaseMs
            };

            return {

                key: item.key,

                payload: item.payload,

                attempt: item.attempts,

                leaseToken: item.lease.token,

                leaseExpiresAt: item.lease.expiresAt
            };
        }

        return null;
    }

    async heartbeat(key: string, leaseToken: string, leaseMs: number): Promise<HeartbeatResult> {

        const item = this.items.get(key);

        const now = this.now();

        if (
            item === undefined ||
            item.state !== "active" ||
            item.lease === null ||
            item.lease.token !== leaseToken ||
            item.lease.expiresAt <= now
        ) {

            return { leaseValid: false, cancelRequested: item?.cancelRequested ?? false };
        }

        item.lease.expiresAt = now + leaseMs;

        return { leaseValid: true, cancelRequested: item.cancelRequested };
    }

    async ack(key: string, leaseToken: string): Promise<void> {

        const item = this.assertLease(key, leaseToken);

        item.state = "done";

        item.lease = null;
    }

    async nack(key: string, leaseToken: string, reason: string): Promise<NackOutcome> {

        const item = this.assertLease(key, leaseToken);

        item.lease = null;

        item.lastError = reason;

        if (item.cancelRequested) {

            item.state = "cancelled";

            return "cancelled";
        }

        if (item.attempts >= this.options.maxAttempts) {

            item.state = "dead";

            return "dead_lettered";
        }

        item.state = "waiting";

        item.availableAt = this.now() + backoffDelayMs(

            item.attempts,

            this.options.random,

            {
                backoffBaseMs: this.options.backoffBaseMs,

                backoffMaxMs: this.options.backoffMaxMs
            }
        );

        return "retry_scheduled";
    }

    async release(key: string, leaseToken: string): Promise<void> {

        const item = this.assertLease(key, leaseToken);

        item.lease = null;

        // The reservation never ran the job, so it does not count.
        item.attempts = Math.max(0, item.attempts - 1);

        item.state = "waiting";

        item.availableAt = this.now();
    }

    async cancel(key: string): Promise<boolean> {

        const item = this.items.get(key);

        if (item === undefined) {

            return false;
        }

        if (item.state === "waiting") {

            item.state = "cancelled";

            return true;
        }

        if (item.state === "active") {

            item.cancelRequested = true;

            return true;
        }

        return false;
    }

    async requeue(key: string): Promise<boolean> {

        const item = this.items.get(key);

        if (item === undefined || (item.state !== "dead" && item.state !== "done")) {

            return false;
        }

        item.state = "waiting";

        item.attempts = 0;

        item.availableAt = this.now();

        item.lastError = null;

        return true;
    }

    async requeueExpired(): Promise<number> {

        const now = this.now();

        let recovered = 0;

        for (const item of this.items.values()) {

            if (item.state !== "active" || item.lease === null || item.lease.expiresAt > now) {

                continue;
            }

            recovered += 1;

            item.lease = null;

            if (item.cancelRequested) {

                item.state = "cancelled";

                continue;
            }

            if (item.attempts >= this.options.maxAttempts) {

                item.state = "dead";

                item.lastError = "lease expired after the final attempt";

                continue;
            }

            item.state = "waiting";

            item.availableAt = now;

            item.lastError = "lease expired";
        }

        return recovered;
    }

    async depth(): Promise<QueueDepth> {

        const depth: QueueDepth = { waiting: 0, active: 0, deadLetter: 0 };

        for (const item of this.items.values()) {

            if (item.state === "waiting") {

                depth.waiting += 1;
            } else if (item.state === "active") {

                depth.active += 1;
            } else if (item.state === "dead") {

                depth.deadLetter += 1;
            }
        }

        return depth;
    }
}
