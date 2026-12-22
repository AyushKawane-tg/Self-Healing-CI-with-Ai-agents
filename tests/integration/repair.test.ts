import assert from "node:assert/strict";

import { readFile } from "node:fs/promises";

import {
    createHash
} from "node:crypto";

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

    console.log("[System] Executing tests");

    const testResult = await runTests();

    assert.equal(testResult.success, false);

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

    const source = context.sourceFiles[0]!;

    console.log("[System] Testing repair generation");

    const mockGenerator = async (
        _prompt: string
    ): Promise<string> => {

        return JSON.stringify({

            summary: "Correct the addition function",

            changes: [
                {
                    path: source.path,

                    originalHash: source.hash,

                    newContent: source.content.replace(
                        "return a - b;",
                        "return a + b;"
                    ),

                    explanation:
                        "Use addition instead of subtraction"
                }
            ]
        });
    };

    const result = await generateRepair(
    context,
    diagnosis,
    tirionGenerator
);

    console.log(
        JSON.stringify(result, null, 2)
    );

    assert.equal(
        result.success,
        true,
        result.error ?? "Repair generation failed"
    );

    assert.ok(result.proposal);

    assert.equal(
        result.proposal.changes.length,
        1
    );

    assert.equal(
        result.proposal.requiresHumanApproval,
        true
    );

    const originalContent = await readFile(
        "demo-repository/src/calculator.js",
        "utf8"
    );

    const currentHash = createHash("sha256")
        .update(originalContent)
        .digest("hex");

    assert.equal(currentHash, source.hash);

    console.log(
        "[System] Original source remains unchanged"
    );

    console.log(
        "[System] Repair service integration PASSED"
    );
}

main().catch(error => {

    console.error(
        "[System] Repair service integration FAILED",
        error
    );

    process.exitCode = 1;
});