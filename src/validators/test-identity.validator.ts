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

// Reads test names from TAP lines such as "ok 1 - name" and "not ok 2 - name".
// Directives such as "# SKIP" are removed from the name.
export function parseTapTestNames(output: string): string[] {

    const names = new Set<string>();

    for (const line of output.split(/\r?\n/)) {

        const match = line.match(/^\s*(?:not )?ok \d+ - (.+?)\s*$/);

        if (match?.[1]) {

            names.add(
                match[1].replace(/\s+#\s.*$/, "").trim()
            );
        }
    }

    return [...names];
}

type TestListing =
    | { names: string[] }
    | { error: string };

async function listTests(

    root: string

): Promise<TestListing> {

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

    return { names: parseTapTestNames(run.stdout) };
}

// Every test name in the unpatched repository must still exist after the
// patch. Added tests are allowed. Removed or renamed tests fail.
export const testIdentityValidator: ValidationPlugin = {

    id: "test-identity",

    stage: "execution",

    required: true,

    async run(ctx) {

        const before = await listTests(ctx.workspace.repositoryPath);

        if ("error" in before) {

            return blocked(
                `Baseline test names unavailable: ${before.error}`
            );
        }

        const after = await listTests(ctx.workspace.workspacePath);

        if ("error" in after) {

            return blocked(
                `Patched test names unavailable: ${after.error}`
            );
        }

        if (before.names.length === 0) {

            return blocked(
                "Baseline has no test names, so test identity cannot be checked"
            );
        }

        const missing = before.names.filter(

            name => !after.names.includes(name)
        );

        if (missing.length > 0) {

            return failed(
                `Test names removed or renamed: ${missing.join(", ")}`
            );
        }

        return passed(
            `${before.names.length} baseline test name(s) preserved`
        );
    }
};
