import assert from "node:assert/strict";

import { randomUUID } from "node:crypto";

import {
    mkdir,
    mkdtemp,
    readFile,
    rm,
    writeFile
} from "node:fs/promises";

import { tmpdir } from "node:os";

import { join } from "node:path";

import {
    afterEach,
    beforeEach,
    describe,
    it
} from "node:test";

import {
    applyRepair
} from "../../src/services/patch-executor.service.js";

import {
    evaluateExecutionResult,
    validateRepair,
    type ValidationDeps
} from "../../src/services/validation.service.js";

import {
    runTests
} from "../../src/services/test-runner.service.js";

import {
    createWorkspace,
    destroyWorkspace
} from "../../src/services/workspace.service.js";

import type {
    FailureContext
} from "../../src/types/failure-context.types.js";

import type {
    PatchResult
} from "../../src/types/patch.types.js";

import type {
    RepairProposal
} from "../../src/types/repair.types.js";

import type {
    TestRequest,
    TestResult
} from "../../src/types/test-result.types.js";

import type {
    ValidationResult
} from "../../src/types/validation.types.js";

import type {
    Workspace
} from "../../src/types/workspace.types.js";

import {
    REPOSITORY_PATH,
    correctCalculator,
    createBaselineContext,
    createBaselineResult
} from "./support/fixture.js";

let context: FailureContext;

let workspace: Workspace;

let before: TestResult;

let original: string;

const scratchDirs: string[] = [];

beforeEach(async () => {

    context = await createBaselineContext();

    workspace = await createWorkspace(context);

    before = createBaselineResult(context);

    original = await readFile(

        join(REPOSITORY_PATH, "src/calculator.js"),

        "utf8"
    );
});

afterEach(async () => {

    await destroyWorkspace(workspace);

    for (const dir of scratchDirs.splice(0)) {

        await rm(dir, {
            recursive: true,
            force: true
        });
    }
});

function proposalFor(newContent: string): RepairProposal {

    return {

        repairId: randomUUID(),

        failureId: context.failureId,

        summary: "Correct the add() operator",

        changes: [{

            path: "src/calculator.js",

            originalHash: context.sourceFiles[0].hash,

            newContent,

            explanation: "Test fixture repair"
        }],

        requiresHumanApproval: true
    };
}

async function patchWith(newContent: string): Promise<PatchResult> {

    const patch = await applyRepair(

        workspace,

        proposalFor(newContent),

        context
    );

    assert.equal(

        patch.success,

        true,

        patch.error ?? "patch failed"
    );

    return patch;
}

function passingRun(): TestResult {

    return {

        success: true,

        status: "passed",

        exitCode: 0,

        totalTests: 5,

        passedTests: 5,

        failedTests: 0,

        skippedTests: 0,

        cancelledTests: 0,

        stdout: "",

        stderr: "",

        error: null,

        durationMs: 1,

        timestamp: new Date().toISOString()
    };
}

// A fake runner that records every call. A rejected repair must never reach it.
function recordingRunner(result: TestResult = passingRun()) {

    const calls: TestRequest[] = [];

    const testRunner = async (

        request: TestRequest

    ): Promise<TestResult> => {

        calls.push(request);

        return result;
    };

    return { testRunner, calls };
}

function validate(

    patch: PatchResult,

    deps: ValidationDeps

): Promise<ValidationResult> {

    return validateRepair(

        workspace,

        context,

        patch,

        before,

        deps
    );
}

async function scratchDir(): Promise<string> {

    const dir = await mkdtemp(join(tmpdir(), "validation-engine-"));

    scratchDirs.push(dir);

    return dir;
}

