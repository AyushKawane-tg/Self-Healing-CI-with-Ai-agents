import { existsSync } from "node:fs";

import { join } from "node:path";

import { runBounded } from "../utils/process.util.js";

import {
    blocked,
    failed,
    firstLine,
    minimalEnv,
    passed,
    skipped
} from "./shared.js";

import type {
    ValidationPlugin
} from "./types.js";

const ESLINT_TIMEOUT_MS = 120000;

const ESLINT_CONFIG_FILES = [

    "eslint.config.js",
    "eslint.config.mjs",
    "eslint.config.cjs",
    ".eslintrc",
    ".eslintrc.js",
    ".eslintrc.cjs",
    ".eslintrc.json",
    ".eslintrc.yml",
    ".eslintrc.yaml"
];

// Returns the ESLint entry script in the workspace, or null if absent.
// The shell shim node_modules/.bin/eslint cannot be spawned without a shell
// on Windows, so the validator runs the script it points to.
export type EslintLocator = (workspacePath: string) => string | null;

export const defaultEslintLocator: EslintLocator = workspacePath => {

    const candidate = join(

        workspacePath,

        "node_modules",

        "eslint",

        "bin",

        "eslint.js"
    );

    return existsSync(candidate) ? candidate : null;
};

export function createEslintValidator(

    locate: EslintLocator = defaultEslintLocator

): ValidationPlugin {

    return {

        id: "eslint",

        stage: "pre_execution",

        required: true,

        async run(ctx) {

            const workspacePath = ctx.workspace.workspacePath;

            const hasConfig = ESLINT_CONFIG_FILES.some(file =>

                existsSync(join(workspacePath, file))
            );

            if (!hasConfig) {

                return skipped("No ESLint config in workspace");
            }

            const eslint = locate(workspacePath);

            if (!eslint) {

                return skipped(
                    "ESLint is not installed in workspace node_modules"
                );
            }

            const run = await runBounded(

                process.execPath,

                [eslint, "."],

                {
                    cwd: workspacePath,

                    timeoutMs: ESLINT_TIMEOUT_MS,

                    env: minimalEnv()
                }
            );

            if (run.timedOut) {

                return blocked(
                    `ESLint timed out after ${ESLINT_TIMEOUT_MS} ms`
                );
            }

            if (run.error) {

                return blocked(run.error);
            }

            if (run.exitCode === 0) {

                return passed("ESLint reported no problems");
            }

            return failed(

                firstLine(run.stdout + "\n" + run.stderr) ||

                `ESLint exited with code ${run.exitCode}`
            );
        }
    };
}

export const eslintValidator = createEslintValidator();
