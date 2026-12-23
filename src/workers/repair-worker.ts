import { join } from "node:path";

import {
    canTransition,
    type JobState
} from "../domain/job-state-machine.js";

import type { RepairJobPayload } from "../domain/repair-job.js";

import type { RepoConcurrency, RepoLease } from "../domain/repo-concurrency.js";

import {
    LeaseLostError,
    type JobQueue,
    type QueueReservation
} from "../queue/job-queue.js";

import {
    StoreError,
    type DataStore
} from "../repositories/repository.interfaces.js";

import {
    JobNotFoundError,
    transitionJob,
    type JobFieldPatch
} from "../services/job-lifecycle.service.js";

import { repairBranchName } from "../services/repository-checkout.service.js";

import { hashFileBytes } from "../utils/hash.util.js";

import {
    logger,
    type Logger
} from "../utils/logger.js";

import { redact } from "../utils/redact.util.js";

import type { WorkflowResult } from "../workflows/repair.workflow.js";

export interface RepairWorkerOptions {

    workerId: string;

    // How long a reservation lasts without a heartbeat.
    leaseMs: number;

    heartbeatMs: number;

    // Wall-clock limit for one job. Past it, the job is marked failed.
    jobDeadlineMs: number;

    // How long stop() waits for the running job before it aborts the job and re-queues it.
    shutdownDeadlineMs: number;

    pollIntervalMs: number;
}

export interface RepairWorkerDeps {

    queue: JobQueue<RepairJobPayload>;

    store: DataStore;

    // Runs the repair for one job. The signal aborts on deadline, cancel, or shutdown.
    runJob: (job: RepairJobPayload, signal: AbortSignal) => Promise<WorkflowResult>;

    concurrency?: RepoConcurrency;

    log?: Logger;
}

export type ProcessOutcome = "idle" | "processed" | "deferred";

type StopReason = "deadline" | "cancelled" | "shutdown" | "lease_lost";

interface ActiveRun {

    controller: AbortController;

    stopReason: StopReason | null;
}

// Resolves to null when the signal aborts first. The underlying promise keeps running
// until it settles, and its rejection is consumed so it cannot surface as unhandled.
async function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T | null> {

    if (signal.aborted) {

        promise.catch(() => undefined);

        return null;
    }

    let onAbort: () => void = () => undefined;

    const aborted = new Promise<null>(resolve => {

        onAbort = () => resolve(null);

        signal.addEventListener("abort", onAbort, { once: true });
    });

    try {

        return await Promise.race([promise, aborted]);

    } finally {

        signal.removeEventListener("abort", onAbort);
    }
}

// True when the promise settles within ms. The timer is cleared either way.
async function settlesWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {

    let timer: NodeJS.Timeout | undefined;

    const timeout = new Promise<false>(resolve => {

        timer = setTimeout(() => resolve(false), ms);
    });

    try {

        return await Promise.race([promise.then(() => true), timeout]);

    } finally {

        clearTimeout(timer);
    }
}

function insertIfAbsent(error: unknown): void {

    // A duplicate means an earlier run already wrote this record. The write is idempotent.
    if (error instanceof StoreError && error.code === "duplicate") {

        return;
    }

    throw error;
}

// Polls the queue and runs one job at a time. Heartbeats keep the lease alive, the
// deadline aborts a stuck run, and stop() drains or re-queues the active job.
//
// The state transitions here follow the job state machine. Intermediate workflow
// states (diagnosing, repairing, validating) are not reported yet, so a job goes from
// running straight to its final state.
export class RepairWorker {

    private loop: Promise<void> | null = null;

    private stopping = false;

    private current: ActiveRun | null = null;

    private inFlight: Promise<ProcessOutcome> | null = null;

    private wakeSleep: (() => void) | null = null;

    private readonly log: Logger;

    constructor(

        private readonly deps: RepairWorkerDeps,

        private readonly options: RepairWorkerOptions
    ) {

        this.log = deps.log ?? logger;
    }

    // Requeues leases that expired while a previous worker was down, then polls until stop().
    start(): Promise<void> {

        if (this.loop !== null) {

            throw new Error("The worker is already started");
        }

        this.loop = this.poll();

        return this.loop;
    }

    private async poll(): Promise<void> {

        const recovered = await this.deps.queue.requeueExpired();

        if (recovered > 0) {

            this.log.warn("Re-queued jobs whose lease expired", { count: recovered });
        }

        while (!this.stopping) {

            const outcome = await this.processOne();

            if (outcome !== "processed" && !this.stopping) {

                await this.pause(this.options.pollIntervalMs);
            }
        }
    }

