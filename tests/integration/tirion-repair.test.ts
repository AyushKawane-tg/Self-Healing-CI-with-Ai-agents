import assert from "node:assert/strict";

import { readFile } from "node:fs/promises";

import { createHash } from "node:crypto";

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

    const diagnosis = diagnosisResult.diagnosis;

    console.log("[System] Requesting AI-generated repair");

    const repairResult = await generateRepair(

        context,

        diagnosis,

        tirionGenerator
    );

    console.log(
        JSON.stringify(repairResult, null, 2)
    );

    assert.equal(
        repairResult.success,
        true,
        repairResult.error ?? "Repair failed"
    );

    assert.ok(repairResult.proposal);

    const proposal = repairResult.proposal;

    assert.equal(
        proposal.failureId,
        context.failureId
    );

    assert.equal(
        proposal.requiresHumanApproval,
        true
    );

    assert.equal(proposal.changes.length, 1);

    const change = proposal.changes[0]!;

    assert.equal(
        change.path,
        "src/calculator.js"
    );

    assert.match(
        change.newContent,
        /return\s+a\s*\+\s*b/
    );

    // Verify original source and test files
    // have not been modified.

    const protectedFiles = [

        ...context.sourceFiles,

        ...context.testFiles
    ];

    for (const file of protectedFiles) {

        const content = await readFile(
            `demo-repository/${file.path}`,
            "utf8"
        );

        const currentHash = createHash("sha256")
            .update(content)
            .digest("hex");

        assert.equal(

            currentHash,

            file.hash,

            `Original file modified: ${file.path}`
        );
    }

    console.log(
        "[System] Original source and tests remain unchanged"
    );

    console.log(
        `[System] Total duration: ${Date.now() - startTime} ms`
    );

    console.log(
        "[System] Tirion repair integration PASSED"
    );
}

main().catch(error => {

    console.error(
        "[System] Tirion repair integration FAILED",
        error
    );

    process.exitCode = 1;
});