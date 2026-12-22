export interface TirionRequest {

    prompt: string;

    timeoutMs?: number;

    cwd?: string;
}

// diagnostics holds Tirion's stderr. error holds the failure reason and stays
// null on success, so a successful run never looks like a failure.
export interface TirionResponse {

    success: boolean;

    output: string;

    diagnostics: string;

    error: string | null;

    exitCode: number | null;

    durationMs: number;
}
