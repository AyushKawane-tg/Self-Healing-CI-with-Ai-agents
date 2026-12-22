import assert from "node:assert/strict";

import { randomUUID } from "node:crypto";

import { existsSync } from "node:fs";

import { rm } from "node:fs/promises";

import {
    describe,
    it
} from "node:test";

import {
    BasicTracerProvider,
    InMemorySpanExporter,
    SimpleSpanProcessor
} from "@opentelemetry/sdk-trace-base";

import { DEFAULT_RETRY_CONFIG } from "../../src/config/retry.config.js";

import { applyRepair } from "../../src/services/patch-executor.service.js";

import {
    createWorkspace,
    destroyWorkspace
} from "../../src/services/workspace.service.js";

import {
    runRepairWorkflow,
    type WorkflowDeps,
    type WorkflowInput,
    type WorkflowResult
} from "../../src/workflows/repair.workflow.js";

import type {
    Diagnosis,
    DiagnosisResult
} from "../../src/types/diagnosis.types.js";

import type {
    FailureCategory,
    FailureContext
} from "../../src/types/failure-context.types.js";

import type {
    RepairResult
} from "../../src/types/repair.types.js";

import type {
    TestResult
} from "../../src/types/test-result.types.js";

import type {
    ValidationCheck,
    ValidationResult
} from "../../src/types/validation.types.js";

import type {
    Workspace
} from "../../src/types/workspace.types.js";

import {
    correctCalculator,
    createBaselineContext,
    createBaselineDiagnosis,
    createBaselineResult,
    createValidation
} from "./support/fixture.js";

// Every test below uses mock providers. The workspace, patch, and report code are real,
// and each test checks that its temporary workspaces are gone afterwards.

interface Scenario {

    context: FailureContext;

    baseline: TestResult;
}

// test_failure is the category the collector assigns to the calculator failure.
async function scenario(

    category: FailureCategory = "test_failure"

): Promise<Scenario> {

    const base = await createBaselineContext();

    const context: FailureContext = {

        ...base,

        category
    };

    return {

        context,

        baseline: createBaselineResult(context)
    };
}

function input(): WorkflowInput {

    return {

        jobId: randomUUID(),

        repository: "calculator-demo",

        config: { ...DEFAULT_RETRY_CONFIG }
    };
}

function diagnosisFor(

    context: FailureContext,

    overrides: Partial<Diagnosis> = {}

): DiagnosisResult {

    return {

        success: true,

        diagnosis: {

            ...createBaselineDiagnosis(context),

            ...overrides
        },

        rawOutput: "",

        error: null,

        durationMs: 1,

        timestamp: new Date().toISOString()
    };
}

// A proposal that fixes add(). The suffix makes each attempt's content, and so its
// normalized hash, different.
function repairFor(

    context: FailureContext,

    suffix: string

): RepairResult {

    const source = context.sourceFiles[0]!;

    return {

        success: true,

        proposal: {

            repairId: randomUUID(),

            failureId: context.failureId,

            summary: "Use addition in add()",

            changes: [{

                path: "src/calculator.js",

                originalHash: source.hash,

                newContent: correctCalculator(source.content) + suffix,

                explanation: "add() must return a + b"
            }],

            requiresHumanApproval: true
        },

        rawOutput: "",

        error: null,

        errorKind: null,

        durationMs: 1,

        timestamp: new Date().toISOString()
    };
}

function failedGeneration(

    kind: "transient" | "invalid_repair" | "policy",

    message: string

): RepairResult {

    return {

        success: false,

        proposal: null,

        rawOutput: "",

        error: message,

        errorKind: kind,

        durationMs: 1,

        timestamp: new Date().toISOString()
    };
}

function syntaxRejection(

    context: FailureContext,

    workspace: Workspace,

    baseline: TestResult,

    repairId: string

): ValidationResult {

    const checks: ValidationCheck[] = [{

        name: "Syntax: src/calculator.js",

        passed: false,

        details: "Unexpected token"
    }];

    return createValidation(context, workspace, baseline, {

        passed: false,

        repairId,

        error: "Syntax: src/calculator.js: Unexpected token",

        checks
    });
}

function policyRejection(

    context: FailureContext,

    workspace: Workspace,

    baseline: TestResult,

    repairId: string

): ValidationResult {

    const checks: ValidationCheck[] = [{

        name: "Unauthorized files",

        passed: false,

        details: "Unexpected: [src/extra.js]"
    }];

    return createValidation(context, workspace, baseline, {

        passed: false,

        repairId,

        error: "Unauthorized files: Unexpected: [src/extra.js]",

        checks
    });
}

interface Overrides {

    baseline?: () => Promise<TestResult>;

    createWorkspace?: WorkflowDeps["createWorkspace"];

    collect?: () => Promise<FailureContext>;

    diagnose?: () => Promise<DiagnosisResult>;

    generate?: WorkflowDeps["generate"];

    applyRepair?: WorkflowDeps["applyRepair"];

    validate?: WorkflowDeps["validate"];

    persistReport?: WorkflowDeps["persistReport"];

    destroyWorkspace?: WorkflowDeps["destroyWorkspace"];

