import assert from "node:assert/strict";

import {
    runTests
} from "../../src/services/test-runner.service.js";

async function main() {

    console.log("[System] Starting test runner");

    const result = await runTests({
        timeoutMs: 30000
    });

    console.log(JSON.stringify(result, null, 2));

    assert.equal(result.success, false);
    assert.equal(result.status, "failed");
    assert.equal(result.exitCode, 1);

    assert.equal(result.totalTests, 5);
    assert.equal(result.passedTests, 4);
    assert.equal(result.failedTests, 1);

    assert.match(
        result.stdout + result.stderr,
        /should add two numbers/
    );

    console.log(
        "[System] Test runner integration PASSED"
    );
}

main().catch((error) => {

    console.error(
        "[System] Test runner integration FAILED",
        error
    );

    process.exitCode = 1;
});