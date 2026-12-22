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
