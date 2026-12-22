import type {
    DiagnosisCategory,
    RiskLevel
} from "./diagnosis.types.js";

import type {
    FailedTest,
    FailureCategory
} from "./failure-context.types.js";

import type {
    TestMetrics
} from "./test-result.types.js";

import type {
    AttemptRecord
} from "./retry.types.js";

import type {
    TestComparison,
    ValidationCheck
} from "./validation.types.js";

export interface ReportTestRun extends TestMetrics {

    status: "passed" | "failed" | "timeout" | "execution_error";
}

export interface ReportChange {

    path: string;

    originalHash: string;

    updatedHash: string;

    explanation: string;
}

// Counts and rates for one repair job. Rates are null when no attempt ran.
export interface RepairMetrics {

    attempts: number;

    successes: number;

    retries: number;

    validationFailures: number;

    generationFailures: number;

    durationMs: number;

    averageAttemptMs: number | null;

    successRate: number | null;

    retryRate: number | null;

    validationFailureRate: number | null;
}

export interface ReportModelUsage {

    inputTokens: number | null;

    outputTokens: number | null;

    totalTokens: number | null;
}

export interface ReportQualityGate {

    id: string;

    status: "passed" | "failed" | "skipped" | "blocked";

    reason: string;
}

// validated_diff_unavailable means the tests passed but no unified diff could
// be produced, usually because git is missing. It is never reported as plain validated.
export type ReportFinalStatus =
    | "validated"
    | "validated_diff_unavailable";

export interface RepairReport {

    schemaVersion: 1;

    jobId: string;

    repository: string;

    generatedAt: string;

    finalStatus: ReportFinalStatus;

    requiresHumanApproval: true;

    failure: {

        failureId: string;

        category: FailureCategory;

        failedTests: FailedTest[];
    };

    logs: {

        stdout: string;

        stderr: string;
    };

    diagnosis: {

        category: DiagnosisCategory;

        summary: string;

        rootCause: string;

        riskLevel: RiskLevel;

        confidence: number;
    };

    affected: {

        files: string[];

        functions: string[];
    };

    proposal: {

        repairId: string;

        summary: string;

        changes: ReportChange[];
    };

    diff: {

        unified: string | null;

        error: string | null;
    };

    attempts: AttemptRecord[];

    metrics: RepairMetrics;

    testMetrics: {

        before: ReportTestRun;

        after: ReportTestRun;

        comparison: TestComparison;
    };

    validationChecks: ValidationCheck[];

    durationMs: number;

    modelUsage: ReportModelUsage | null;

    modelUsageReason: string | null;

    // Filled by the Phase 5 quality gates. Null until those gates run.
    qualityGates: ReportQualityGate[] | null;
}
