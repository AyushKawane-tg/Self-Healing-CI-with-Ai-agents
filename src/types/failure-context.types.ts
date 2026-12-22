// Categories from promt.txt section 12. Diagnosis uses the same list.
export const FAILURE_CATEGORIES = [

    "logical_bug",
    "syntax_error",
    "compilation_error",
    "type_error",
    "dependency_error",
    "configuration_error",
    "missing_environment_variable",
    "test_failure",
    "build_failure",
    "infrastructure_failure",
    "network_failure",
    "timeout_failure",
    "security_vulnerability",
    "quality_gate_failure",
    "unknown"
] as const;

export type FailureCategory = typeof FAILURE_CATEGORIES[number];

export interface FailedTest {

    name: string;

    file: string | null;

    line: number | null;

    column: number | null;

    errorCode: string | null;

    expected: string | null;

    actual: string | null;
}

export interface SourceFile {

    path: string;

    content: string;

    hash: string;

    sizeBytes: number;
}

export interface FailureContext {

    failureId: string;

    repository: string;

    category: FailureCategory;

    timestamp: string;

    execution: {

        exitCode: number | null;

        totalTests: number | null;

        passedTests: number | null;

        failedTests: number | null;

        durationMs: number;
    };

    failedTests: FailedTest[];

    logs: {

        stdout: string;

        stderr: string;
    };

    sourceFiles: SourceFile[];

    testFiles: SourceFile[];
}