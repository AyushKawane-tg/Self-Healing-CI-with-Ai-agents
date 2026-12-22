import { resolve } from "node:path";

import type {
    TestRequest,
    TestResult
} from "../types/test-result.types.js";

import {
    parseTestOutput
} from "../utils/test-output.parser.js";

import {
    runBounded
} from "../utils/process.util.js";

export async function runTests(
    request: TestRequest = {}
): Promise<TestResult> {

    const startTime = Date.now();

    const repositoryPath = resolve(

        request.repositoryPath ??
        resolve(process.cwd(), "demo-repository")
    );

    const timeoutMs = request.timeoutMs ?? 30000;

    const run = await runBounded(

        process.execPath,

        ["--test", "--test-reporter=spec"],

        {
            cwd: repositoryPath,

            timeoutMs,

            env: {
                PATH: process.env.PATH,
                SystemRoot: process.env.SystemRoot,
                TEMP: process.env.TEMP,
                TMP: process.env.TMP,
                FORCE_COLOR: "0"
            }
        }
    );

    const metrics = parseTestOutput(
        run.stdout + "\n" + run.stderr
    );

    const success =

        !run.timedOut &&

        !run.error &&

        !run.signal &&

        run.exitCode === 0 &&

        metrics.totalTests !== null &&

        metrics.totalTests > 0 &&

        metrics.passedTests === metrics.totalTests &&

        metrics.failedTests === 0 &&

        metrics.skippedTests === 0 &&

        metrics.cancelledTests === 0;

    const status = run.timedOut
        ? "timeout"
        : run.error || run.signal
            ? "execution_error"
            : success
                ? "passed"
                : "failed";

    return {

        success,

        status,

        exitCode: run.exitCode,

        ...metrics,

        stdout: run.stdout.trim(),

        stderr: run.stderr.trim(),

        error: run.timedOut
            ? "Test execution timed out"
            : run.error ??
            (run.signal
                ? `Process terminated: ${run.signal}`
                : null),

        durationMs: Date.now() - startTime,

        timestamp: new Date().toISOString()
    };
}
