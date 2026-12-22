import type {
    ValidationResult
} from "./validation.types.js";

export interface RetryConfig {

    maxAttempts: number;

    maxModelRequests: number;

    maxExecutions: number;

    jobDeadlineMs: number;

    backoffBaseMs: number;

    backoffMaxMs: number;
}

export type JobBudget = Pick<

    RetryConfig,

    | "maxAttempts"
    | "maxModelRequests"
    | "maxExecutions"
    | "jobDeadlineMs"
>;

export type AttemptStatus =
    | "validated"
    | "generation_failed"
    | "duplicate"
    | "patch_failed"
    | "not_executed"
    | "validation_rejected"
    | "error";

export interface AttemptRecord {

    attempt: number;

    diagnosisId: string;

    repairId: string | null;

    validationId: string | null;

    validationStatus: ValidationResult["status"] | null;

    status: AttemptStatus;

    durationMs: number;

    failureReason: string | null;
}

export type RepairJobStatus =
    | "validated"
    | "escalated"
    | "stopped";

export interface RetryOutcome {

    jobId: string;

    status: RepairJobStatus;

    reason: string | null;

    attempts: AttemptRecord[];

    repairId: string | null;

    validation: ValidationResult | null;

    reportDir: string | null;

    budgetUsed: {

        attempts: number;

        modelRequests: number;

        executions: number;
    };

    durationMs: number;
}

// Thrown by a provider when the failure is worth retrying after a delay.
export class TransientProviderError extends Error {

    constructor(message: string) {

        super(message);

        this.name = "TransientProviderError";
    }
}
