import assert from "node:assert/strict";

import { createHash, randomUUID } from "node:crypto";

import { existsSync } from "node:fs";

import {
    mkdtemp,
    readFile,
    rm
} from "node:fs/promises";

import { tmpdir } from "node:os";

import { join } from "node:path";

import {
    after,
    before,
    describe,
    it
} from "node:test";

import {
    DEFAULT_RETRY_CONFIG
} from "../../src/config/retry.config.js";

import {
    applyRepair
} from "../../src/services/patch-executor.service.js";

import {
    persistReport
} from "../../src/services/report.service.js";

import {
    runRepairJob,
    type RepairJobDeps
} from "../../src/services/repair-orchestrator.service.js";

import {
    createWorkspace,
    destroyWorkspace
} from "../../src/services/workspace.service.js";

import type {
    FailureContext
} from "../../src/types/failure-context.types.js";

import type {
    RepairResult
} from "../../src/types/repair.types.js";

import type {
    RetryConfig
} from "../../src/types/retry.types.js";

import type {
    ValidationCheck
} from "../../src/types/validation.types.js";

import {
    createBaselineContext,
    createBaselineDiagnosis,
    createBaselineResult,
    createValidation,
    correctCalculator
} from "./support/fixture.js";

const REPOSITORY_FILES = [

    "package.json",

    "src/calculator.js",

    "tests/calculator.test.js"
];

const REPOSITORY_ROOT = join(process.cwd(), "demo-repository");

let scratchRoot = "";

let repositoryHashesBefore: string[] = [];

async function hashRepository(): Promise<string[]> {

    const hashes: string[] = [];

    for (const file of REPOSITORY_FILES) {

        const bytes = await readFile(join(REPOSITORY_ROOT, file));

        hashes.push(createHash("sha256").update(bytes).digest("hex"));
    }

    return hashes;
}

before(async () => {

    scratchRoot = await mkdtemp(join(tmpdir(), "orchestrator-test-"));

    repositoryHashesBefore = await hashRepository();
});

after(async () => {

    await rm(scratchRoot, { recursive: true, force: true });

    // The original repository must not change in any orchestrator run.
    assert.deepEqual(await hashRepository(), repositoryHashesBefore);
});

// A proposal whose content depends on the variant. The same variant gives the same hash.
function proposal(context: FailureContext, variant: string): RepairResult {

    const source = context.sourceFiles[0];

    return {

        success: true,

        proposal: {

            repairId: randomUUID(),

            failureId: context.failureId,

            summary: `Correct add() (${variant})`,

            changes: [{

                path: source.path,

                originalHash: source.hash,

                newContent: correctCalculator(source.content) + `\n// ${variant}\n`,

                explanation: "add() must return a + b"
            }],

            requiresHumanApproval: true
        },

        rawOutput: "",

        error: null,

        errorKind: null,

        durationMs: 0,

        timestamp: new Date().toISOString()
    };
}

function failed(

    errorKind: "transient" | "invalid_repair" | "policy",

    error: string

): RepairResult {

    return {

        success: false,

        proposal: null,

        rawOutput: "",

        error,

        errorKind,

        durationMs: 0,

        timestamp: new Date().toISOString()
    };
}

type ValidationStep =
    | { kind: "pass" }
    | { kind: "reject"; error?: string; checks?: ValidationCheck[] }
    | { kind: "throw"; message: string };

interface HarnessOptions {

    generations: RepairResult[];

    validations?: ValidationStep[];

    config?: Partial<RetryConfig>;

    clock?: () => number;

    sleep?: (ms: number) => Promise<void>;
}

