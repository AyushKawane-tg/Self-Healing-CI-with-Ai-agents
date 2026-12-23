import type { ApiRole } from "../config/api.config.js";

import type { JobState } from "../domain/job-state-machine.js";

// Every stored entity carries an ID and a version. A replace must name the version
// it read, so two writers cannot both win (optimistic concurrency).
export interface Versioned {

    id: string;

    version: number;
}

export interface ListQuery<T> {

    // Equality filter on top-level fields.
    where?: Partial<T>;

    limit: number;

    offset: number;
}

export interface Page<T> {

    items: T[];

    total: number;

    limit: number;

    offset: number;
}

export type StoreErrorCode = "duplicate" | "version_conflict" | "not_found";

export class StoreError extends Error {

    readonly code: StoreErrorCode;

    constructor(code: StoreErrorCode, message: string) {

        super(message);

        this.name = "StoreError";

        this.code = code;
    }
}

export interface Repository<T extends Versioned> {

    get(id: string): Promise<T | null>;

    // Stores a new entity at version 1. Throws duplicate when the ID exists.
    insert(entity: Omit<T, "version">): Promise<T>;

    // Stores the entity at expectedVersion + 1. Throws version_conflict when the
    // stored version differs, and not_found when the ID does not exist.
    replace(entity: T, expectedVersion: number): Promise<T>;

    list(query: ListQuery<T>): Promise<Page<T>>;
}

export interface UserEntity extends Versioned {

    id: string;

    keyId: string;

    role: ApiRole;
}

export interface RepositoryEntity extends Versioned {

    // The full name is the natural key, so it doubles as the ID.
    id: string;

    fullName: string;

    createdAt: string;
}

export interface WebhookEventEntity extends Versioned {

    // The X-GitHub-Delivery ID.
    id: string;

    event: string;

    repository: string;

    jobId: string | null;

    receivedAt: string;
}

export interface FailureEntity extends Versioned {

    id: string;

    jobId: string;

    category: string;

    summary: string;

    createdAt: string;
}

export interface JobEntity extends Versioned {

    id: string;

    idempotencyKey: string;

    repository: string;

    headSha: string;

    failingJobName: string;

    runId: number | null;

    headBranch: string | null;

    state: JobState;

    reason: string | null;

    validatedPatchSha256: string | null;

    createdAt: string;

    updatedAt: string;
}

export interface AttemptEntity extends Versioned {

    // "<jobId>:<attempt>"
    id: string;

    jobId: string;

    attempt: number;

    status: string;

    validationStatus: string | null;

    failureReason: string | null;

    durationMs: number;

    createdAt: string;
}

export interface ValidationEntity extends Versioned {

    id: string;

    jobId: string;

    status: string;

    failedChecks: string[];

    createdAt: string;
}

export interface DiagnosisEntity extends Versioned {

    id: string;

    jobId: string;

    category: string;

    rootCause: string;

    confidence: number | null;

    createdAt: string;
}

export interface RepairProposalEntity extends Versioned {

    // "<jobId>:<attempt>"
    id: string;

    jobId: string;

    attempt: number;

    // Hash of the proposed patch. Approval binds to this value.
    patchSha256: string;

    status: string;

    createdAt: string;
}

export interface ReportEntity extends Versioned {

    // Equal to the job ID. The report body stays in reports/<jobId>/ on disk.
    id: string;

    jobId: string;

    finalStatus: string;

    reportDir: string;

    validatedPatchSha256: string | null;

    createdAt: string;
}

export interface ApprovalEntity extends Versioned {

    id: string;

    jobId: string;

    decision: "approved" | "rejected";

    actor: string;

    validatedPatchSha256: string;

    decidedAt: string;
}

export interface AuditEntity extends Versioned {

    id: string;

    actor: string;

    action: string;

    jobId: string | null;

    detail: string;

    at: string;
}

// The persistence port. Services and controllers depend on this, not on a driver.
export interface DataStore {

    readonly kind: "memory" | "mongo";

    users: Repository<UserEntity>;

    repositories: Repository<RepositoryEntity>;

    webhookEvents: Repository<WebhookEventEntity>;

    failures: Repository<FailureEntity>;

    jobs: Repository<JobEntity>;

    attempts: Repository<AttemptEntity>;

    validations: Repository<ValidationEntity>;

    diagnoses: Repository<DiagnosisEntity>;

    repairProposals: Repository<RepairProposalEntity>;

    reports: Repository<ReportEntity>;

    approvals: Repository<ApprovalEntity>;

    auditLogs: Repository<AuditEntity>;
}
