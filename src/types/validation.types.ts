import type {
    TestResult
} from "./test-result.types.js";

export interface SyntaxCheckResult {

    success: boolean;

    file: string;

    exitCode: number | null;

    output: string;

    error: string | null;

    durationMs: number;
}

export interface ValidationCheck {

    name: string;

    passed: boolean;

    details: string;
}

export interface TestComparison {

    totalTestsBefore: number;

    totalTestsAfter: number;

    passedBefore: number;

    passedAfter: number;

    failedBefore: number;

    failedAfter: number;

    passRateBefore: number;

    passRateAfter: number;

    improvementPercentagePoints: number;
}

export interface ValidationResult {

    validationId: string;

    failureId: string;

    repairId: string;

    workspaceId: string;

    success: boolean;

    status: "validated" | "rejected";

    checks: ValidationCheck[];

    syntaxResults: SyntaxCheckResult[];

    before: TestResult;

    after: TestResult | null;

    comparison: TestComparison | null;

    requiresHumanApproval: true;

    error: string | null;

    durationMs: number;

    timestamp: string;
}