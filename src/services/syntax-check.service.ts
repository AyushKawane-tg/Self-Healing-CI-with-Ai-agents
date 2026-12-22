import { spawn } from "node:child_process";
import { extname, resolve } from "node:path";

import type {
    SyntaxCheckResult
} from "../types/validation.types.js";

import {
    resolveSafeFile
} from "../utils/path.util.js";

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

    return new Promise((resolveResult) => {

        let stdout = "";
        let stderr = "";
        let timedOut = false;
        let processError: string | null = null;

        const child = spawn(
            process.execPath,
            ["--check", filePath],
            {
                cwd: resolve(workspacePath),
                shell: false,
                windowsHide: true,
                env: {
                    PATH: process.env.PATH,
                    SystemRoot: process.env.SystemRoot,
                    TEMP: process.env.TEMP,
                    TMP: process.env.TMP
                }
            }
        );

        const timer = setTimeout(() => {
            timedOut = true;
            child.kill();
        }, timeoutMs);

        child.stdout.setEncoding("utf8");
        child.stderr.setEncoding("utf8");

        child.stdout.on("data", (data: string) => {
            stdout += data;
        });

        child.stderr.on("data", (data: string) => {
            stderr += data;
        });

        child.on("error", (error) => {
            processError = error.message;
        });

        child.on("close", (exitCode, signal) => {

            clearTimeout(timer);

            const output = (stdout + "\n" + stderr).trim();

            if (timedOut) {

                resolveResult(failure(
                    relativePath,
                    startTime,
                    `Syntax check timed out after ${timeoutMs} ms`,
                    exitCode,
                    output
                ));

                return;
            }

            if (processError) {

                resolveResult(failure(
                    relativePath,
                    startTime,
                    processError,
                    exitCode,
                    output
                ));

                return;
            }

            if (signal) {

                resolveResult(failure(
                    relativePath,
                    startTime,
                    `Syntax check terminated: ${signal}`,
                    exitCode,
                    output
                ));

                return;
            }

            if (exitCode !== 0) {

                resolveResult(failure(
                    relativePath,
                    startTime,
                    firstSyntaxErrorLine(output) ??

                    `node --check exited with code ${exitCode}`,
                    exitCode,
                    output
                ));

                return;
            }

            resolveResult({

                success: true,

                file: relativePath,

                exitCode,

                output: truncate(output),

                error: null,

                durationMs: Date.now() - startTime
            });
        });
    });
}
