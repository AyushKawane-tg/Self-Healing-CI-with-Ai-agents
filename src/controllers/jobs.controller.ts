import { randomUUID } from "node:crypto";

import { ApiError } from "../api/middleware/error-handler.js";

import type { Principal } from "../api/middleware/auth.js";

import {
    RETRYABLE_STATES
} from "../domain/job-state-machine.js";

import type { RepairJobPayload } from "../domain/repair-job.js";

import type { JobQueue } from "../queue/job-queue.js";

import type {
    AttemptEntity,
    DataStore,
    JobEntity,
    Page,
    ReportEntity
} from "../repositories/repository.interfaces.js";

import {
    JobNotFoundError,
    recordAudit,
    transitionJob
} from "../services/job-lifecycle.service.js";

export interface PageQuery {

    limit: number;

    offset: number;
}

export type ApprovalDecision = "approved" | "rejected";

export class JobsController {

    constructor(

        private readonly store: DataStore,

        private readonly queue: JobQueue<RepairJobPayload>,

        private readonly clock: () => number
    ) {}

    list(page: PageQuery): Promise<Page<JobEntity>> {

        return this.store.jobs.list({ limit: page.limit, offset: page.offset });
    }

    async get(jobId: string): Promise<JobEntity> {

        const job = await this.store.jobs.get(jobId);

        if (job === null) {

            throw new JobNotFoundError(jobId);
        }

        return job;
    }

    async attempts(jobId: string, page: PageQuery): Promise<Page<AttemptEntity>> {

        await this.get(jobId);

        return this.store.attempts.list({

            where: { jobId },

            limit: page.limit,

            offset: page.offset
        });
    }

    async report(jobId: string): Promise<ReportEntity> {

        await this.get(jobId);

        const report = await this.store.reports.get(jobId);

        if (report === null) {

            throw new ApiError(404, "report_not_found", "No report exists for this job yet");
        }

        return report;
    }

    async retry(principal: Principal, jobId: string): Promise<JobEntity> {

        const job = await this.get(jobId);

        if (!RETRYABLE_STATES.includes(job.state)) {

            throw new ApiError(409, "not_retryable", `A job in state ${job.state} cannot be retried`);
        }

        const now = new Date(this.clock()).toISOString();

        const updated = await transitionJob(this.store, jobId, "queued", now, { reason: null });

        if (!(await this.queue.requeue(job.idempotencyKey))) {

            throw new ApiError(409, "queue_item_unavailable", "The queue item for this job cannot be re-queued");
        }

        await recordAudit(this.store, {

            actor: principal.keyId,

            action: "job.retry",

            jobId,

            detail: `re-queued from ${job.state}`,

            at: now
        });

        return updated;
    }

    async cancel(principal: Principal, jobId: string): Promise<JobEntity> {

        const job = await this.get(jobId);

        const now = new Date(this.clock()).toISOString();

        // An illegal transition throws here, before the queue is touched.
        const updated = await transitionJob(this.store, jobId, "cancelled", now);

        // A waiting item is removed. An active item is flagged, and its worker aborts.
        await this.queue.cancel(job.idempotencyKey);

        await recordAudit(this.store, {

            actor: principal.keyId,

            action: "job.cancel",

            jobId,

            detail: `cancelled from ${job.state}`,

            at: now
        });

        return updated;
    }

    // Approves or rejects a job whose validated patch is waiting for a person. The
    // hash must match the stored validated patch, so the decision applies to one exact patch.
    async decide(

        principal: Principal,

        jobId: string,

        validatedPatchSha256: string,

        decision: ApprovalDecision
    ): Promise<JobEntity> {

        const job = await this.get(jobId);

        if (job.state !== "awaiting_human_approval") {

            throw new ApiError(

                409,

                "not_awaiting_approval",

                `The job is in state ${job.state}. Decisions need awaiting_human_approval.`
            );
        }

        if (job.validatedPatchSha256 === null || job.validatedPatchSha256 !== validatedPatchSha256) {

            throw new ApiError(

                409,

                "patch_hash_mismatch",

                "validatedPatchSha256 does not match the validated patch for this job"
            );
        }

        const now = new Date(this.clock()).toISOString();

        const updated = await transitionJob(this.store, jobId, decision, now);

        await this.store.approvals.insert({

            id: randomUUID(),

            jobId,

            decision,

            actor: principal.keyId,

            validatedPatchSha256,

            decidedAt: now
        });

        await recordAudit(this.store, {

            actor: principal.keyId,

            action: `job.${decision}`,

            jobId,

            detail: `validated patch ${validatedPatchSha256}`,

            at: now
        });

        return updated;
    }
}
