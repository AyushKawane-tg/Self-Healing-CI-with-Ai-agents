import { randomUUID } from "node:crypto";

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

import type {
    TestRequest,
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

import {
    evaluateAllowlist,
    type AllowlistDecision
} from "./execution-allowlist.js";

import {
    ALLOWED_FILES,
    WORKSPACE_MARKER,
    listWorkspaceFiles
} from "./workspace.service.js";

import {
    logger
} from "../utils/logger.js";

import type {
    QualityGate
} from "./quality-gate.service.js";

const MANIFEST_PATH = "package.json";

const TEST_TIMEOUT_MS = 30000;

export interface ValidationDeps {

    testRunner?: (request: TestRequest) => Promise<TestResult>;

    allowlist?: (

        workspace: Workspace,

        patch: PatchResult,

        context: FailureContext

    ) => Promise<AllowlistDecision>;

    expectedManifestHash?: string;

    // Runs after every built-in check. A required validator that fails or is
    // blocked rejects the repair.
    qualityGate?: QualityGate;

    // Environment passed to the gate. Defaults to process.env.
    env?: NodeJS.ProcessEnv;
}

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

// Pure check of the repaired run against the baseline run.
export function evaluateExecutionResult(

    before: TestResult,

    after: TestResult

): ValidationCheck[] {

    const comparison = compareTests(before, after);

    return [

        {
            name: "Count preserved",

            passed: after.totalTests === before.totalTests,

            details: `Before: ${before.totalTests}, after: ${after.totalTests}`
        },

        {
            name: "Zero failed tests",

            passed: after.failedTests === 0,

            details: `Failed tests: ${after.failedTests}`
        },

        {
            name: "Zero skipped tests",

            passed: after.skippedTests === 0,

            details: `Skipped tests: ${after.skippedTests}`
        },

        {
            name: "Zero cancelled tests",

            passed: after.cancelledTests === 0,

            details: `Cancelled tests: ${after.cancelledTests}`
        },

        {
            name: "Non-empty suite",

            passed: (after.totalTests ?? 0) > 0,

            details: `Total tests: ${after.totalTests}`
        },

        {
            name: "All baseline tests passed",

            passed: after.passedTests === before.totalTests,

            details: `Passed: ${after.passedTests} of ${before.totalTests} baseline tests`
        },

        {
            name: "Pass rate improved",

            passed: comparison.passRateAfter >

                comparison.passRateBefore,

            details: `Pass rate: ${comparison.passRateBefore}% to ${comparison.passRateAfter}%`
        }
    ];
}

export async function validateRepair(

    workspace: Workspace,

    context: FailureContext,

    patch: PatchResult,

    before: TestResult,

    deps: ValidationDeps = {}

): Promise<ValidationResult> {

    const startTime = Date.now();

    const validationId = randomUUID();

    const testRunner = deps.testRunner ?? runTests;

    const allowlist = deps.allowlist ?? evaluateAllowlist;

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

    async function verifyManifest(

        expectedHash: string

    ): Promise<boolean> {

        const path = await resolveSafeFile(

            workspace.workspacePath,

            MANIFEST_PATH
        );

        return await hashFile(path) === expectedHash;
    }

    try {

        // 1. Verify correlation IDs and status.

        requireCheck(

            "Workspace status",

            workspace.status === "patched",

            `Current status: ${workspace.status}`
        );

        requireCheck(

            "Workspace correlation",

            patch.workspaceId === workspace.workspaceId,

            "Patch must belong to this workspace"
        );

        requireCheck(

            "Patch status",

            patch.success &&

            patch.appliedChanges.length > 0,

            `Patch success: ${patch.success}, changes: ${patch.appliedChanges.length}`
        );

        requireCheck(

            "Failure correlation",

            workspace.failureId === context.failureId &&

            before.timestamp === context.timestamp,

            "Failure context must match baseline execution"
        );

        requireCheck(

            "Repair correlation",

            patch.repairId.length > 0,

            "Patch must reference a repair"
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

        // 2. Verify source and test integrity.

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

        // 3. Verify the package manifest.

        const expectedManifestHash =

            deps.expectedManifestHash ??

            await hashFile(

                join(workspace.repositoryPath, MANIFEST_PATH)
            );

        requireCheck(

            "Manifest integrity",

            await verifyManifest(expectedManifestHash),

            `${MANIFEST_PATH} must match its baseline hash`
        );

        // 4. Verify the workspace holds only allowed files.

        // The ownership marker is written by createWorkspace, so it is not an extra file.
        const inventory = (await listWorkspaceFiles(

            workspace.workspacePath
        )).filter(file => file !== WORKSPACE_MARKER);

        const unauthorized = inventory.filter(

            file => !ALLOWED_FILES.includes(file)
        );

        const missing = ALLOWED_FILES.filter(

            file => !inventory.includes(file)
        );

        requireCheck(

            "Unauthorized files",

            unauthorized.length === 0 &&

            missing.length === 0,

            `Unexpected: [${unauthorized.join(", ")}] Missing: [${missing.join(", ")}]`
        );

        // 5. Validate JavaScript syntax.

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

        // 6. Gate execution on the allowlist. Tests never run
        // for a repair the allowlist does not accept.

        const gate = await allowlist(

            workspace,

            patch,

            context
        );

        checks.push({

            name: "Execution allowlist",

            passed: gate.allowed,

            details: gate.reason
        });

        if (!gate.allowed) {

            throw new Error(
                `manual_review_required: ${gate.reason}`
            );
        }

        // 7. Execute tests inside patched workspace.

        logger.info(
            "Executing repaired application tests",
            {
                validationId,
                failureId: context.failureId,
                workspaceId: workspace.workspaceId,
                repairId: patch.repairId
            }
        );

        after = await testRunner({

            repositoryPath: workspace.workspacePath,

            timeoutMs: TEST_TIMEOUT_MS
        });

        comparison = compareTests(before, after);

        // 8. Verify integrity again after execution.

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

        requireCheck(

            "Post-execution manifest integrity",

            await verifyManifest(expectedManifestHash),

            "Manifest must remain unchanged during testing"
        );

        // 9. Verify test results.

        requireCheck(

            "Test execution",

            after.success &&

            after.exitCode === 0,

            `Execution status: ${after.status}`
        );

        for (const executionCheck of evaluateExecutionResult(before, after)) {

            requireCheck(

                executionCheck.name,

                executionCheck.passed,

                executionCheck.details
            );
        }

        // 10. Run the quality gate. The decision is made by the validators,
        // not by a model.

        if (deps.qualityGate) {

            const gateResult = await deps.qualityGate.runGate({

                workspace,

                failure: context,

                patch,

                baseline: before,

                env: deps.env ?? process.env
            });

            const rejecting: string[] = [];

            for (const result of gateResult.results) {

                const blocking = result.outcome.status === "failed" ||

                    result.outcome.status === "blocked";

                if (blocking && result.required) {

                    rejecting.push(result.id);
                }

                checks.push({

                    name: `Quality gate: ${result.id}`,

                    passed: !(blocking && result.required),

                    details: `${result.outcome.status}${result.required ? "" : " (optional)"}: ${result.outcome.reason}`
                });
            }

            if (!gateResult.passed) {

                throw new Error(
                    `Quality gate failed: ${rejecting.join(", ")}`
                );
            }
        }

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
