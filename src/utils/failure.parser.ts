import type {
    FailedTest,
    FailureCategory
} from "../types/failure-context.types.js";

import type {
    TestResult
} from "../types/test-result.types.js";

interface CategoryRule {

    category: FailureCategory;

    pattern: RegExp;
}

// Checked in order. The first match wins, so narrower patterns come first.
const LOG_RULES: readonly CategoryRule[] = [

    {
        category: "missing_environment_variable",
        pattern: /environment variable[^\n]*(?:not set|missing|required)|\bmissing (?:required )?env(?:ironment)? var/i
    },

    {
        category: "dependency_error",
        pattern: /ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND|Cannot find (?:module|package)\b/
    },

    {
        category: "syntax_error",
        pattern: /SyntaxError/
    },

    {
        category: "type_error",
        pattern: /\bTS2\d{3}\b/
    },

    {
        category: "compilation_error",
        pattern: /\bTS\d{4,5}\b|compilation (?:failed|error)/i
    },

    {
        category: "configuration_error",
        pattern: /invalid config(?:uration)?|configuration error|ERR_INVALID_CONFIG|Unknown compiler option/i
    },

    {
        category: "network_failure",
        pattern: /ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|socket hang up|fetch failed|network (?:error|failure|unreachable)/i
    },

    {
        category: "timeout_failure",
        pattern: /ETIMEDOUT|timed out|timeout exceeded/i
    },

    {
        category: "security_vulnerability",
        pattern: /\bCVE-\d{4}-\d+\b|\bvulnerabilit(?:y|ies)\b|\bunauthori[sz]ed\b|\bforbidden\b|security policy/i
    },

    {
        category: "quality_gate_failure",
        pattern: /quality gate[^\n]*(?:failed|ERROR)/i
    },

    {
        category: "build_failure",
        pattern: /\bbuild (?:failed|error)\b/i
    },

    {
        category: "infrastructure_failure",
        pattern: /\bEACCES\b|\bEPERM\b|\bENOSPC\b|\bENOMEM\b|out of memory|service unavailable|docker daemon/i
    },

    {
        category: "test_failure",
        pattern: /ERR_ASSERTION|AssertionError|\bfail [1-9]\d*\b/
    }
];

export function classifyFailure(
    result: TestResult
): FailureCategory {

    if (result.status === "timeout") {
        return "timeout_failure";
    }

    if (result.status === "execution_error") {
        return "infrastructure_failure";
    }

    const logs = result.stdout + "\n" + result.stderr;

    const rule = LOG_RULES.find(
        candidate => candidate.pattern.test(logs)
    );

    return rule?.category ?? "unknown";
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

        // \u2716 is the failure marker in the Node spec reporter.
        const name = block.match(
            /^\u2716\s+([^\r\n]+)/m
        );

        const errorCode = block.match(
            /\[(ERR_[A-Z0-9_]+)\]/
        );

        const expected = block.match(
            /^[ \t]*expected:[ \t]*([^\r\n]+)/m
        );

        const actual = block.match(
            /^[ \t]*actual:[ \t]*([^\r\n]+)/m
        );

        failedTests.push({

            name: stripDurationSuffix(name?.[1] ?? "") || "Unknown test",

            file: location?.[1] ?? null,

            line: location
                ? Number(location[2])
                : null,

            column: location
                ? Number(location[3])
                : null,

            errorCode: errorCode?.[1] ?? null,

            expected: valueOrNull(expected?.[1]),

            actual: valueOrNull(actual?.[1])
        });
    }

    return failedTests;
}

// Drops a trailing duration such as ' (3.4ms)' from a test title.
function stripDurationSuffix(title: string): string {
    return title.trimEnd().replace(/\([\d.]+ms\)$/, "").trimEnd();
}

// Drops trailing whitespace and one trailing comma from an assertion value.
function valueOrNull(raw: string | undefined): string | null {
    if (raw === undefined) {
        return null;
    }

    const trimmed = raw.trimEnd();

    return (trimmed.endsWith(",") ? trimmed.slice(0, -1) : trimmed).trimEnd();
}
