import { runBounded } from "../utils/process.util.js";

import {
    blocked,
    failed,
    findNpmCli,
    minimalEnv,
    outcome,
    passed
} from "./shared.js";

import type {
    ValidationOutcome,
    ValidationPlugin
} from "./types.js";

const AUDIT_TIMEOUT_MS = 120000;

function isCount(value: unknown): value is number {

    return typeof value === "number" &&

        Number.isInteger(value) &&

        value >= 0;
}

// Reads the output of `npm audit --omit=dev --json`. Any audit error, such as
// a missing lockfile or an unreachable registry, is blocked, not passed. The
// gate fails on critical or high findings and passes otherwise.
export function parseAuditOutput(stdout: string): ValidationOutcome {

    let report: unknown;

    try {

        report = JSON.parse(stdout);

    } catch {

        return blocked("npm audit output is not JSON");
    }

    if (typeof report !== "object" || report === null) {

        return blocked("npm audit output is not an object");
    }

    const record = report as {

        error?: { code?: unknown };

        metadata?: { vulnerabilities?: Record<string, unknown> };
    };

    if (record.error) {

        const code = typeof record.error.code === "string"

            ? record.error.code

            : "unknown error";

        return blocked(`npm audit did not complete: ${code}`);
    }

    const counts = record.metadata?.vulnerabilities;

    if (
        !counts ||
        !isCount(counts.critical) ||
        !isCount(counts.high) ||
        !isCount(counts.moderate) ||
        !isCount(counts.low)
    ) {

        return blocked("npm audit output has no vulnerability summary");
    }

    if (counts.critical + counts.high > 0) {

        return failed(

            `${counts.critical} critical and ${counts.high} high vulnerabilities in production dependencies`
        );
    }

    return passed(

        `No critical or high production vulnerabilities (${counts.moderate} moderate, ${counts.low} low)`
    );
}

export const dependencyScanValidator: ValidationPlugin = {

    id: "dependency-scan",

    stage: "pre_execution",

    required: true,

    async run(ctx) {

        const npmCli = findNpmCli();

        if (!npmCli) {

            return blocked("npm CLI not found");
        }

        const run = await runBounded(

            process.execPath,

            [npmCli, "audit", "--omit=dev", "--json"],

            {
                cwd: ctx.workspace.workspacePath,

                timeoutMs: AUDIT_TIMEOUT_MS,

                env: minimalEnv()
            }
        );

        if (run.timedOut) {

            return blocked(
                `npm audit timed out after ${AUDIT_TIMEOUT_MS} ms`
            );
        }

        if (run.error) {

            return blocked(run.error);
        }

        const verdict = parseAuditOutput(run.stdout);

        return outcome(verdict.status, verdict.reason);
    }
};
