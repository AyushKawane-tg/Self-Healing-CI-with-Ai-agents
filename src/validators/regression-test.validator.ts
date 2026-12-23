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

const TEST_TIMEOUT_MS = 30000;

// Names of tests reported as "ok" in TAP output. "not ok" lines and tests
// carrying a SKIP or TODO directive are not counted as passing.
export function parsePassingTestNames(output: string): string[] {

    const names = new Set<string>();

    for (const line of output.split(/\r?\n/)) {

        const match = line.match(/^\s*ok \d+ - (.+)$/);

        const raw = match?.[1]?.trimEnd();

        if (!raw || /\s#\s*(skip|todo)\b/i.test(raw)) {

            continue;
        }

        names.add(raw.replace(/\s#\s.*$/, "").trim());
    }

    return [...names];
}

export type TapRunner = (

    root: string

) => Promise<{ output: string } | { error: string }>;

export const defaultTapRunner: TapRunner = async root => {

    const run = await runBounded(

        process.execPath,

        ["--test", "--test-reporter=tap"],

        {
            cwd: root,

            timeoutMs: TEST_TIMEOUT_MS,

            env: minimalEnv()
        }
    );

    if (run.timedOut) {

        return { error: "test run timed out" };
    }

    if (run.error) {

        return { error: run.error };
    }

    return { output: run.stdout };
};

// Every test that passed on the unpatched repository must still pass after
// the patch. With no passing baseline test the check cannot be made, so the
// result is blocked.
export function createRegressionTestValidator(

    required: boolean,

    runTap: TapRunner = defaultTapRunner

): ValidationPlugin {

    return {

        id: "regression-test",

        stage: "execution",

        required,

        async run(ctx) {

            const before = await runTap(ctx.workspace.repositoryPath);

            if ("error" in before) {

                return blocked(
                    `Baseline test run unavailable: ${before.error}`
                );
            }

            const after = await runTap(ctx.workspace.workspacePath);

            if ("error" in after) {

                return blocked(
                    `Patched test run unavailable: ${after.error}`
                );
            }

            const baselinePassing = parsePassingTestNames(before.output);

            if (baselinePassing.length === 0) {

                return blocked(
                    "No baseline test passed, so regressions cannot be checked"
                );
            }

            const patchedPassing = new Set(

                parsePassingTestNames(after.output)
            );

            const regressed = baselinePassing.filter(

                name => !patchedPassing.has(name)
            );

            if (regressed.length > 0) {

                return failed(
                    `Previously passing tests no longer pass: ${regressed.join(", ")}`
                );
            }

            return passed(
                `${baselinePassing.length} baseline passing test(s) still pass`
            );
        }
    };
}
