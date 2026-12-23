import type { RepairJobPayload } from "../domain/repair-job.js";
import {
    estimateCostUsd,
    parseModelPricing,
    percentile,
    type ModelPricing
} from "../observability/metrics.js";
import type { JobQueue, QueueDepth } from "../queue/job-queue.js";
import type { DataStore, JobEntity } from "../repositories/repository.interfaces.js";
import type { ReportModelUsage } from "../types/report.types.js";

// The average duration uses the newest attempts only. The store's list() has no
// aggregate query, so a full scan would grow with the history.
export const DURATION_SAMPLE_SIZE = 100;

export const WORKER_HEALTH_REASON =
    "The API process has no worker heartbeat source. The queue port exposes lease expiry only, so heartbeat age is not measured.";

export const NO_USAGE_REASON =
    "No job report in the sample records model token usage.";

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
    // Attempts after the first, and validation-rejected attempts, over the sampled attempts.
    retryRate: number | null;
    validationFailureRate: number | null;
    latencyP50Ms: number | null;
    latencyP95Ms: number | null;
    workerHealth: { heartbeatAgeMs: number | null; reason: string };
    tokenUsage: {
        inputTokens: number | null;
        outputTokens: number | null;
        totalTokens: number | null;
        sampleSize: number;
        reason: string | null;
    };
    // Null unless MODEL_PRICING_JSON is set and usage exists.
    estimatedCostUsd: number | null;
    queue: QueueDepth;
    generatedAt: string;
}

export type UsageSource = () => Promise<ReportModelUsage[]>;

function sumKnown(values: readonly (number | null)[]): number | null {
    const known = values.filter((value): value is number => value !== null);
    return known.length === 0 ? null : known.reduce((sum, value) => sum + value, 0);
}

export class MetricsController {
    private readonly pricing: ModelPricing | null;

    constructor(
        private readonly store: DataStore,
        private readonly queue: JobQueue<RepairJobPayload>,
        private readonly clock: () => number,
        private readonly usageSource: UsageSource | null = null,
        pricingJson: string | undefined = process.env.MODEL_PRICING_JSON
    ) {
        this.pricing = parseModelPricing(pricingJson);
    }

    async summary(): Promise<MetricsSummary> {
        const [
            totalFailures,
            approved,
            awaitingApproval,
            rejectedRepairs,
            attempts,
            queue,
            usages
        ] = await Promise.all([
            this.countJobs({}),
            this.countJobs({ state: "approved" }),
            this.countJobs({ state: "awaiting_human_approval" }),
            this.countJobs({ state: "rejected" }),
            this.store.attempts.list({ limit: DURATION_SAMPLE_SIZE, offset: 0 }),
            this.queue.depth(),
            this.usageSource === null ? Promise.resolve([]) : this.usageSource()
        ]);
        const successfulRepairs = approved + awaitingApproval;
        const durations = attempts.items.map(attempt => attempt.durationMs);
        const sampled = attempts.items.length;
        const retries = attempts.items.filter(attempt => attempt.attempt > 1).length;
        const rejected = attempts.items.filter(
            attempt => attempt.status === "validation_rejected"
        ).length;
        const inputTokens = sumKnown(usages.map(usage => usage.inputTokens));
        const outputTokens = sumKnown(usages.map(usage => usage.outputTokens));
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
            retryRate: sampled === 0 ? null : retries / sampled,
            validationFailureRate: sampled === 0 ? null : rejected / sampled,
            latencyP50Ms: percentile(durations, 50),
            latencyP95Ms: percentile(durations, 95),
            workerHealth: { heartbeatAgeMs: null, reason: WORKER_HEALTH_REASON },
            tokenUsage: {
                inputTokens,
                outputTokens,
                totalTokens: sumKnown(usages.map(usage => usage.totalTokens)),
                sampleSize: usages.length,
                reason: usages.length === 0 ? NO_USAGE_REASON : null
            },
            estimatedCostUsd: estimateCostUsd({ inputTokens, outputTokens }, this.pricing),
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
