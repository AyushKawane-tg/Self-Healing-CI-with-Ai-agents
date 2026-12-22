// export interface TestRequest {
//     timeoutMs?: number;
// }

export interface TestMetrics {
    totalTests: number | null;
    passedTests: number | null;
    failedTests: number | null;
    skippedTests: number | null;
    cancelledTests: number | null;
}

export interface TestRequest {

    timeoutMs?: number;

    repositoryPath?: string;
}

export interface TestResult extends TestMetrics {

    success: boolean;

    status:
        | "passed"
        | "failed"
        | "timeout"
        | "execution_error";

    exitCode: number | null;

    stdout: string;

    stderr: string;

    error: string | null;

    durationMs: number;
    

    timestamp: string;
    
}