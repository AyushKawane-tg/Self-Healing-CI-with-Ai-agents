import type { RepairJobPayload } from "../domain/repair-job.js";

import type { JobQueue, QueueDepth } from "../queue/job-queue.js";

import type { DataStore, JobEntity } from "../repositories/repository.interfaces.js";

// The average duration uses the newest attempts only. The store's list() has no
// aggregate query, so a full scan would grow with the history.
export const DURATION_SAMPLE_SIZE = 100;

export interface MetricsSummary {

    // Every job row. Each job is one failed pipeline run that the service accepted.
    totalFailures: number;

    // Jobs whose repair passed validation: awaiting approval or already approved.
    successfulRepairs: number;

    rejectedRepairs: number;

    pendingApprovals: number;

    // successfulRepairs divided by totalFailures, from 0 to 1. Null when there are no jobs.
    successRate: number | null;

    // Mean durationMs of the newest attempts. Null when no attempt exists.
    averageDurationMs: number | null;

    durationSampleSize: number;

    queue: QueueDepth;

    generatedAt: string;
}

export class MetricsController {

    constructor(

        private readonly store: DataStore,

        private readonly queue: JobQueue<RepairJobPayload>,

        private readonly clock: () => number
    ) {}

    async summary(): Promise<MetricsSummary> {

        const [

            totalFailures,

            approved,

            awaitingApproval,

            rejectedRepairs,

            attempts,

            queue
        ] = await Promise.all([

            this.countJobs({}),

            this.countJobs({ state: "approved" }),

            this.countJobs({ state: "awaiting_human_approval" }),

            this.countJobs({ state: "rejected" }),

            this.store.attempts.list({ limit: DURATION_SAMPLE_SIZE, offset: 0 }),

            this.queue.depth()
        ]);

        const successfulRepairs = approved + awaitingApproval;

        const durations = attempts.items.map(attempt => attempt.durationMs);

        return {

            totalFailures,

            successfulRepairs,

            rejectedRepairs,

            pendingApprovals: awaitingApproval,

            successRate: totalFailures === 0 ? null : successfulRepairs / totalFailures,

            averageDurationMs: durations.length === 0

                ? null

                : durations.reduce((sum, value) => sum + value, 0) / durations.length,

            durationSampleSize: durations.length,

            queue,

            generatedAt: new Date(this.clock()).toISOString()
        };
    }

    private async countJobs(where: Partial<JobEntity>): Promise<number> {

        // A page of one row is enough to read the total.
        const page = await this.store.jobs.list({ where, limit: 1, offset: 0 });

        return page.total;
    }
}