function createHarness(

    context: FailureContext,

    options: HarnessOptions

) {

    const workspacePaths: string[] = [];

    const generateFeedback: string[][] = [];

    const sleeps: number[] = [];

    const persisted: string[] = [];

    const validateCalls = { count: 0 };

    const generations = [...options.generations];

    const validations = [...(options.validations ?? [])];

    const deps: RepairJobDeps = {

        job: {

            jobId: `job-${randomUUID()}`,

            repository: "demo-repository",

            diagnosisId: "diagnosis-test",

            diagnosis: createBaselineDiagnosis(context),

            context
        },

        config: { ...DEFAULT_RETRY_CONFIG, ...options.config },

        createWorkspace: async (ctx) => {

            const workspace = await createWorkspace(ctx);

            workspacePaths.push(workspace.workspacePath);

            return workspace;
        },

        destroyWorkspace,

        generate: async (feedback) => {

            generateFeedback.push([...feedback]);

            const next = generations.shift();

            if (!next) {

                throw new Error("Test generator has no more results");
            }

            return next;
        },

        applyRepair,

        validate: async (workspace, patch) => {

            validateCalls.count += 1;

            const step = validations.shift();

            if (!step) {

                throw new Error("Test validator has no more results");
            }

            if (step.kind === "throw") {

                throw new Error(step.message);
            }

            return createValidation(context, workspace, createBaselineResult(context), {

                passed: step.kind === "pass",

                repairId: patch.repairId,

                error: step.kind === "reject" ? step.error : undefined,

                checks: step.kind === "reject" ? step.checks : undefined
            });
        },

        persistReport: async (jobId, report, patchText) => {

            const directory = await persistReport(

                jobId,

                report,

                patchText,

                scratchRoot
            );

            persisted.push(directory);

            return directory;
        },

        clock: options.clock ?? (() => Date.now()),

        sleep: options.sleep ?? (async (ms) => {

            sleeps.push(ms);
        }),

        random: () => 0.5
    };

    return {

        deps,

        workspacePaths,

        generateFeedback,

        sleeps,

        persisted,

        validateCalls: () => validateCalls.count
    };
}

