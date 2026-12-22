import { randomUUID } from "node:crypto";

import type {
    Workspace
} from "../types/workspace.types.js";

import type {
    FailureContext
} from "../types/failure-context.types.js";

import type {
    PatchResult
} from "../types/patch.types.js";

import type {
    TestResult
} from "../types/test-result.types.js";

import type {
    ValidationResult,
    ValidationCheck,
    SyntaxCheckResult,
    TestComparison
} from "../types/validation.types.js";

import {
    resolveSafeFile
} from "../utils/path.util.js";

import {
    hashFile
} from "../utils/hash.util.js";

import {
    checkSyntax
} from "./syntax-check.service.js";

import {
    runTests
} from "./test-runner.service.js";

function compareTests(

    before: TestResult,

    after: TestResult

): TestComparison {

    const totalBefore = before.totalTests ?? 0;

    const totalAfter = after.totalTests ?? 0;

    const passedBefore = before.passedTests ?? 0;

    const passedAfter = after.passedTests ?? 0;

    const passRateBefore = totalBefore > 0

        ? (passedBefore / totalBefore) * 100

        : 0;

    const passRateAfter = totalAfter > 0

        ? (passedAfter / totalAfter) * 100

        : 0;

    return {

        totalTestsBefore: totalBefore,

        totalTestsAfter: totalAfter,

        passedBefore,

        passedAfter,

        failedBefore: before.failedTests ?? 0,

        failedAfter: after.failedTests ?? 0,

        passRateBefore,

        passRateAfter,

        improvementPercentagePoints:

            passRateAfter - passRateBefore
    };
}

export async function validateRepair(

    workspace: Workspace,

    context: FailureContext,

    patch: PatchResult,

    before: TestResult

): Promise<ValidationResult> {

    const startTime = Date.now();

    const validationId = randomUUID();

    const checks: ValidationCheck[] = [];

    const syntaxResults: SyntaxCheckResult[] = [];

    let after: TestResult | null = null;

    let comparison: TestComparison | null = null;

    function requireCheck(

        name: string,

        passed: boolean,

        details: string

    ): void {

        checks.push({

            name,

            passed,

            details
        });

        if (!passed) {

            throw new Error(
                `${name}: ${details}`
            );
        }
    }

    async function verifyTests(): Promise<boolean> {

        for (const file of context.testFiles) {

            const path = await resolveSafeFile(

                workspace.workspacePath,

                file.path
            );

            if (await hashFile(path) !== file.hash) {

                return false;
            }
        }

        return true;
    }

    async function verifySources(): Promise<boolean> {

        const updatedHashes = new Map(

            patch.appliedChanges.map(change => [

                change.path,

                change.updatedHash
            ])
        );

        for (const file of context.sourceFiles) {

            const path = await resolveSafeFile(

                workspace.workspacePath,

                file.path
            );

            const expectedHash =

                updatedHashes.get(file.path) ??

                file.hash;

            if (await hashFile(path) !== expectedHash) {

                return false;
            }
        }

        return true;
    }

    try {

        // 1. Verify workspace and patch status.

        requireCheck(

            "Workspace status",

            workspace.status === "patched",

            `Current status: ${workspace.status}`
        );

        requireCheck(

            "Patch status",

            patch.success &&

            patch.workspaceId === workspace.workspaceId &&

            patch.appliedChanges.length > 0,

            "Patch must belong to this workspace"
        );

        requireCheck(

            "Failure correlation",

            workspace.failureId === context.failureId &&

            before.timestamp === context.timestamp,

            "Failure context must match baseline execution"
        );

        requireCheck(

            "Baseline test result",

            before.status === "failed" &&

            before.totalTests !== null &&

            before.totalTests > 0 &&

            before.failedTests !== null &&

            before.failedTests > 0 &&

            before.skippedTests === 0 &&

            before.cancelledTests === 0,

            "Baseline must contain reproducible test failures"
        );

        // 2. Verify workspace integrity.

        requireCheck(

            "Source integrity",

            await verifySources(),

            "Workspace source must match expected hashes"
        );

        requireCheck(

            "Test integrity",

            await verifyTests(),

            "Original tests must remain unchanged"
        );

        // 3. Validate JavaScript syntax.

        for (const change of patch.appliedChanges) {

            const syntax = await checkSyntax(

                workspace.workspacePath,

                change.path
            );

            syntaxResults.push(syntax);

            requireCheck(

                `Syntax: ${change.path}`,

                syntax.success,

                syntax.error ?? "Valid JavaScript syntax"
            );
        }

        // 4. Execute tests inside patched workspace.

        console.log(
            "[Validation] Executing repaired application tests"
        );

        after = await runTests({

            repositoryPath: workspace.workspacePath,

            timeoutMs: 30000
        });

        comparison = compareTests(before, after);

        // 5. Verify integrity again after execution.

        requireCheck(

            "Post-execution source integrity",

            await verifySources(),

            "Source files must remain unchanged during testing"
        );

        requireCheck(

            "Post-execution test integrity",

            await verifyTests(),

            "Tests must remain unchanged during execution"
        );

        // 6. Verify test results.

        requireCheck(

            "Test execution",

            after.success &&

            after.exitCode === 0,

            `Execution status: ${after.status}`
        );

        requireCheck(

            "Test count preservation",

            after.totalTests === before.totalTests,

            `Before: ${before.totalTests}, after: ${after.totalTests}`
        );

        requireCheck(

            "Zero failed tests",

            after.failedTests === 0,

            `Failed tests: ${after.failedTests}`
        );

        requireCheck(

            "Zero skipped tests",

            after.skippedTests === 0,

            `Skipped tests: ${after.skippedTests}`
        );

        requireCheck(

            "Zero cancelled tests",

            after.cancelledTests === 0,

            `Cancelled tests: ${after.cancelledTests}`
        );

        requireCheck(

            "Regression validation",

            after.passedTests === before.totalTests,

            "All baseline tests must pass"
        );

        requireCheck(

            "Repair improvement",

            comparison.passRateAfter >

            comparison.passRateBefore,

            `Pass rate: ${comparison.passRateBefore}% to ${comparison.passRateAfter}%`
        );

        return {

            validationId,

            failureId: context.failureId,

            repairId: patch.repairId,

            workspaceId: workspace.workspaceId,

            success: true,

            status: "validated",

            checks,

            syntaxResults,

            before,

            after,

            comparison,

            requiresHumanApproval: true,

            error: null,

            durationMs: Date.now() - startTime,

            timestamp: new Date().toISOString()
        };

    } catch (error) {

        workspace.status = "invalid";

        return {

            validationId,

            failureId: context.failureId,

            repairId: patch.repairId,

            workspaceId: workspace.workspaceId,

            success: false,

            status: "rejected",

            checks,

            syntaxResults,

            before,

            after,

            comparison,

            requiresHumanApproval: true,

            error: error instanceof Error

                ? error.message

                : String(error),

            durationMs: Date.now() - startTime,

            timestamp: new Date().toISOString()
        };
    }
}