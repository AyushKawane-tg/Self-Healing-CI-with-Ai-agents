import type {
    FailureCategory
} from "./failure-context.types.js";
import type {
    ReportModelUsage
} from "./report.types.js";

export type DiagnosisCategory = FailureCategory;

export type RiskLevel =
    | "low"
    | "medium"
    | "high";

export interface Diagnosis {

    failureId: string;

    category: DiagnosisCategory;

    summary: string;

    rootCause: string;

    affectedFiles: string[];

    affectedFunctions: string[];

    evidence: string[];

    repairStrategy: string;

    validationSteps: string[];

    repairable: boolean;

    riskLevel: RiskLevel;

    confidence: number;

    requiresHumanApproval: boolean;
}

export interface DiagnosisResult {

    success: boolean;

    diagnosis: Diagnosis | null;

    rawOutput: string;

    // Aggregate token usage from RunOutput.usage. Null when the provider reported none.
    usage?: ReportModelUsage | null;

    error: string | null;

    durationMs: number;

    timestamp: string;
}