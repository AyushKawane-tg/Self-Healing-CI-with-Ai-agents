import { randomUUID } from "node:crypto";

import {
    assertTransition,
    type JobState
} from "../domain/job-state-machine.js";

import type {
    AuditEntity,
    DataStore,
    JobEntity
} from "../repositories/repository.interfaces.js";

export class JobNotFoundError extends Error {

    constructor(jobId: string) {

        super(`Job ${jobId} does not exist`);

        this.name = "JobNotFoundError";
    }
}

export interface JobFieldPatch {

    reason?: string | null;

    validatedPatchSha256?: string | null;
}

// Moves a job to a new state. The state machine checks the move first, and the
// replace is conditional on the version that was read (optimistic concurrency). A
// concurrent writer makes the replace fail with version_conflict.
export async function transitionJob(

    store: DataStore,

    jobId: string,

    to: JobState,

    now: string,

    patch: JobFieldPatch = {}

): Promise<JobEntity> {

    const job = await store.jobs.get(jobId);

    if (job === null) {

        throw new JobNotFoundError(jobId);
    }

    assertTransition(job.state, to);

    return store.jobs.replace(

        { ...job, ...patch, state: to, updatedAt: now },

        job.version
    );
}

export interface AuditInput {

    actor: string;

    action: string;

    jobId: string | null;

    detail: string;

    at: string;
}

export async function recordAudit(store: DataStore, input: AuditInput): Promise<AuditEntity> {

    return store.auditLogs.insert({

        id: randomUUID(),

        actor: input.actor,

        action: input.action,

        jobId: input.jobId,

        detail: input.detail,

        at: input.at
    });
}