    // Reserves at most one job and handles it. Exported so tests can drive the worker.
    async processOne(): Promise<ProcessOutcome> {

        const reservation = await this.deps.queue.reserve({

            workerId: this.options.workerId,

            leaseMs: this.options.leaseMs
        });

        if (reservation === null) {

            return "idle";
        }

        if (this.stopping) {

            await this.deps.queue.release(reservation.key, reservation.leaseToken);

            return "idle";
        }

        const run: ActiveRun = { controller: new AbortController(), stopReason: null };

        this.current = run;

        const attempt = this.handle(reservation, run);

        this.inFlight = attempt;

        try {

            return await attempt;

        } finally {

            this.current = null;

            if (this.inFlight === attempt) {

                this.inFlight = null;
            }
        }
    }

    // Stops taking work. A running job gets shutdownDeadlineMs to finish. After that it
    // is aborted and returned to the queue, so another worker can run it.
    async stop(): Promise<void> {

        this.stopping = true;

        this.wakeSleep?.();

        const pending = this.inFlight;

        if (pending !== null) {

            const finished = await settlesWithin(pending, this.options.shutdownDeadlineMs);

            if (!finished && this.current !== null) {

                this.current.stopReason ??= "shutdown";

                this.current.controller.abort(new Error("worker shutdown"));

                await pending;
            }
        }

        if (this.loop !== null) {

            await this.loop;
        }
    }

    private pause(ms: number): Promise<void> {

        return new Promise(resolve => {

            const timer = setTimeout(() => {

                this.wakeSleep = null;

                resolve();
            }, ms);

            this.wakeSleep = () => {

                clearTimeout(timer);

                this.wakeSleep = null;

                resolve();
            };
        });
    }

    private stopRun(run: ActiveRun, reason: StopReason): void {

        run.stopReason ??= reason;

        if (!run.controller.signal.aborted) {

            run.controller.abort(new Error(reason));
        }
    }

    private async beat(key: string, leaseToken: string, run: ActiveRun): Promise<void> {

        try {

            const result = await this.deps.queue.heartbeat(key, leaseToken, this.options.leaseMs);

            if (!result.leaseValid) {

                this.stopRun(run, "lease_lost");

                return;
            }

            if (result.cancelRequested) {

                this.stopRun(run, "cancelled");
            }

        } catch (error) {

            this.log.error("Heartbeat failed", { reason: errorText(error) });
        }
    }

    private async handle(

        reservation: QueueReservation<RepairJobPayload>,

        run: ActiveRun
    ): Promise<ProcessOutcome> {

        const { key, leaseToken, payload } = reservation;

        const deadline = setTimeout(

            () => this.stopRun(run, "deadline"),

            this.options.jobDeadlineMs
        );

        const beat = setInterval(

            () => void this.beat(key, leaseToken, run),

            this.options.heartbeatMs
        );

        let lease: RepoLease | null = null;

        try {

            const job = await this.deps.store.jobs.get(payload.jobId);

            if (job === null) {

                this.log.warn("Queue item has no job record. Acknowledging it.", { jobId: payload.jobId });

                await this.deps.queue.ack(key, leaseToken);

                return "processed";
            }

            if (job.state !== "queued" && job.state !== "running") {

                // A terminal or waiting job is not run again. The item is done.
                this.log.info("Skipping a job that is not runnable", { jobId: payload.jobId, state: job.state });

                await this.deps.queue.ack(key, leaseToken);

                return "processed";
            }

            if (this.deps.concurrency !== undefined) {

                const acquired = this.deps.concurrency.tryAcquire(

                    job.repository,

                    repairBranchName(payload.jobId)
                );

                if (!acquired.acquired) {

                    await this.deps.queue.release(key, leaseToken);

                    return "deferred";
                }

                lease = acquired.lease;
            }

            if (job.state === "queued") {

                await this.moveJob(payload.jobId, "running");
            }

            const result = await raceAbort(this.deps.runJob(payload, run.controller.signal), run.controller.signal);

            // A runner may resolve as a reaction to the abort. Once aborted, the run is stopped,
            // whatever it returned.
            if (result === null || run.controller.signal.aborted) {

                await this.finishAborted(reservation, run);

                return "processed";
            }

            await this.recordResult(payload.jobId, result);

            await this.deps.queue.ack(key, leaseToken);

            return "processed";

        } catch (error) {

            await this.handleFailure(reservation, error);

            return "processed";

        } finally {

            clearTimeout(deadline);

            clearInterval(beat);

            lease?.release();
        }
    }

