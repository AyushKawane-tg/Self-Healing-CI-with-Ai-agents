export interface TirionRequest {

    prompt: string;

    timeoutMs?: number;

    cwd?: string;
}

export interface TirionResponse {

    success: boolean;

    output: string;

    error: string;

    exitCode: number | null;

    durationMs: number;
}