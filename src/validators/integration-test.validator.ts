import { readFile } from "node:fs/promises";

import { join } from "node:path";

import { runBounded } from "../utils/process.util.js";

import {
    blocked,
    failed,
    findNpmCli,
    minimalEnv,
    passed
} from "./shared.js";

import type {
    ValidationPlugin
} from "./types.js";

const INTEGRATION_TIMEOUT_MS = 120000;

const SCRIPT_NAME = "test:integration";

async function hasIntegrationScript(

    workspacePath: string

): Promise<boolean | string> {

    let manifest: unknown;

    try {

        manifest = JSON.parse(

            await readFile(join(workspacePath, "package.json"), "utf8")
        );

    } catch (error) {

        return `package.json unreadable: ${error instanceof Error
            ? error.message
            : String(error)}`;
    }

    const scripts = (manifest as { scripts?: Record<string, unknown> })

        ?.scripts;

    return typeof scripts?.[SCRIPT_NAME] === "string";
}

// Runs the repository's `test:integration` npm script in the patched
// workspace. A repository without that script is blocked, never passed.
export function createIntegrationTestValidator(

    required: boolean

): ValidationPlugin {

    return {

        id: "integration-test",

        stage: "execution",

        required,

        async run(ctx) {

            const found = await hasIntegrationScript(

                ctx.workspace.workspacePath
            );

            if (typeof found === "string") {

                return blocked(found);
            }

            if (!found) {

                return blocked(`No "${SCRIPT_NAME}" script in package.json`);
            }

            const npmCli = findNpmCli();

            if (!npmCli) {

                return blocked("npm CLI not found");
            }

            const run = await runBounded(

                process.execPath,

                [npmCli, "run", SCRIPT_NAME],

                {
                    cwd: ctx.workspace.workspacePath,

                    timeoutMs: INTEGRATION_TIMEOUT_MS,

                    env: minimalEnv()
                }
            );

            if (run.timedOut) {

                return blocked(
                    `Integration tests timed out after ${INTEGRATION_TIMEOUT_MS} ms`
                );
            }

            if (run.error) {

                return blocked(run.error);
            }

            if (run.exitCode === 0) {

                return passed("Integration tests passed");
            }

            return failed(
                `Integration tests exited with code ${run.exitCode}`
            );
        }
    };
}
