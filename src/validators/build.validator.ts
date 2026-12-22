import { existsSync } from "node:fs";

import { readFile } from "node:fs/promises";

import { join } from "node:path";

import { runBounded } from "../utils/process.util.js";

import {
    blocked,
    failed,
    findNpmCli,
    firstLine,
    minimalEnv,
    passed,
    skipped
} from "./shared.js";

import type {
    ValidationPlugin
} from "./types.js";

const BUILD_TIMEOUT_MS = 120000;

export const buildValidator: ValidationPlugin = {

    id: "build",

    stage: "execution",

    required: true,

    async run(ctx) {

        const workspacePath = ctx.workspace.workspacePath;

        const manifestPath = join(workspacePath, "package.json");

        if (!existsSync(manifestPath)) {

            return skipped("No package.json in workspace");
        }

        let manifest: unknown;

        try {

            manifest = JSON.parse(
                await readFile(manifestPath, "utf8")
            );

        } catch {

            return blocked("package.json is not valid JSON");
        }

        const scripts = typeof manifest === "object" && manifest !== null

            ? (manifest as { scripts?: Record<string, unknown> }).scripts

            : undefined;

        if (typeof scripts?.build !== "string") {

            return skipped("No build script in package.json");
        }

        const npmCli = findNpmCli();

        if (!npmCli) {

            return blocked("npm CLI not found");
        }

        const run = await runBounded(

            process.execPath,

            [npmCli, "run", "build"],

            {
                cwd: workspacePath,

                timeoutMs: BUILD_TIMEOUT_MS,

                env: minimalEnv()
            }
        );

        if (run.timedOut) {

            return blocked(
                `npm run build timed out after ${BUILD_TIMEOUT_MS} ms`
            );
        }

        if (run.error) {

            return blocked(run.error);
        }

        if (run.exitCode === 0) {

            return passed("npm run build passed");
        }

        return failed(

            firstLine(run.stderr + "\n" + run.stdout) ||

            `npm run build exited with code ${run.exitCode}`
        );
    }
};
