import assert from "node:assert/strict";

import { readFile } from "node:fs/promises";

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
    hashFile
} from "../../src/utils/hash.util.js";

async function main() {

    const startTime = Date.now();

    console.log("[System] Executing tests");

    const testResult = await runTests();

    assert.equal(testResult.success, false);

    console.log("[System] Collecting failure context");

    const context =
        await collectFailureContext(testResult);

    console.log("[Omega] Diagnosing failure");

    const diagnosisResult =
        await diagnoseFailure(context);

    assert.ok(
        diagnosisResult.diagnosis,
        diagnosisResult.error ?? "Diagnosis failed"
    );

    console.log("[Tirion] Generating repair");

    const repairResult = await generateRepair(

        context,

        diagnosisResult.diagnosis,

        tirionGenerator
    );

    assert.ok(
        repairResult.proposal,
        repairResult.error ?? "Repair failed"
    );

    console.log("[Workspace] Creating workspace");

    const workspace = await createWorkspace(
        context
    );

    console.log(
        JSON.stringify(workspace, null, 2)
    );

    try {

        console.log("[Patch] Applying repair");

        const patchResult = await applyRepair(

            workspace,

            repairResult.proposal,

            context
        );

        console.log(
            JSON.stringify(patchResult, null, 2)
        );

        assert.equal(
            patchResult.success,
            true,
            patchResult.error ?? "Patch failed"
        );

        assert.equal(
            workspace.status,
            "patched"
        );

        assert.equal(
            patchResult.appliedChanges.length,
            1
        );

        const patchedSource = await readFile(

            join(
                workspace.workspacePath,
                "src/calculator.js"
            ),

            "utf8"
        );

        assert.match(
            patchedSource,
            /return\s+a\s*\+\s*b/
        );

        // Verify all original source and test files.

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

        // Verify tests inside the workspace
        // have not been modified.

        for (const file of context.testFiles) {

            const currentHash = await hashFile(

                join(
                    workspace.workspacePath,
                    file.path
                )
            );

            assert.equal(
                currentHash,
                file.hash,
                `Workspace test modified: ${file.path}`
            );
        }

        console.log(
            "[System] Original repository remains unchanged"
        );

        console.log(
            "[System] Workspace tests remain unchanged"
        );

        console.log(
            "[System] Repair applied successfully"
        );

    } finally {

        await destroyWorkspace(workspace);

        console.log(
            "[Workspace] Temporary workspace deleted"
        );
    }

    assert.equal(workspace.status, "deleted");

    console.log(
        `[System] Total duration: ${Date.now() - startTime} ms`
    );

    console.log(
        "[System] Workspace patch integration PASSED"
    );
}

main().catch(error => {

    console.error(
        "[System] Workspace patch integration FAILED",
        error
    );

    process.exitCode = 1;
});