    tracer?: WorkflowDeps["tracer"];
}

// Builds deps where every step succeeds unless an override says otherwise.
// The real workspace and patch code run. Tirion and Gemini are mocks.
function depsFor(

    current: Scenario,

    overrides: Overrides = {}

): { deps: WorkflowDeps; generateFeedback: string[][] } {

    const generateFeedback: string[][] = [];

    let attempt = 0;

    const deps: WorkflowDeps = {

        runBaseline: overrides.baseline ?? (async () => current.baseline),

        collectContext: overrides.collect ?? (async () => current.context),

        diagnose: overrides.diagnose ?? (async () => diagnosisFor(current.context)),

        generate: overrides.generate ?? (async (context, _diagnosis, feedback) => {

            generateFeedback.push([...feedback]);

            attempt += 1;

            return repairFor(context, `\n// attempt ${attempt}\n`);
        }),

        createWorkspace: overrides.createWorkspace ?? createWorkspace,

        applyRepair: overrides.applyRepair ?? applyRepair,

        validate: overrides.validate ?? (async (workspace, context, patch, baseline) =>

            createValidation(context, workspace, baseline, {

                passed: true,

                repairId: patch.repairId
            })
        ),

        persistReport: overrides.persistReport ?? (async (jobId) => `reports/${jobId}`),

        destroyWorkspace: overrides.destroyWorkspace ?? destroyWorkspace,

        sleep: async () => undefined,

        random: () => 0,

        tracer: overrides.tracer
    };

    return { deps, generateFeedback };
}

function assertNoWorkspaceLeft(result: WorkflowResult): void {

    for (const path of result.workspacePaths) {

        assert.equal(existsSync(path), false, `workspace left behind: ${path}`);
    }
}

