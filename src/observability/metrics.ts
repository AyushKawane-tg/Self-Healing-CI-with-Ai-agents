import type {
    RepairMetrics
} from "../types/report.types.js";

import type {
    AttemptRecord
} from "../types/retry.types.js";

function ratio(part: number, whole: number): number | null {

    return whole === 0 ? null : part / whole;
}

// Summarizes one repair job from its attempt records. The first attempt is not
// a retry, so retries is the attempt count minus one.
export function summarizeAttempts(

    attempts: readonly AttemptRecord[],

    durationMs: number

): RepairMetrics {

    const total = attempts.length;

    const count = (status: AttemptRecord["status"]): number =>

        attempts.filter(attempt => attempt.status === status).length;

    const successes = count("validated");

    const validationFailures = count("validation_rejected");

    const retries = Math.max(0, total - 1);

    const attemptDurationMs = attempts.reduce(

        (sum, attempt) => sum + attempt.durationMs,

        0
    );

    return {

        attempts: total,

        successes,

        retries,

        validationFailures,

        generationFailures: count("generation_failed"),

        durationMs,

        averageAttemptMs: total === 0
            ? null
            : attemptDurationMs / total,

        successRate: ratio(successes, total),

        retryRate: ratio(retries, total),

        validationFailureRate: ratio(validationFailures, total)
    };
}

// Nearest-rank percentile of an unsorted sample. Null for an empty sample.
export function percentile(
    values: readonly number[],
    p: number
): number | null {
    if (values.length === 0) {
        return null;
    }
    const sorted = [...values].sort((a, b) => a - b);
    const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
    return sorted[Math.min(rank, sorted.length) - 1] ?? null;
}

export interface ModelPricing {
    // USD per one million tokens.
    inputPer1MTokens: number;
    outputPer1MTokens: number;
}

// Parses MODEL_PRICING_JSON, for example
// {"inputPer1MTokens":0.1,"outputPer1MTokens":0.4}. The values are a
// placeholder the operator supplies. Null when absent or invalid, so cost is
// never guessed.
export function parseModelPricing(raw: string | undefined): ModelPricing | null {
    if (raw === undefined || raw.trim() === "") {
        return null;
    }
    try {
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed !== "object" || parsed === null) {
            return null;
        }
        const { inputPer1MTokens, outputPer1MTokens } = parsed as Record<string, unknown>;
        const valid = (value: unknown): value is number =>
            typeof value === "number" && Number.isFinite(value) && value >= 0;
        return valid(inputPer1MTokens) && valid(outputPer1MTokens)
            ? { inputPer1MTokens, outputPer1MTokens }
            : null;
    } catch {
        return null;
    }
}

// Cost in USD from token counts. Null when pricing is absent or a count is unknown.
export function estimateCostUsd(
    usage: { inputTokens: number | null; outputTokens: number | null },
    pricing: ModelPricing | null
): number | null {
    if (pricing === null || usage.inputTokens === null || usage.outputTokens === null) {
        return null;
    }
    return (usage.inputTokens * pricing.inputPer1MTokens
        + usage.outputTokens * pricing.outputPer1MTokens) / 1_000_000;
}
