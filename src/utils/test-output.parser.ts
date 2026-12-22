import type {
    TestMetrics
} from "../types/test-result.types.js";

export function parseTestOutput(
    output: string
): TestMetrics {

    function extractMetric(
        name: string
    ): number | null {

        const pattern = new RegExp(
            `^\\s*(?:ℹ\\s*|#\\s*)?${name}\\s+(\\d+)\\s*$`,
            "m"
        );

        const match = output.match(pattern);

        return match ? Number(match[1]) : null;
    }

    return {
        totalTests: extractMetric("tests"),
        passedTests: extractMetric("pass"),
        failedTests: extractMetric("fail"),
        skippedTests: extractMetric("skipped"),
        cancelledTests: extractMetric("cancelled")
    };
}