import {
    ADMIN_TOKEN,
    type BullMqPort,
    type PortCounts,
    type PortJob,
    type PortJobState
} from "../../../src/queue/bullmq-port.js";

interface FakeJob<D> {

    key: string;

    data: D;

    state: PortJobState;

    availableAt: number;

    lock: { token: string; expiresAt: number } | null;
}

// In-memory stand-in for BullMQ's manual processing, with a controllable clock. It mimics
// the parts BullMqJobQueue relies on: job ID as idempotency key, lock ownership and expiry,
// delayed promotion. It proves the queue logic only. It does not prove Redis behavior.
export class FakeBullMqPort<D> implements BullMqPort<D> {

    private readonly jobs = new Map<string, FakeJob<D>>();

    constructor(private readonly clock: () => number) {}

    private view(job: FakeJob<D>): PortJob<D> {

        return { key: job.key, data: structuredClone(job.data), state: job.state };
    }

    private lockedBy(key: string, token: string): FakeJob<D> {

        const job = this.jobs.get(key);

        if (job === undefined || job.state !== "active") {

            throw new Error(`Job ${key} is not active`);
        }

        if (token !== ADMIN_TOKEN && (job.lock === null || job.lock.token !== token || job.lock.expiresAt <= this.clock())) {

            throw new Error(`Missing lock for job ${key}`);
        }

        return job;
    }

    async add(key: string, data: D): Promise<boolean> {

        if (this.jobs.has(key)) {

            return false;
        }

        this.jobs.set(key, { key, data: structuredClone(data), state: "waiting", availableAt: this.clock(), lock: null });

        return true;
    }

    async fetchNext(token: string, lockMs: number): Promise<PortJob<D> | null> {

        const now = this.clock();

        for (const job of this.jobs.values()) {

            if (job.state === "delayed" && job.availableAt <= now) {

                job.state = "waiting";
            }
        }

        for (const job of this.jobs.values()) {

            if (job.state === "waiting") {

                job.state = "active";

                job.lock = { token, expiresAt: now + lockMs };

                return this.view(job);
            }
        }

        return null;
    }

    async getJob(key: string): Promise<PortJob<D> | null> {

        const job = this.jobs.get(key);

        return job === undefined ? null : this.view(job);
    }

    async updateData(key: string, data: D): Promise<void> {

        const job = this.jobs.get(key);

        if (job !== undefined) {

            job.data = structuredClone(data);
        }
    }

    async extendLock(key: string, token: string, lockMs: number): Promise<boolean> {

        try {

            const job = this.lockedBy(key, token);

            job.lock = { token, expiresAt: this.clock() + lockMs };

            return true;

        } catch {

            return false;
        }
    }

    async moveToCompleted(key: string, token: string): Promise<void> {

        const job = this.lockedBy(key, token);

        job.state = "completed";

        job.lock = null;
    }

    async moveToFailed(key: string, token: string): Promise<void> {

        const job = this.lockedBy(key, token);

        job.state = "failed";

        job.lock = null;
    }

    async moveToDelayed(key: string, token: string, untilMs: number): Promise<void> {

        const job = this.lockedBy(key, token);

        job.state = "delayed";

        job.availableAt = untilMs;

        job.lock = null;
    }

    async moveToWait(key: string, token: string): Promise<void> {

        const job = this.lockedBy(key, token);

        job.state = "waiting";

        job.lock = null;
    }

    async listExpired(): Promise<PortJob<D>[]> {

        const now = this.clock();

        return [...this.jobs.values()]

            .filter(job => job.state === "active" && (job.lock === null || job.lock.expiresAt <= now))

            .map(job => this.view(job));
    }

    async retryFinished(key: string): Promise<boolean> {

        const job = this.jobs.get(key);

        if (job === undefined || (job.state !== "completed" && job.state !== "failed")) {

            return false;
        }

        job.state = "waiting";

        job.availableAt = this.clock();

        return true;
    }

    async counts(): Promise<PortCounts> {

        const counts: PortCounts = { waiting: 0, active: 0, delayed: 0, failed: 0 };

        for (const job of this.jobs.values()) {

            if (job.state === "waiting" || job.state === "active" || job.state === "delayed" || job.state === "failed") {

                counts[job.state] += 1;
            }
        }

        return counts;
    }

    async close(): Promise<void> {

        this.jobs.clear();
    }
}