describe("runRepairJob", () => {

    it("escalates after three rejected attempts and removes every workspace", async () => {

        const context = await createBaselineContext();

        const harness = createHarness(context, {

            generations: [

                proposal(context, "v1"),

                proposal(context, "v2"),

                proposal(context, "v3")
            ],

            validations: [

                { kind: "reject" },

                { kind: "reject" },

                { kind: "reject" }
            ]
        });

        const outcome = await runRepairJob(harness.deps);

        assert.equal(outcome.status, "escalated");

        assert.equal(outcome.reason, "attempt budget exhausted");

        assert.equal(outcome.attempts.length, 3);

        assert.equal(harness.validateCalls(), 3);

        assert.equal(outcome.budgetUsed.attempts, 3);

        assert.equal(harness.workspacePaths.length, 3);

        for (const path of harness.workspacePaths) {

            assert.equal(existsSync(path), false, `workspace left behind: ${path}`);
        }

        assert.equal(harness.generateFeedback[0].length, 0);

        assert.equal(harness.generateFeedback[1].length, 1);

        assert.equal(harness.generateFeedback[2].length, 2);
    });

    it("succeeds on attempt 2 and passes the earlier failure as feedback", async () => {

        const context = await createBaselineContext();

        const harness = createHarness(context, {

            generations: [

                proposal(context, "v1"),

                proposal(context, "v2")
            ],

            validations: [

                { kind: "reject" },

                { kind: "pass" }
            ]
        });

        const outcome = await runRepairJob(harness.deps);

        assert.equal(outcome.status, "validated");

        assert.equal(outcome.attempts.length, 2);

        assert.equal(outcome.attempts[0].status, "validation_rejected");

        assert.equal(outcome.attempts[1].status, "validated");

        assert.ok(

            harness.generateFeedback[1][0].includes(

                "Attempt 1 was rejected: Syntax: src/calculator.js: Unexpected token"
            )
        );
    });

    it("persists report.json before cleanup and keeps it after the workspace is deleted", async () => {

        const context = await createBaselineContext();

        const harness = createHarness(context, {

            generations: [proposal(context, "v1")],

            validations: [{ kind: "pass" }]
        });

        const outcome = await runRepairJob(harness.deps);

        assert.equal(outcome.status, "validated");

        assert.ok(outcome.reportDir);

        assert.equal(outcome.reportDir, harness.persisted[0]);

        for (const path of harness.workspacePaths) {

            assert.equal(existsSync(path), false);
        }

        const reportPath = join(outcome.reportDir, "report.json");

        assert.equal(existsSync(reportPath), true);

        const report = JSON.parse(await readFile(reportPath, "utf8"));

        assert.equal(report.finalStatus, "validated");

        assert.equal(report.requiresHumanApproval, true);

        assert.equal(existsSync(join(outcome.reportDir, "validated.patch")), true);
    });

    it("waits with backoff after a transient failure and does not add feedback", async () => {

        const context = await createBaselineContext();

        const harness = createHarness(context, {

            generations: [

                failed("transient", "Tirion timed out"),

                proposal(context, "v1")
            ],

            validations: [{ kind: "pass" }]
        });

        const outcome = await runRepairJob(harness.deps);

        assert.equal(outcome.status, "validated");

        assert.deepEqual(harness.sleeps, [500]);

        assert.equal(outcome.attempts[0].status, "generation_failed");

        assert.equal(outcome.attempts[0].failureReason, "Tirion timed out");

        assert.deepEqual(harness.generateFeedback[1], []);
    });

    it("stops on a policy violation with zero retries", async () => {

        const context = await createBaselineContext();

        const harness = createHarness(context, {

            generations: [

                failed("policy", "Unauthorized file: tests/calculator.test.js")
            ]
        });

        const outcome = await runRepairJob(harness.deps);

        assert.equal(outcome.status, "stopped");

        assert.equal(outcome.attempts.length, 1);

        assert.equal(harness.generateFeedback.length, 1);

        assert.deepEqual(harness.sleeps, []);

        assert.equal(harness.validateCalls(), 0);
    });

    it("stops when the allowlist gate rejects the repair", async () => {

        const context = await createBaselineContext();

        const harness = createHarness(context, {

            generations: [

                proposal(context, "v1"),

                proposal(context, "v2")
            ],

            validations: [{

                kind: "reject",

                error: "manual_review_required: src/calculator.js is not the pinned correction",

                checks: [{

                    name: "Execution allowlist",

                    passed: false,

                    details: "src/calculator.js is not the pinned correction"
                }]
            }]
        });

        const outcome = await runRepairJob(harness.deps);

        assert.equal(outcome.status, "stopped");

        assert.equal(outcome.attempts.length, 1);

        assert.equal(harness.validateCalls(), 1);
    });

    it("does not execute a duplicate proposal", async () => {

        const context = await createBaselineContext();

        const harness = createHarness(context, {

            generations: [

                proposal(context, "same"),

                proposal(context, "same"),

                proposal(context, "same")
            ],

            validations: [{ kind: "reject" }]
        });

        const outcome = await runRepairJob(harness.deps);

        assert.equal(outcome.status, "escalated");

        assert.equal(harness.validateCalls(), 1);

        assert.equal(outcome.attempts[1].status, "duplicate");

        assert.equal(outcome.attempts[2].status, "duplicate");

        assert.equal(harness.workspacePaths.length, 1);
    });

    it("escalates without executing when the execution budget is spent", async () => {

        const context = await createBaselineContext();

        const harness = createHarness(context, {

            generations: [

                proposal(context, "v1"),

                proposal(context, "v2")
            ],

            validations: [{ kind: "reject" }],

            config: { maxExecutions: 1 }
        });

        const outcome = await runRepairJob(harness.deps);

        assert.equal(outcome.status, "escalated");

        assert.equal(outcome.reason, "execution budget exhausted");

        assert.equal(outcome.attempts[1].status, "not_executed");

        assert.equal(harness.validateCalls(), 1);

        assert.equal(outcome.budgetUsed.executions, 1);
    });

    it("stops when the job deadline would pass during a backoff", async () => {

        const context = await createBaselineContext();

        let now = 0;

        const sleeps: number[] = [];

        const harness = createHarness(context, {

            generations: [

                failed("transient", "Tirion timed out"),

                failed("transient", "Tirion timed out")
            ],

            config: { jobDeadlineMs: 1000 },

            clock: () => now,

            sleep: async (ms) => {

                sleeps.push(ms);

                now += ms;
            }
        });

        const outcome = await runRepairJob(harness.deps);

        // Attempt 1 waits 500 ms. Attempt 2 would wait up to 1000 ms, which
        // ends at 1500 ms, past the 1000 ms deadline, so the job escalates.
        assert.deepEqual(sleeps, [500]);

        assert.equal(outcome.status, "escalated");

        assert.equal(outcome.reason, "job deadline exceeded");

        assert.equal(outcome.attempts.length, 2);
    });

    it("removes the workspace and stops when validation throws", async () => {

        const context = await createBaselineContext();

        const harness = createHarness(context, {

            generations: [proposal(context, "v1")],

            validations: [{ kind: "throw", message: "boom" }]
        });

        const outcome = await runRepairJob(harness.deps);

        assert.equal(outcome.status, "stopped");

        assert.equal(outcome.reason, "Unexpected error: boom");

        assert.equal(harness.workspacePaths.length, 1);

        assert.equal(existsSync(harness.workspacePaths[0]), false);
    });
});
