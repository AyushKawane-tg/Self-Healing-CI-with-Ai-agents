import type {
    FailedTest,
    FailureCategory
} from "../types/failure-context.types.js";

import type {
    TestResult
} from "../types/test-result.types.js";

export function classifyFailure(
    result: TestResult
): FailureCategory {

    const logs = result.stdout + "\n" + result.stderr;

    if (result.status === "timeout") {
        return "timeout";
    }

    if (result.status === "execution_error") {
        return "execution_error";
    }

    if (/ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND/.test(logs)) {
        return "dependency_error";
    }

    if (/SyntaxError/.test(logs)) {
        return "syntax_error";
    }

    if (/ERR_ASSERTION|AssertionError/.test(logs)) {
        return "assertion_failure";
    }

    return "unknown";
}

export function extractFailedTests(
    logs: string
): FailedTest[] {

    const failedTests: FailedTest[] = [];

    const blocks = logs.split(
        /^test at /m
    ).slice(1);

    for (const block of blocks) {

        const location = block.match(
            /^(.+):(\d+):(\d+)\r?$/m
        );

        const name = block.match(
            /^✖\s+(.+?)(?:\s+\([\d.]+ms\))?\r?$/m
        );

        const errorCode = block.match(
            /\[(ERR_[A-Z0-9_]+)\]/
        );

        const expected = block.match(
            /^\s*expected:\s*(.+?),?\s*$/m
        );

        const actual = block.match(
            /^\s*actual:\s*(.+?),?\s*$/m
        );

        failedTests.push({

            name: name?.[1] ?? "Unknown test",

            file: location?.[1] ?? null,

            line: location
                ? Number(location[2])
                : null,

            column: location
                ? Number(location[3])
                : null,

            errorCode: errorCode?.[1] ?? null,

            expected: expected?.[1] ?? null,

            actual: actual?.[1] ?? null
        });
    }

    return failedTests;
}