    private async finishAborted(

        reservation: QueueReservation<RepairJobPayload>,

        run: ActiveRun
    ): Promise<void> {

        const { key, leaseToken, payload } = reservation;

        try {

            switch (run.stopReason) {

                case "deadline":

                    await this.moveJob(payload.jobId, "failed", {

                        reason: `Job deadline of ${this.options.jobDeadlineMs} ms exceeded`
                    });

                    await this.deps.queue.ack(key, leaseToken);

                    return;

                case "cancelled":

                    await this.moveJob(payload.jobId, "cancelled");

                    await this.deps.queue.ack(key, leaseToken);

                    return;

                case "shutdown":

                    await this.moveJob(payload.jobId, "queued");

                    await this.deps.queue.release(key, leaseToken);

                    return;

                case "lease_lost":

                    // Another worker owns the item now. This worker must not touch it.
                    this.log.warn("Stopped a job whose lease was lost", { jobId: payload.jobId });

                    return;

                case null:

                    await this.deps.queue.release(key, leaseToken);

                    return;
            }

        } catch (error) {

            if (error instanceof LeaseLostError) {

                this.log.warn("Lease was lost before the job could be finished", { jobId: payload.jobId });

                return;
            }

            throw error;
        }
    }

    // Counts a failed reservation. The queue decides between retry and dead letter.
    private async handleFailure(

        reservation: QueueReservation<RepairJobPayload>,

        error: unknown
    ): Promise<void> {

        const { key, leaseToken, payload } = reservation;

        if (error instanceof LeaseLostError) {

            this.log.warn("Lease was lost. Leaving the job to its new owner.", { jobId: payload.jobId });

            return;
        }

        const message = redact(errorText(error));

        try {

            const outcome = await this.deps.queue.nack(key, leaseToken, message);

            if (outcome === "dead_lettered") {

                await this.moveJob(payload.jobId, "dead_letter", { reason: message });

            } else if (outcome === "retry_scheduled") {

                await this.moveJob(payload.jobId, "queued", { reason: message });

            } else {

                await this.moveJob(payload.jobId, "cancelled");
            }

        } catch (secondary) {

            this.log.error("Could not record a failed job", {

                jobId: payload.jobId,

                reason: errorText(secondary)
            });
        }
    }

    private async recordResult(jobId: string, result: WorkflowResult): Promise<void> {

        const now = new Date().toISOString();

        for (const attempt of result.outcome?.attempts ?? []) {

            try {

                await this.deps.store.attempts.insert({

                    id: `${jobId}:${attempt.attempt}`,

                    jobId,

                    attempt: attempt.attempt,

                    status: attempt.status,

                    validationStatus: attempt.validationStatus,

                    failureReason: attempt.failureReason === null ? null : redact(attempt.failureReason),

                    durationMs: attempt.durationMs,

                    createdAt: now
                });

            } catch (error) {

                insertIfAbsent(error);
            }
        }

        const validation = result.outcome?.validation ?? null;

        if (validation !== null) {

            try {

                await this.deps.store.validations.insert({

                    id: `${jobId}:final`,

                    jobId,

                    status: validation.status,

                    failedChecks: validation.checks.filter(check => !check.passed).map(check => check.name),

                    createdAt: now
                });

            } catch (error) {

                insertIfAbsent(error);
            }
        }

        const current = await this.deps.store.jobs.get(jobId);

        if (current === null) {

            throw new JobNotFoundError(jobId);
        }

        if (current.state === "cancelled") {

            // A cancel arrived during the run. The cancel is the final state.
            return;
        }

        const patch: JobFieldPatch = { reason: redact(result.reason ?? "") || null };

        let target: JobState = result.status;

        if (result.status === "awaiting_human_approval") {

            const reportDir = result.outcome?.reportDir ?? null;

            if (reportDir === null) {

                // Without a report there is no patch to approve, so the job is not approvable.
                target = "manual_review_required";

                patch.reason = "The validated patch is missing from the report";

            } else {

                // The approver must send this exact hash, which the report endpoint returns.
                const hash = await hashFileBytes(join(reportDir, "validated.patch"));

                patch.validatedPatchSha256 = hash;

                try {

                    await this.deps.store.reports.insert({

                        id: jobId,

                        jobId,

                        finalStatus: result.status,

                        reportDir,

                        validatedPatchSha256: hash,

                        createdAt: now
                    });

                } catch (error) {

                    insertIfAbsent(error);
                }
            }
        }

        await this.moveJob(jobId, target, patch);
    }

    // Moves a job to a state the state machine allows from its current state. A move
    // the table does not allow is logged, and the job keeps its state.
    private async moveJob(

        jobId: string,

        to: JobState,

        patch: JobFieldPatch = {}
    ): Promise<void> {

        const job = await this.deps.store.jobs.get(jobId);

        if (job === null) {

            throw new JobNotFoundError(jobId);
        }

        if (job.state === to) {

            return;
        }

        if (!canTransition(job.state, to)) {

            this.log.warn("Skipped an illegal job transition", { jobId, from: job.state, to });

            return;
        }

        await transitionJob(this.deps.store, jobId, to, new Date().toISOString(), patch);
    }
}

function errorText(error: unknown): string {

    return error instanceof Error ? error.message : String(error);
}
