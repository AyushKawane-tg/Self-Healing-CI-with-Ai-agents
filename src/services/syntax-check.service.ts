import { extname, resolve } from "node:path";

import type {
    SyntaxCheckResult
} from "../types/validation.types.js";

import {
    resolveSafeFile
} from "../utils/path.util.js";

import {
    runBounded
} from "../utils/process.util.js";

const DEFAULT_TIMEOUT_MS = 10000;

const MAX_OUTPUT_CHARS = 8000;

const JAVASCRIPT_EXTENSIONS = new Set([
    ".js",
    ".mjs",
    ".cjs"
]);

function truncate(text: string): string {

    return text.length > MAX_OUTPUT_CHARS

        ? text.slice(0, MAX_OUTPUT_CHARS) + "\n[output truncated]"

        : text;
}

function failure(

    file: string,

    startTime: number,

    error: string,

    exitCode: number | null = null,

    output = ""

): SyntaxCheckResult {

    return {

        success: false,

        file,

        exitCode,

        output: truncate(output),

        error,

        durationMs: Date.now() - startTime
    };
}

function firstSyntaxErrorLine(output: string): string | null {

    const lines = output
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => line.length > 0);

    const syntaxLine = lines.find(line =>
        /^(?:\w+)?SyntaxError\b/.test(line)
    );

    return syntaxLine ?? lines.at(-1) ?? null;
}

export async function checkSyntax(

    workspacePath: string,

    relativePath: string,

    timeoutMs = DEFAULT_TIMEOUT_MS

): Promise<SyntaxCheckResult> {

    const startTime = Date.now();

    if (!JAVASCRIPT_EXTENSIONS.has(extname(relativePath))) {

        return failure(
            relativePath,
            startTime,
            `Not a JavaScript file: ${relativePath}`
        );
    }

    let filePath: string;

    try {

        filePath = await resolveSafeFile(
            workspacePath,
            relativePath
        );

    } catch (error) {

        return failure(

            relativePath,

            startTime,

            error instanceof Error
                ? error.message
                : String(error)
        );
    }

    const run = await runBounded(

        process.execPath,

        ["--check", filePath],

        {
            cwd: resolve(workspacePath),

            timeoutMs,

            env: {
                PATH: process.env.PATH,
                SystemRoot: process.env.SystemRoot,
                TEMP: process.env.TEMP,
                TMP: process.env.TMP
            }
        }
    );

    const output = (run.stdout + "\n" + run.stderr).trim();

    if (run.timedOut) {

        return failure(
            relativePath,
            startTime,
            `Syntax check timed out after ${timeoutMs} ms`,
            run.exitCode,
            output
        );
    }

    if (run.error) {

        return failure(
            relativePath,
            startTime,
            run.error,
            run.exitCode,
            output
        );
    }

    if (run.signal) {

        return failure(
            relativePath,
            startTime,
            `Syntax check terminated: ${run.signal}`,
            run.exitCode,
            output
        );
    }

    if (run.exitCode !== 0) {

        return failure(
            relativePath,
            startTime,
            firstSyntaxErrorLine(output) ??

            `node --check exited with code ${run.exitCode}`,
            run.exitCode,
            output
        );
    }

    return {

        success: true,

        file: relativePath,

        exitCode: run.exitCode,

        output: truncate(output),

        error: null,

        durationMs: Date.now() - startTime
    };
}
