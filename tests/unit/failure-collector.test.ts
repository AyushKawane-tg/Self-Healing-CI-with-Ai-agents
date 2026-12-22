import assert from "node:assert/strict";

import {
    runTests
} from "../../src/services/test-runner.service.js";

import {
    collectFailureContext
} from "../../src/services/failure-collector.service.js";

async function main() {

    console.log("[System] Executing tests");

    const result = await runTests();

    assert.equal(result.success, false);

    console.log("[System] Collecting failure context");

    const context =
        await collectFailureContext(result);

    console.log(
        JSON.stringify(context, null, 2)
    );

    assert.equal(
        context.category,
        "test_failure"
    );

    assert.equal(
        context.execution.failedTests,
        1
    );

    assert.equal(
        context.failedTests.length,
        1
    );

    const failedTest = context.failedTests[0]!;

    assert.equal(
        failedTest.name,
        "should add two numbers"
    );

    assert.equal(failedTest.expected, "8");

    assert.equal(failedTest.actual, "2");

    assert.equal(
        failedTest.errorCode,
        "ERR_ASSERTION"
    );

    assert.equal(
        context.sourceFiles.length,
        1
    );

    assert.equal(
        context.testFiles.length,
        1
    );

    assert.equal(
        context.sourceFiles[0]!.hash.length,
        64
    );

    console.log(
        "[System] Failure collector integration PASSED"
    );
}

main().catch(error => {

    console.error(
        "[System] Failure collector integration FAILED",
        error
    );

    process.exitCode = 1;
});