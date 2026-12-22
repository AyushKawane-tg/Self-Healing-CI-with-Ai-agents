import { readFile } from "node:fs/promises";

import { join } from "node:path";

import type {
    Workspace
} from "../types/workspace.types.js";

import type {
    FailureContext
} from "../types/failure-context.types.js";

import type {
    PatchResult
} from "../types/patch.types.js";

import {
    resolveSafeFile
} from "../utils/path.util.js";

import {
    hashFile
} from "../utils/hash.util.js";

export interface AllowlistDecision {

    allowed: boolean;

    reason: string;
}

const CALCULATOR_PATH = "src/calculator.js";

const TEST_PATH = "tests/calculator.test.js";

const MANIFEST_PATH = "package.json";

// The fixture with the add() correction applied. The gate compares
// whitespace-stripped text, so spacing and line-ending changes pass.
const CORRECTED_CALCULATOR_SOURCE = `
export function add(a, b) {
    return a + b;
}

export function subtract(a, b) {
    return a - b;
}

export function multiply(a, b) {
    return a * b;
}

export function divide(a, b) {

    if (b === 0) {
        throw new Error("Cannot divide by zero");
    }

    return a / b;
}
`;

function stripWhitespace(text: string): string {

    return text.replace(/\s+/g, "");
}

function reject(reason: string): AllowlistDecision {

    return {

        allowed: false,

        reason
    };
}

export async function evaluateAllowlist(

    workspace: Workspace,

    patch: PatchResult,

    context: FailureContext

): Promise<AllowlistDecision> {

    for (const change of patch.appliedChanges) {

        if (change.path !== CALCULATOR_PATH) {

            return reject(
                `unauthorized changed file: ${change.path}`
            );
        }
    }

    try {

        const calculatorPath = await resolveSafeFile(

            workspace.workspacePath,

            CALCULATOR_PATH
        );

        const calculator = await readFile(
            calculatorPath,
            "utf8"
        );

        if (

            stripWhitespace(calculator) !==

            stripWhitespace(CORRECTED_CALCULATOR_SOURCE)
        ) {

            return reject(
                `${CALCULATOR_PATH} is not the pinned correction`
            );
        }

        const baselineTest = context.testFiles.find(

            file => file.path === TEST_PATH
        );

        if (!baselineTest) {

            return reject(
                `no baseline hash for ${TEST_PATH}`
            );
        }

        const testPath = await resolveSafeFile(

            workspace.workspacePath,

            TEST_PATH
        );

        if (await hashFile(testPath) !== baselineTest.hash) {

            return reject(
                `${TEST_PATH} differs from its baseline`
            );
        }

        const manifestPath = await resolveSafeFile(

            workspace.workspacePath,

            MANIFEST_PATH
        );

        const baselineManifest = await hashFile(

            join(workspace.repositoryPath, MANIFEST_PATH)
        );

        if (await hashFile(manifestPath) !== baselineManifest) {

            return reject(
                `${MANIFEST_PATH} differs from its baseline`
            );
        }

    } catch (error) {

        // Fail closed: an unreadable or unsafe file blocks execution.
        return reject(

            `allowlist check failed: ${error instanceof Error
                ? error.message
                : String(error)}`
        );
    }

    return {

        allowed: true,

        reason: `Only ${CALCULATOR_PATH} changed, and it matches the pinned correction`
    };
}