describe("runRepairWorkflow", () => {

    it("walks every state and ends awaiting human approval for a validated repair", async () => {

        const current = await scenario();

        const { deps } = depsFor(current);

        const job = input();

        const result = await runRepairWorkflow(job, deps);

        assert.equal(result.status, "awaiting_human_approval");

        assert.equal(result.reason, null);

        assert.deepEqual(result.states, [

            "baseline",
            "collect",
            "diagnose",
            "policy",
            "repair_loop",
            "report"
        ]);

        assert.equal(result.outcome?.status, "validated");

        assert.equal(result.outcome?.reportDir, `reports/${job.jobId}`);

        assert.equal(result.outcome?.attempts.length, 1);

        assert.equal(result.workspacePaths.length, 1);

        assertNoWorkspaceLeft(result);
    });

    it("emits one span for each pipeline stage on the happy path", async () => {

        const exporter = new InMemorySpanExporter();

        const provider = new BasicTracerProvider({

            spanProcessors: [new SimpleSpanProcessor(exporter)]
        });

        const current = await scenario();

        const { deps } = depsFor(current, {

            tracer: provider.getTracer("workflow-test")
        });

        await runRepairWorkflow(input(), deps);

        const names = exporter.getFinishedSpans().map(span => span.name);

        for (const stage of [

            "cicd.baseline",
            "cicd.collect",
            "cicd.diagnose",
            "cicd.generate",
            "cicd.patch",
            "cicd.validate",
            "cicd.report"
        ]) {

            assert.ok(names.includes(stage), `missing span ${stage}`);
        }
    });

    it("ends failed before any workspace when the baseline tests pass", async () => {

        const current = await scenario();

        const passing: TestResult = {

            ...current.baseline,

            success: true,

            status: "passed",

            failedTests: 0,

            passedTests: 5,

            exitCode: 0
        };

        const { deps } = depsFor(current, {

            baseline: async () => passing
        });

        const result = await runRepairWorkflow(input(), deps);

        assert.equal(result.status, "failed");

        assert.deepEqual(result.states, ["baseline"]);

        assert.equal(result.workspacePaths.length, 0);
    });

    it("ends failed with the reason when collection throws", async () => {

        const current = await scenario();

        const { deps } = depsFor(current, {

            collect: async () => {

                throw new Error("collector broke");
            }
        });

        const result = await runRepairWorkflow(input(), deps);

        assert.equal(result.status, "failed");

        assert.equal(result.reason, "collector broke");

        assert.deepEqual(result.states, ["baseline", "collect"]);
    });

    it("ends manual_review_required for a security diagnosis", async () => {

        const current = await scenario();

        const { deps } = depsFor(current, {

            diagnose: async () => diagnosisFor(current.context, {

                category: "security_vulnerability"
            })
        });

        const result = await runRepairWorkflow(input(), deps);

        assert.equal(result.status, "manual_review_required");

        assert.deepEqual(result.states, ["baseline", "collect", "diagnose", "policy"]);

        assert.equal(result.workspacePaths.length, 0);
    });

    it("ends escalated for a diagnosis category that maps to escalate", async () => {

        const current = await scenario();

        const { deps } = depsFor(current, {

            diagnose: async () => diagnosisFor(current.context, {

                category: "test_failure"
            })
        });

        const result = await runRepairWorkflow(input(), deps);

        assert.equal(result.status, "escalated");

        assert.deepEqual(result.states, ["baseline", "collect", "diagnose", "policy"]);
    });

    it("ends manual_review_required for a logical bug whose risk is above low", async () => {

        const current = await scenario();

        const { deps } = depsFor(current, {

            diagnose: async () => diagnosisFor(current.context, { riskLevel: "high" })
        });

        const result = await runRepairWorkflow(input(), deps);

        assert.equal(result.status, "manual_review_required");

        assert.equal(result.states.at(-1), "policy");

        assert.equal(result.workspacePaths.length, 0);
    });

    it("ends failed when diagnosis fails", async () => {

        const current = await scenario();

        const { deps } = depsFor(current, {

            diagnose: async () => ({

                success: false,

                diagnosis: null,

                rawOutput: "",

                error: "Gemini stream ended",

                durationMs: 1,

                timestamp: new Date().toISOString()
            })
        });

        const result = await runRepairWorkflow(input(), deps);

        assert.equal(result.status, "failed");

        assert.match(result.reason ?? "", /Gemini stream ended/);

        assert.equal(result.states.at(-1), "diagnose");
    });

    it("ends manual_review_required when the diagnosis is not repairable", async () => {

        const current = await scenario();

        const { deps } = depsFor(current, {

            diagnose: async () => diagnosisFor(current.context, { repairable: false })
        });

        const result = await runRepairWorkflow(input(), deps);

        assert.equal(result.status, "manual_review_required");

        assert.equal(result.states.at(-1), "policy");
    });

    it("escalates after the attempt budget when every generation is transient", async () => {

        const current = await scenario();

        let calls = 0;

        const { deps } = depsFor(current, {

            generate: async () => {

                calls += 1;

                return failedGeneration("transient", "Tirion timed out");
            }
        });

        const result = await runRepairWorkflow(input(), deps);

        assert.equal(result.status, "escalated");

        assert.equal(calls, DEFAULT_RETRY_CONFIG.maxAttempts);

        assert.equal(result.outcome?.attempts.length, DEFAULT_RETRY_CONFIG.maxAttempts);

        assert.equal(result.states.at(-1), "repair_loop");
    });

    it("removes the workspace and stops when applying the repair throws", async () => {

        const current = await scenario();

        const { deps } = depsFor(current, {

            applyRepair: async () => {

                throw new Error("disk write refused");
            }
        });

        const result = await runRepairWorkflow(input(), deps);

        assert.equal(result.status, "manual_review_required");

        assert.equal(result.workspacePaths.length, 1);

        assertNoWorkspaceLeft(result);
    });

    it("removes the workspace and stops when report persistence throws", async () => {

        const current = await scenario();

        const { deps } = depsFor(current, {

            persistReport: async () => {

                throw new Error("reports directory is read-only");
            }
        });

        const result = await runRepairWorkflow(input(), deps);

        assert.equal(result.status, "manual_review_required");

        assert.equal(result.outcome?.status, "stopped");

        assertNoWorkspaceLeft(result);
    });

    it("stops without retrying when validation reports a policy violation", async () => {

        const current = await scenario();

        let validations = 0;

        const { deps } = depsFor(current, {

            validate: async (workspace, context, _patch, baseline) => {

                validations += 1;

                return policyRejection(context, workspace, baseline, randomUUID());
            }
        });

        const result = await runRepairWorkflow(input(), deps);

        assert.equal(result.status, "manual_review_required");

        assert.equal(validations, 1);

        assert.equal(result.outcome?.attempts.length, 1);

        assertNoWorkspaceLeft(result);
    });

    it("retries a syntax rejection with feedback and then validates", async () => {

        const current = await scenario();

        let validations = 0;

        const { deps, generateFeedback } = depsFor(current, {

            validate: async (workspace, context, patch, baseline) => {

                validations += 1;

                if (validations === 1) {

                    return syntaxRejection(context, workspace, baseline, patch.repairId);
                }

                return createValidation(context, workspace, baseline, {

                    passed: true,

                    repairId: patch.repairId
                });
            }
        });

        const result = await runRepairWorkflow(input(), deps);

        assert.equal(result.status, "awaiting_human_approval");

        assert.equal(result.outcome?.attempts.length, 2);

        assert.equal(result.outcome?.attempts[0]?.status, "validation_rejected");

        assert.equal(result.outcome?.attempts[1]?.status, "validated");

        assert.deepEqual(generateFeedback[0], []);

        assert.equal(generateFeedback[1]?.length, 1);

        assert.match(generateFeedback[1]?.[0] ?? "", /Unexpected token/);

        assertNoWorkspaceLeft(result);
    });

    it("reports failed when a workspace cannot be destroyed", async () => {

        const current = await scenario();

        const { deps } = depsFor(current, {

            destroyWorkspace: async () => {

                throw new Error("workspace is locked");
            }
        });

        const result = await runRepairWorkflow(input(), deps);

        assert.equal(result.status, "failed");

        assert.match(result.reason ?? "", /Cleanup failed: workspace is locked/);

        // The destroy step failed, so the test removes the directory itself.
        for (const path of result.workspacePaths) {

            await rm(path, { recursive: true, force: true });
        }
    });
});
