// Port for asynchronous repair jobs. Every method is async, so an adapter backed
// by a network store (BullMQ over Redis, planned) fits without changing callers.
//
// Delivery is at least once. A reservation holds a lease. A worker that stops
// heartbeating loses the lease, and the job becomes available again. Enqueue is
// idempotent per key.

export interface QueueReservation<P> {

    key: string;

    payload: P;

    // 1 for the first reservation. Counts reservations, not completions.
    attempt: number;

    leaseToken: string;

    leaseExpiresAt: number;
}

export interface HeartbeatResult {

    // False when the lease expired or belongs to another worker.
    leaseValid: boolean;

    // True after cancel() was called for an item this worker holds.
    cancelRequested: boolean;
}

// retry_scheduled: the item waits for its backoff. dead_lettered: attempts are used up.
// cancelled: a cancel was requested while the item was active.
export type NackOutcome = "retry_scheduled" | "dead_lettered" | "cancelled";

export interface QueueDepth {

    waiting: number;

    active: number;

    deadLetter: number;
}

export interface EnqueueResult {

    key: string;

    // False when the key was already present. The existing item is kept.
    created: boolean;
}

export interface ReserveOptions {

    workerId: string;

    leaseMs: number;
}

// Thrown when ack, nack, release, or a finalizing call names a lease that is no longer
// held. The caller must not treat the job as finished.
export class LeaseLostError extends Error {

    constructor(key: string) {

        super(`Lease for queue item ${key} is no longer held`);

        this.name = "LeaseLostError";
    }
}

// Thrown by enqueue when the number of waiting items has reached the configured maximum.
// A new key is refused. An existing key still returns created: false.
export class QueueFullError extends Error {

    constructor(readonly maxWaiting: number) {

        super(`Queue is full: ${maxWaiting} items are already waiting`);

        this.name = "QueueFullError";
    }
}

export interface JobQueue<P> {

    enqueue(key: string, payload: P): Promise<EnqueueResult>;

    reserve(options: ReserveOptions): Promise<QueueReservation<P> | null>;

    heartbeat(key: string, leaseToken: string, leaseMs: number): Promise<HeartbeatResult>;

    // Marks the item done.
    ack(key: string, leaseToken: string): Promise<void>;

    // Counts the attempt. Schedules a retry with backoff, or dead-letters the item.
    nack(key: string, leaseToken: string, reason: string): Promise<NackOutcome>;

    // Returns the item to waiting without counting the reservation. Used on shutdown.
    release(key: string, leaseToken: string): Promise<void>;

    // Returns true when the cancel was accepted. Waiting items are cancelled at once.
    // Active items are flagged, and their worker sees the flag on its next heartbeat.
    cancel(key: string): Promise<boolean>;

    // Puts a done or dead-lettered item back to waiting with a fresh attempt count.
    requeue(key: string): Promise<boolean>;

    // Returns expired leases to waiting, or dead-letters them after the last attempt.
    requeueExpired(): Promise<number>;

    depth(): Promise<QueueDepth>;
}
