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

const TSC_TIMEOUT_MS = 60000;

// Returns the TypeScript compiler script in the workspace, or null if absent.
export type CompilerLocator = (workspacePath: string) => string | null;

export const defaultCompilerLocator: CompilerLocator = workspacePath => {

    const candidate = join(

        workspacePath,

        "node_modules",

        "typescript",

        "bin",

        "tsc"
    );

    return existsSync(candidate) ? candidate : null;
};

export function createTypeScriptValidator(

    locate: CompilerLocator = defaultCompilerLocator

): ValidationPlugin {

    return {

        id: "typescript",

        stage: "pre_execution",

        required: true,

        async run(ctx) {

            const workspacePath = ctx.workspace.workspacePath;

            const tsconfigPath = join(workspacePath, "tsconfig.json");

            if (!existsSync(tsconfigPath)) {

                return skipped("No tsconfig.json in workspace");
            }

            const compiler = locate(workspacePath);

            if (!compiler) {

                return blocked(
                    "TypeScript compiler not found in workspace node_modules"
                );
            }

            const run = await runBounded(

                process.execPath,

                [compiler, "--noEmit", "-p", tsconfigPath],

                {
                    cwd: workspacePath,

                    timeoutMs: TSC_TIMEOUT_MS,

                    env: minimalEnv()
                }
            );

            if (run.timedOut) {

                return blocked(
                    `tsc timed out after ${TSC_TIMEOUT_MS} ms`
                );
            }

            if (run.error) {

                return blocked(run.error);
            }

            if (run.exitCode === 0) {

                return passed("tsc --noEmit passed");
            }

            return failed(

                firstLine(run.stdout + "\n" + run.stderr) ||

                `tsc exited with code ${run.exitCode}`
            );
        }
    };
}

export const typescriptValidator = createTypeScriptValidator();
