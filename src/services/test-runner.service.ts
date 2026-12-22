import { spawn } from "node:child_process";
import { resolve } from "node:path";

import type {
    TestRequest,
    TestResult
} from "../types/test-result.types.js";

import {
    parseTestOutput
} from "../utils/test-output.parser.js";

export function runTests(
    request: TestRequest = {}
): Promise<TestResult> {

    return new Promise((resolveResult) => {

        const startTime = Date.now();

        const repositoryPath = resolve(

            request.repositoryPath ??
            resolve(process.cwd(), "demo-repository")
        );

        const timeoutMs = request.timeoutMs ?? 30000;

        let stdout = "";
        let stderr = "";
        let timedOut = false;
        let processError: string | null = null;

        const child = spawn(
            process.execPath,
            ["--test", "--test-reporter=spec"],
            {
                cwd: repositoryPath,
                shell: false,
                windowsHide: true,
                env: {
                    PATH: process.env.PATH,
                    SystemRoot: process.env.SystemRoot,
                    TEMP: process.env.TEMP,
                    TMP: process.env.TMP,
                    FORCE_COLOR: "0"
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

            const metrics = parseTestOutput(
                stdout + "\n" + stderr
            );

            const success =

                !timedOut &&

                !processError &&

                !signal &&

                exitCode === 0 &&

                metrics.totalTests !== null &&

                metrics.totalTests > 0 &&

                metrics.passedTests === metrics.totalTests &&

                metrics.failedTests === 0 &&

                metrics.skippedTests === 0 &&

                metrics.cancelledTests === 0;

            const status = timedOut
                ? "timeout"
                : processError || signal
                    ? "execution_error"
                    : success
                        ? "passed"
                        : "failed";

            resolveResult({

                success,

                status,

                exitCode,

                ...metrics,

                stdout: stdout.trim(),

                stderr: stderr.trim(),

                error: timedOut
                    ? "Test execution timed out"
                    : processError ??
                    (signal
                        ? `Process terminated: ${signal}`
                        : null),

                durationMs: Date.now() - startTime,

                timestamp: new Date().toISOString()
            });
        });
    });
}