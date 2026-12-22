import assert from "node:assert/strict";

import { join } from "node:path";

import {
    runTests
} from "../../src/services/test-runner.service.js";

import {
    collectFailureContext
} from "../../src/services/failure-collector.service.js";

import {
    diagnoseFailure
} from "../../src/services/diagnosis.service.js";

import {
    generateRepair
} from "../../src/services/repair.service.js";

import {
    tirionGenerator
} from "../../src/providers/tirion.provider.js";

import {
    createWorkspace,
    destroyWorkspace
} from "../../src/services/workspace.service.js";

import {
    applyRepair
} from "../../src/services/patch-executor.service.js";

import {
    validateRepair
} from "../../src/services/validation.service.js";

import {
    hashFile
} from "../../src/utils/hash.util.js";

async function main() {

    const startTime = Date.now();

    console.log("[System] Executing baseline tests");

    const before = await runTests();

    assert.equal(before.success, false);

    assert.equal(before.totalTests, 5);

    assert.equal(before.passedTests, 4);

    assert.equal(before.failedTests, 1);

    console.log("[System] Collecting failure context");

    const context =
        await collectFailureContext(before);

    console.log("[Omega] Diagnosing failure");

    const diagnosis =
        await diagnoseFailure(context);

    assert.ok(

        diagnosis.diagnosis,

        diagnosis.error ?? "Diagnosis failed"
    );

    console.log("[Tirion] Generating repair");

    const repair = await generateRepair(

        context,

        diagnosis.diagnosis,

        tirionGenerator
    );

    assert.ok(

        repair.proposal,

        repair.error ?? "Repair generation failed"
    );

    console.log("[Workspace] Creating workspace");

    const workspace =
        await createWorkspace(context);

    try {

        console.log("[Patch] Applying repair");

        const patch = await applyRepair(

            workspace,

            repair.proposal,

            context
        );

        assert.equal(

            patch.success,

            true,

            patch.error ?? "Patch failed"
        );

        console.log("[Validation] Validating repair");

        const validation = await validateRepair(

            workspace,

            context,

            patch,

            before
        );

        console.log(

            JSON.stringify(validation, null, 2)
        );

        assert.equal(

            validation.success,

            true,

            validation.error ?? "Validation failed"
        );

        assert.equal(

            validation.status,

            "validated"
        );

        assert.ok(validation.after);

        assert.ok(validation.comparison);

        assert.equal(

            validation.after.totalTests,

            5
        );

        assert.equal(

            validation.after.passedTests,

            5
        );

        assert.equal(

            validation.after.failedTests,

            0
        );

        assert.equal(

            validation.comparison.passRateBefore,

            80
        );

        assert.equal(

            validation.comparison.passRateAfter,

            100
        );

        assert.equal(

            validation.comparison.improvementPercentagePoints,

            20
        );

        assert.ok(

            validation.checks.every(
                check => check.passed
            )
        );

        assert.equal(

            validation.requiresHumanApproval,

            true
        );

        // Verify original repository integrity.

        for (const file of [

            ...context.sourceFiles,

            ...context.testFiles

        ]) {

            const currentHash = await hashFile(

                join(

                    workspace.repositoryPath,

                    file.path
                )
            );

            assert.equal(

                currentHash,

                file.hash,

                `Original file modified: ${file.path}`
            );
        }

        console.log(
            "[System] Original repository remains unchanged"
        );

        console.log(
            "[System] Baseline: 4/5 tests passed"
        );

        console.log(
            "[System] Repaired: 5/5 tests passed"
        );

        console.log(
            "[System] Improvement: 20 percentage points"
        );

        console.log(
            "[System] Repair validated successfully"
        );

    } finally {

        await destroyWorkspace(workspace);

        console.log(
            "[Workspace] Temporary workspace deleted"
        );
    }

    console.log(

        `[System] Total duration: ${Date.now() - startTime} ms`
    );

    console.log(
        "[System] Repair validation integration PASSED"
    );
}

main().catch(error => {

    console.error(

        "[System] Repair validation integration FAILED",

        error
    );

    process.exitCode = 1;
});