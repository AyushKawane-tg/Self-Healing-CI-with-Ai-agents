export type DiagnosisCategory =
    | "logical_bug"
    | "syntax_error"
    | "dependency_error"
    | "configuration_error"
    | "infrastructure_error"
    | "test_error"
    | "unknown";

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

    error: string | null;

    durationMs: number;

    timestamp: string;
}