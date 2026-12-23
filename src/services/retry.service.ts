import { trimTrailingBlanks } from "../utils/text.util.js";
import type {
    RepairErrorKind
} from "../types/repair.types.js";

import type {
    JobBudget,
    RetryConfig
} from "../types/retry.types.js";

import type {
    ValidationResult
} from "../types/validation.types.js";

import {
    hashContent
} from "../utils/hash.util.js";

export type AttemptOutcome =
    | { kind: "validated" }
    | { kind: "retry"; cause: "transient" | "invalid_repair"; reason: string }
    | { kind: "stop"; reason: string };

export interface AttemptEvidence {

    // Set when generation or patching failed before validation.
    errorKind: RepairErrorKind | null;

    // Used with errorKind. Ignored when validation is given.
    reason: string;

    validation: ValidationResult | null;
}

// Validation checks that reflect unauthorized changes, integrity drift, or
// correlation mismatches. A repair that trips one of these is not retried.
export const POLICY_CHECK_NAMES: readonly string[] = [

    "Workspace correlation",

    "Failure correlation",

    "Repair correlation",

    "Unauthorized files",

    "Source integrity",

    "Test integrity",

    "Manifest integrity",

    "Post-execution source integrity",

    "Post-execution test integrity",

    "Post-execution manifest integrity",

    "Execution allowlist"
];

export function classifyOutcome(

    evidence: AttemptEvidence

): AttemptOutcome {

    switch (evidence.errorKind) {

        case "transient":

            return {
                kind: "retry",
                cause: "transient",
                reason: evidence.reason
            };

        case "invalid_repair":

            return {
                kind: "retry",
                cause: "invalid_repair",
                reason: evidence.reason
            };

        case "policy":

            return {
                kind: "stop",
                reason: evidence.reason
            };

        case null:

            break;
    }

    const validation = evidence.validation;

    if (validation === null) {

        return {
            kind: "stop",
            reason: "No validation result to evaluate"
        };
    }

    if (validation.success && validation.status === "validated") {

        return { kind: "validated" };
    }

    const reason = validation.error ?? "Validation rejected the repair";

    const failedCheck = validation.checks.find(
        check => !check.passed
    );

    if (
        reason.startsWith("manual_review_required") ||
        (failedCheck !== undefined &&
            POLICY_CHECK_NAMES.includes(failedCheck.name))
    ) {

        return { kind: "stop", reason };
    }

    return {
        kind: "retry",
        cause: "invalid_repair",
        reason
    };
}

// Full jitter: a uniform sample in [0, min(cap, base * 2^(attempt - 1))).
// The random source is injected so tests control the result.
export function backoffDelayMs(

    attempt: number,

    random: () => number,

    config: Pick<RetryConfig, "backoffBaseMs" | "backoffMaxMs">

): number {

    if (!Number.isInteger(attempt) || attempt < 1) {

        throw new RangeError(
            "attempt must be a positive integer"
        );
    }

    const ceiling = Math.min(

        config.backoffMaxMs,

        config.backoffBaseMs * 2 ** (attempt - 1)
    );

    const sample = random();

    if (!(sample >= 0 && sample < 1)) {

        throw new RangeError(
            "random must return a number in [0, 1)"
        );
    }

    return Math.floor(sample * ceiling);
}

// Line endings and trailing spaces do not change a repair, so they are ignored.
export function normalizeContent(content: string): string {

    return content
        .replace(/\r\n/g, "\n")
        .split("\n")
        .map(line => trimTrailingBlanks(line))
        .join("\n");
}

export function normalizedRepairHash(

    changes: readonly { path: string; newContent: string }[]

): string {

    const normalized = changes

        .map(change => ({

            path: change.path,

            content: normalizeContent(change.newContent)
        }))

        .sort((a, b) =>

            a.path < b.path ? -1 : a.path > b.path ? 1 : 0
        );

    return hashContent(JSON.stringify(normalized));
}

export type BudgetKind = "attempt" | "modelRequest" | "execution";

const BUDGET_LABELS: Record<BudgetKind, string> = {

    attempt: "attempt",

    modelRequest: "model request",

    execution: "execution"
};

// Tracks the counts and the deadline for one repair job.
export class Budget {

    private readonly limits: JobBudget;

    private readonly startedAt: number;

    private readonly used: Record<BudgetKind, number> = {

        attempt: 0,

        modelRequest: 0,

        execution: 0
    };

    constructor(limits: JobBudget, startedAt: number) {

        this.limits = limits;

        this.startedAt = startedAt;
    }

    // Returns why the next spend of this kind is not allowed, or null.
    blockReason(kind: BudgetKind, now: number): string | null {

        if (now - this.startedAt >= this.limits.jobDeadlineMs) {

            return "job deadline exceeded";
        }

        if (this.used[kind] >= this.limit(kind)) {

            return `${BUDGET_LABELS[kind]} budget exhausted`;
        }

        return null;
    }

    spend(kind: BudgetKind): void {

        if (this.used[kind] >= this.limit(kind)) {

            throw new Error(
                `${BUDGET_LABELS[kind]} budget exhausted`
            );
        }

        this.used[kind] += 1;
    }

    snapshot(): { attempts: number; modelRequests: number; executions: number } {

        return {

            attempts: this.used.attempt,

            modelRequests: this.used.modelRequest,

            executions: this.used.execution
        };
    }

    private limit(kind: BudgetKind): number {

        switch (kind) {

            case "attempt":
                return this.limits.maxAttempts;

            case "modelRequest":
                return this.limits.maxModelRequests;

            case "execution":
                return this.limits.maxExecutions;
        }
    }
}
