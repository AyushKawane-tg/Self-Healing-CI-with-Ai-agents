export type FailureCategory =
    | "assertion_failure"
    | "syntax_error"
    | "dependency_error"
    | "timeout"
    | "execution_error"
    | "unknown";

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