import { runTests } from "../services/test-runner.service.js";

import {
    failed,
    passed
} from "./shared.js";

import type {
    ValidationPlugin
} from "./types.js";

const TEST_TIMEOUT_MS = 30000;

export const unitTestsValidator: ValidationPlugin = {

    id: "unit-tests",

    stage: "execution",

    required: true,

    async run(ctx) {

        const result = await runTests({

            repositoryPath: ctx.workspace.workspacePath,

            timeoutMs: TEST_TIMEOUT_MS
        });

        if (result.success) {

            return passed(
                `${result.passedTests} of ${result.totalTests} tests passed`
            );
        }

        return failed(

            result.error ??

            `Test status ${result.status}: ${result.failedTests ?? "unknown"} failed`
        );
    }
};
