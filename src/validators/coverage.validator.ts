import { runBounded } from "../utils/process.util.js";

import {
    blocked,
    failed,
    minimalEnv,
    passed
} from "./shared.js";

import type {
    ValidationPlugin
} from "./types.js";

const COVERAGE_TIMEOUT_MS = 30000;

// Matches the "all files" row of the coverage table. The line prefix varies
// by reporter ("ℹ" for spec, "#" for TAP), so the prefix is not matched.
const ALL_FILES_ROW = /\ball files\s*\|\s*(\d+(?:\.\d+)?)\s*\|/;

// Returns the overall line coverage percentage, or null if no row is found.
export function parseLineCoverage(output: string): number | null {

    for (const line of output.split(/\r?\n/)) {

        const match = line.match(ALL_FILES_ROW);

        if (match?.[1]) {

            return Number(match[1]);
        }
    }

    return null;
}

type Measurement =
    | { linePct: number }
    | { error: string };

async function measure(root: string): Promise<Measurement> {

    const run = await runBounded(

        process.execPath,

        [
            "--test",

            "--test-reporter=spec",

            "--experimental-test-coverage"
        ],

        {
            cwd: root,

            timeoutMs: COVERAGE_TIMEOUT_MS,

            env: minimalEnv()
        }
    );

    if (run.timedOut) {

        return { error: "coverage run timed out" };
    }

    if (run.error) {

        return { error: run.error };
    }

    const linePct = parseLineCoverage(`${run.stdout}\n${run.stderr}`);

    if (linePct === null) {

        return {
            error: "no 'all files' row in node --test coverage output"
        };
    }

    return { linePct };
}

// Fails when line coverage after the patch is lower than before it. A run
// whose coverage cannot be parsed is blocked with the parse error.
export const coverageValidator: ValidationPlugin = {

    id: "coverage",

    stage: "execution",

    required: true,

    async run(ctx) {

        const before = await measure(ctx.workspace.repositoryPath);

        if ("error" in before) {

            return blocked(`Baseline coverage unavailable: ${before.error}`);
        }

        const after = await measure(ctx.workspace.workspacePath);

        if ("error" in after) {

            return blocked(`Patched coverage unavailable: ${after.error}`);
        }

        if (after.linePct < before.linePct) {

            return failed(
                `Line coverage fell from ${before.linePct}% to ${after.linePct}%`
            );
        }

        return passed(
            `Line coverage ${before.linePct}% to ${after.linePct}%`
        );
    }
};
