import "dotenv/config";

import { existsSync } from "node:fs";

import {
    runBounded
} from "../utils/process.util.js";

import type {
    TirionRequest,
    TirionResponse
} from "../types/tirion.types.js";

const DEFAULT_TIMEOUT_MS = 60000;

// Builds the Tirion argument list. The section 17 restrictions are fixed here,
// and each one is required. Do not remove a flag to make a run succeed.
export function buildTirionArgs(

    request: TirionRequest

): string[] {

    return [

        "--build-provider-profile",
        process.env.TIRION_PROVIDER ?? "google",

        "--build-base-model",
        process.env.TIRION_MODEL ?? "gemini-3.5-flash-lite",

        "--mode",
        "ask",

        "--access",
        "manual",

        "--shell-sandbox",
        "required",

        "--deny-tool",
        "*",

        "--no-subagents",

        "--no-memory-auto-save",

        "--max-model-requests",
        "3",

        "--prompt-permission-mode",
        "fail-on-ask",

        "--prompt",
        request.prompt
    ];
}

export interface TirionProcessResult {

    // null when the process was killed on timeout or by a signal.
    exitCode: number | null;

    stdout: string;

    stderr: string;

    durationMs: number;
}

// Maps a finished process to the response contract. Stderr always goes to
// diagnostics. error is null on success and holds the failure reason otherwise.
export function interpretTirionResult(

    run: TirionProcessResult

): TirionResponse {

    const output = run.stdout.trim();

    const diagnostics = run.stderr.trim();

    if (run.exitCode === 0) {

        return {

            success: true,

            output,

            diagnostics,

            error: null,

            exitCode: 0,

            durationMs: run.durationMs
        };
    }

    const error = run.exitCode === null

        ? "Tirion timed out or was terminated"

        : diagnostics || `Tirion exited with code ${run.exitCode}`;

    return {

        success: false,

        output,

        diagnostics,

        error,

        exitCode: run.exitCode,

        durationMs: run.durationMs
    };
}

export async function executeTirion(

    request: TirionRequest

): Promise<TirionResponse> {

    const executable = process.env.TIRION_EXECUTABLE;

    if (!executable || !existsSync(executable)) {

        throw new Error("Invalid Tirion executable path");
    }

    const timeoutMs = request.timeoutMs ??
        Number(process.env.TIRION_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS);

    // runBounded kills the whole process tree on timeout, so no Tirion child
    // process survives the call.
    const run = await runBounded(

        executable,

        buildTirionArgs(request),

        {
            cwd: request.cwd ?? process.cwd(),

            timeoutMs
        }
    );

    if (run.error !== null) {

        throw new Error(
            `Tirion could not be started: ${run.error}`
        );
    }

    return interpretTirionResult({

        exitCode: run.timedOut ? null : run.exitCode,

        stdout: run.stdout,

        stderr: run.stderr,

        durationMs: run.durationMs
    });
}
