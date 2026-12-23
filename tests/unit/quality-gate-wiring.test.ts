import assert from "node:assert/strict";

import { randomUUID } from "node:crypto";

import { readFile } from "node:fs/promises";

import { join } from "node:path";

import {
    afterEach,
    after,
    beforeEach,
    describe,
    it
} from "node:test";

import {
    loadQualityGateConfig,
    QUALITY_GATE_VALIDATOR_IDS
} from "../../src/config/quality-gate.config.js";

import {
    applyRepair
} from "../../src/services/patch-executor.service.js";

import {
    createDefaultQualityGate,
    createQualityGate
} from "../../src/services/quality-gate.service.js";

import {
    validateRepair
} from "../../src/services/validation.service.js";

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
    TestResult
} from "../../src/types/test-result.types.js";

import type {
    Workspace
} from "../../src/types/workspace.types.js";

import { dependencyScanValidator } from "../../src/validators/dependency-scan.validator.js";

import type {
    OutcomeStatus,
    ValidationPlugin
} from "../../src/validators/types.js";

import {
    REPOSITORY_PATH,
    correctCalculator,
    createBaselineContext,
    createBaselineResult
} from "./support/fixture.js";

import {
    buildValidatorContext,
    createTempProject,
    removeTempProject
} from "./support/validator-context.js";

function plugin(

    id: string,

    status: OutcomeStatus,

    required: boolean

): ValidationPlugin {

    return {

        id,

        stage: "post_execution",

        required,

        async run() {

            return { status, reason: `${id} reason` };
        }
    };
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

describe("validateRepair quality gate wiring", () => {

    let context: FailureContext;

    let workspace: Workspace;

    let before: TestResult;

    let patch: PatchResult;

    beforeEach(async () => {

        context = await createBaselineContext();

        workspace = await createWorkspace(context);

        before = createBaselineResult(context);

        const original = await readFile(

            join(REPOSITORY_PATH, "src/calculator.js"),

            "utf8"
        );

        patch = await applyRepair(workspace, {

            repairId: randomUUID(),

            failureId: context.failureId,

            summary: "Correct the add() operator",

            changes: [{

                path: "src/calculator.js",

                originalHash: context.sourceFiles[0].hash,

                newContent: correctCalculator(original),

                explanation: "Test fixture repair"
            }],

            requiresHumanApproval: true

        }, context);

        assert.equal(patch.success, true, patch.error ?? "patch failed");
    });

    afterEach(async () => {

        await destroyWorkspace(workspace);
    });

    function validate(gatePlugins: ValidationPlugin[]) {

        const qualityGate = createQualityGate();

        for (const item of gatePlugins) {

            qualityGate.registerValidator(item);
        }

        return validateRepair(workspace, context, patch, before, {

            testRunner: async () => passingRun(),

            qualityGate,

            env: {}
        });
    }

    it("rejects the repair when a required validator fails", async () => {

        const result = await validate([plugin("a", "failed", true)]);

        assert.equal(result.status, "rejected");

        assert.match(result.error ?? "", /Quality gate failed: a/);
    });

    it("rejects the repair when a required validator is blocked", async () => {

        const result = await validate([plugin("a", "blocked", true)]);

        assert.equal(result.status, "rejected");

        const check = result.checks.find(item => item.name === "Quality gate: a");

        assert.equal(check?.passed, false);

        assert.match(check?.details ?? "", /^blocked: a reason/);
    });

    it("records an optional blocked validator and still validates", async () => {

        const result = await validate([

            plugin("a", "passed", true),

            plugin("b", "blocked", false)
        ]);

        assert.equal(result.status, "validated", result.error ?? "");

        const check = result.checks.find(item => item.name === "Quality gate: b");

        assert.match(check?.details ?? "", /^blocked \(optional\): b reason/);
    });

    it("does not run the gate when an earlier check fails", async () => {

        let ran = false;

        const qualityGate = createQualityGate();

        qualityGate.registerValidator({

            ...plugin("a", "passed", true),

            async run() {

                ran = true;

                return { status: "passed", reason: "ran" };
            }
        });

        const result = await validateRepair(workspace, context, patch, before, {

            testRunner: async () => ({

                ...passingRun(),

                failedTests: 1,

                passedTests: 4,

                success: false,

                status: "failed",

                exitCode: 1
            }),

            qualityGate
        });

        assert.equal(result.status, "rejected");

        assert.equal(ran, false);
    });
});

describe("dependency-scan on a repository without a lockfile", () => {

    const roots: string[] = [];

    after(async () => {

        for (const root of roots) {

            await removeTempProject(root);
        }
    });

    it("is blocked with a reason and never passed", async () => {

        const root = await createTempProject({});

        roots.push(root);

        const outcome = await dependencyScanValidator.run(

            buildValidatorContext({ workspacePath: root, appliedPaths: [] })
        );

        assert.equal(outcome.status, "blocked", outcome.reason);

        assert.notEqual(outcome.reason, "");
    });
});

describe("quality gate config", () => {

    it("defaults dependency-scan and sonarqube to optional", () => {

        const config = loadQualityGateConfig({});

        assert.equal(config["dependency-scan"], false);

        assert.equal(config.sonarqube, false);

        assert.equal(config["regression-test"], true);
    });

    it("lets QUALITY_GATE_REQUIRED and QUALITY_GATE_OPTIONAL override defaults", () => {

        const config = loadQualityGateConfig({

            QUALITY_GATE_REQUIRED: "dependency-scan, sonarqube",

            QUALITY_GATE_OPTIONAL: "secret-scan"
        });

        assert.equal(config["dependency-scan"], true);

        assert.equal(config.sonarqube, true);

        assert.equal(config["secret-scan"], false);
    });

    it("rejects an unknown validator id", () => {

        assert.throws(

            () => loadQualityGateConfig({ QUALITY_GATE_REQUIRED: "nope" }),

            /unknown validator id: nope/
        );
    });

    it("rejects an id listed as required and optional", () => {

        assert.throws(

            () => loadQualityGateConfig({

                QUALITY_GATE_REQUIRED: "build",

                QUALITY_GATE_OPTIONAL: "build"
            }),

            /both required and optional: build/
        );
    });

    it("builds a default gate with one plugin per known id and applies the config", async () => {

        const config = loadQualityGateConfig({

            QUALITY_GATE_REQUIRED: "sonarqube"
        });

        const gate = createDefaultQualityGate(config);

        const ctx = buildValidatorContext({

            workspacePath: "not-read",

            appliedPaths: [],

            env: {}
        });

        // Only the sonarqube plugin is cheap and deterministic here.
        const sonar = (gate as unknown as { plugins: ValidationPlugin[] })

            .plugins.find(item => item.id === "sonarqube");

        assert.equal(sonar?.required, true);

        assert.equal((await sonar?.run(ctx))?.status, "blocked");

        const ids = (gate as unknown as { plugins: ValidationPlugin[] })

            .plugins.map(item => item.id).sort();

        assert.deepEqual(ids, [...QUALITY_GATE_VALIDATOR_IDS].sort());
    });
});
