// Wire types shared by the API controllers and the dashboard (client/ imports this file with
// `import type`). Keep it type-only and free of imports, so the browser build never pulls in
// server code.

export type ApiRole = "viewer" | "operator" | "approver";

export type JobState =
    | "queued"
    | "running"
    | "awaiting_human_approval"
    | "approved"
    | "rejected"
    | "failed"
    | "escalated"
    | "cancelled"
    | "manual_review_required";

export interface Page<T> {

    items: T[];

    total: number;

    limit: number;

    offset: number;
}

export interface ApiErrorBody {

    error: { code: string; message: string };
}

export interface JobDto {

    id: string;

    version: number;

    idempotencyKey: string;

    repository: string;

    headSha: string;

    failingJobName: string;

    runId: number | null;

    headBranch: string | null;

    state: string;

    reason: string | null;

    validatedPatchSha256: string | null;

    createdAt: string;

    updatedAt: string;
}

export interface AttemptDto {

    id: string;

    jobId: string;

    attempt: number;

    status: string;

    validationStatus: string | null;

    failureReason: string | null;

    durationMs: number;

    createdAt: string;
}

export interface RepositoryDto {

    id: string;

    fullName: string;

    createdAt: string;
}

export interface QueueDepthDto {

    waiting: number;

    active: number;

    deadLetter: number;
}

export interface MetricsSummaryDto {

    totalFailures: number;

    successfulRepairs: number;

    rejectedRepairs: number;

    pendingApprovals: number;

    successRate: number | null;

    averageDurationMs: number | null;

    durationSampleSize: number;

    // Rates and latency use the newest attempts (durationSampleSize). Null when the sample is empty.
    retryRate: number | null;

    validationFailureRate: number | null;

    latencyP50Ms: number | null;

    latencyP95Ms: number | null;

    workerHealth: { heartbeatAgeMs: number | null; reason: string };

    tokenUsage: { inputTokens: number | null; outputTokens: number | null; totalTokens: number | null; sampleSize: number; reason: string | null };

    // Null unless MODEL_PRICING_JSON is set and usage exists.
    estimatedCostUsd: number | null;

queue: QueueDepthDto;

    generatedAt: string;
}

// GET /api/queue/status. workers is null when the API process does not know the worker count.
export interface QueueStatusDto {

    depth: QueueDepthDto;

    workers: number | null;

    workersReason: string | null;

    generatedAt: string;
}

export interface AuditDto {

    id: string;

    actor: string;

    action: string;

    jobId: string | null;

    detail: string;

    at: string;
}

export interface ValidationCheckDto {

    name: string;

    passed: boolean;

    details: string;
}

export interface QualityGateDto {

    id: string;

    status: "passed" | "failed" | "skipped" | "blocked";

    reason: string;
}

// GET /api/jobs/:id/validations. checks and qualityGates are null when no report exists.
export interface JobValidationsDto {

    jobId: string;

    status: string | null;

    failedChecks: string[];

    checks: ValidationCheckDto[] | null;

    qualityGates: QualityGateDto[] | null;

    reason: string | null;
}

// GET /api/jobs/:id/diff. approvable is true when sha256 equals the job's validated patch hash.
export interface JobDiffDto {

    jobId: string;

    patch: string;

    sha256: string;

    approvable: boolean;
}

export interface RetryAttemptDto {

    attempt: number;

    status: string;

    validationStatus: string | null;

    failureReason: string | null;

    durationMs: number;
}

export interface JobRetriesDto {

    jobId: string;

    attempts: RetryAttemptDto[];

    source: "report" | "store";
}

export interface JobRootCauseDto {

    jobId: string;

    category: string;

    summary: string;

    rootCause: string;

    riskLevel: string;

    confidence: number;

    affectedFiles: string[];

    affectedFunctions: string[];
}

export interface JobUsageDto {

    jobId: string;

    inputTokens: number | null;

    outputTokens: number | null;

    totalTokens: number | null;

    reason: string | null;
}

export interface JobUpdatedEventDto {

    jobId: string;

    state: string;

    version: number;

    updatedAt: string;
}
