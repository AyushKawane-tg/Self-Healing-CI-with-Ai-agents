import type { Page, QueueStatusDto } from "../api/contract.js";

import type { RepairJobPayload } from "../domain/repair-job.js";

import type { JobQueue } from "../queue/job-queue.js";

import type {
    AuditEntity,
    DataStore
} from "../repositories/repository.interfaces.js";

import type { PageQuery } from "./jobs.controller.js";

// Queue status and audit history for the dashboard.
export class OpsController {

    constructor(

        private readonly store: DataStore,

        private readonly queue: JobQueue<RepairJobPayload>,

        private readonly clock: () => number
    ) {}

    async queueStatus(): Promise<QueueStatusDto> {

        return {

            depth: await this.queue.depth(),

            // The queue port has no worker registry, so the count is not known here.
            workers: null,

            workersReason: "The queue port does not report worker counts",

            generatedAt: new Date(this.clock()).toISOString()
        };
    }

    audit(page: PageQuery, jobId: string | undefined): Promise<Page<AuditEntity>> {

        return this.store.auditLogs.list({

            where: jobId === undefined ? {} : { jobId },

            limit: page.limit,

            offset: page.offset
        });
    }
}
