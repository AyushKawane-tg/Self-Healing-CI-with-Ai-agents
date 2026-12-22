import assert from "node:assert/strict";

import {
    runTests
} from "../../src/services/test-runner.service.js";

import {
    collectFailureContext
} from "../../src/services/failure-collector.service.js";

import {
    diagnoseFailure
} from "../../src/services/diagnosis.service.js";

async function main() {

    console.log("[System] Executing tests");

    const testResult = await runTests();

    assert.equal(testResult.success, false);

    console.log("[System] Collecting failure context");

    const context =
        await collectFailureContext(testResult);

    console.log("[Omega] Analyzing failure");

    const result =
        await diagnoseFailure(context);

    console.log(
        JSON.stringify(result, null, 2)
    );

    assert.equal(
        result.success,
        true,
        result.error ?? "Diagnosis failed"
    );

    assert.ok(result.diagnosis);

    const diagnosis = result.diagnosis;

    assert.equal(
        diagnosis.failureId,
        context.failureId
    );

    assert.equal(
        diagnosis.category,
        "logical_bug"
    );

    assert.ok(
        diagnosis.affectedFiles.includes(
            "src/calculator.js"
        )
    );

    assert.ok(
        diagnosis.affectedFunctions.includes(
            "add"
        )
    );

    assert.equal(
        diagnosis.repairable,
        true
    );

    assert.equal(
        diagnosis.requiresHumanApproval,
        true
    );

    console.log(
        "[System] Diagnosis integration PASSED"
    );
}

main().catch(error => {

    console.error(
        "[System] Diagnosis integration FAILED",
        error
    );

    process.exitCode = 1;
});