describe("validateRepair negative cases", () => {

    it("accepts the correct repair and runs the tests once (control)", async () => {

        const patch = await patchWith(correctCalculator(original));

        const { testRunner, calls } = recordingRunner();

        const result = await validate(patch, { testRunner });

        assert.equal(result.status, "validated", result.error ?? "");

        assert.equal(calls.length, 1);

        assert.ok(result.checks.every(check => check.passed));
    });

    it("rejects an incorrect repair (a * b) without running tests", async () => {

        const patch = await patchWith(

            original.replace("return a - b;", "return a * b;")
        );

        const { testRunner, calls } = recordingRunner();

        const result = await validate(patch, { testRunner });

        assert.equal(result.status, "rejected");

        assert.match(result.error ?? "", /^manual_review_required: /);

        assert.equal(calls.length, 0);
    });

    it("rejects invalid syntax before the allowlist and the test runner", async () => {

        const patch = await patchWith(

            correctCalculator(original).replace(

                "return a + b;",

                "return a + ;"
            )
        );

        const { testRunner, calls } = recordingRunner();

        const result = await validate(patch, { testRunner });

        assert.equal(result.status, "rejected");

        assert.match(result.error ?? "", /^Syntax: src\/calculator\.js:/);

        assert.equal(calls.length, 0);
    });

    it("rejects a modified test file", async () => {

        const patch = await patchWith(correctCalculator(original));

        const testSource = await readFile(

            join(REPOSITORY_PATH, "tests/calculator.test.js"),

            "utf8"
        );

        await writeFile(

            join(workspace.workspacePath, "tests/calculator.test.js"),

            testSource + "\n// tampered\n",

            "utf8"
        );

        const { testRunner, calls } = recordingRunner();

        const result = await validate(patch, { testRunner });

        assert.equal(result.status, "rejected");

        assert.match(result.error ?? "", /^Test integrity: /);

        assert.equal(calls.length, 0);
    });

    it("rejects a stale source hash after the patch was applied", async () => {

        const patch = await patchWith(correctCalculator(original));

        await writeFile(

            join(workspace.workspacePath, "src/calculator.js"),

            "export const stale = true;\n",

            "utf8"
        );

        const { testRunner, calls } = recordingRunner();

        const result = await validate(patch, { testRunner });

        assert.equal(result.status, "rejected");

        assert.match(result.error ?? "", /^Source integrity: /);

        assert.equal(calls.length, 0);
    });

    it("rejects an unauthorized extra file", async () => {

        const patch = await patchWith(correctCalculator(original));

        await mkdir(join(workspace.workspacePath, "src"), { recursive: true });

        await writeFile(

            join(workspace.workspacePath, "src/extra.js"),

            "export const extra = 1;\n",

            "utf8"
        );

        const { testRunner, calls } = recordingRunner();

        const result = await validate(patch, { testRunner });

        assert.equal(result.status, "rejected");

        assert.match(result.error ?? "", /^Unauthorized files: .*src\/extra\.js/);

        assert.equal(calls.length, 0);
    });

    it("gives timeout status and a rejected validation when the run exceeds its limit", async () => {

        const patch = await patchWith(correctCalculator(original));

        // A real slow suite, run through runTests with a 300 ms limit.
        const slowDir = await scratchDir();

        await writeFile(

            join(slowDir, "slow.test.cjs"),

            `const { test } = require("node:test");
test("slow", () => new Promise(resolve => setTimeout(resolve, 10000)));
`,

            "utf8"
        );

        const result = await validate(patch, {

            testRunner: async () => runTests({

                repositoryPath: slowDir,

                timeoutMs: 300
            })
        });

        assert.equal(result.status, "rejected");

        assert.ok(result.after);

        assert.equal(result.after.status, "timeout");

        assert.match(result.error ?? "", /^Test execution: /);
    });

    it("rejects an empty suite (totalTests 0)", async () => {

        const patch = await patchWith(correctCalculator(original));

        const empty: TestResult = {

            ...passingRun(),

            success: false,

            status: "failed",

            totalTests: 0,

            passedTests: 0,

            failedTests: 0,

            skippedTests: 0
        };

        const { testRunner, calls } = recordingRunner(empty);

        const result = await validate(patch, { testRunner });

        assert.equal(result.status, "rejected");

        assert.equal(calls.length, 1);

        const emptyChecks = evaluateExecutionResult(before, empty);

        assert.equal(

            emptyChecks.find(check => check.name === "Non-empty suite")?.passed,

            false
        );
    });

    it("rejects a run with a skipped test", async () => {

        const patch = await patchWith(correctCalculator(original));

        const skipped: TestResult = {

            ...passingRun(),

            success: false,

            status: "failed",

            passedTests: 4,

            skippedTests: 1
        };

        const { testRunner, calls } = recordingRunner(skipped);

        const result = await validate(patch, { testRunner });

        assert.equal(result.status, "rejected");

        assert.equal(calls.length, 1);

        const skippedChecks = evaluateExecutionResult(before, skipped);

        assert.equal(

            skippedChecks.find(check => check.name === "Zero skipped tests")?.passed,

            false
        );
    });

    it("rejects a patch whose workspaceId does not match the workspace", async () => {

        const patch = {

            ...(await patchWith(correctCalculator(original))),

            workspaceId: randomUUID()
        };

        const { testRunner, calls } = recordingRunner();

        const result = await validate(patch, { testRunner });

        assert.equal(result.status, "rejected");

        assert.match(result.error ?? "", /^Workspace correlation: /);

        assert.equal(calls.length, 0);
    });
});
