import assert from "node:assert/strict";

import {
    mkdtemp,
    readFile,
    rm,
    writeFile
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
    buildReport,
    persistReport,
    renderMarkdown,
    unifiedDiff
} from "../../src/services/report.service.js";

import {
    createWorkspace,
    destroyWorkspace
} from "../../src/services/workspace.service.js";

import {
    hashContent
} from "../../src/utils/hash.util.js";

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
    RepairReport
} from "../../src/types/report.types.js";

import type {
    Workspace
} from "../../src/types/workspace.types.js";

import {
    createBaselineContext,
    createBaselineDiagnosis,
    createBaselineResult,
    createValidation,
    correctCalculator
} from "./support/fixture.js";

// Fake values. The report and the patch must never contain them.
const PLANTED_KEY = "AIzaFAKEFAKEFAKEFAKEFAKEFAKE0001";

const PLANTED_BEARER = "FAKEreportBEARERvalue0001";

let scratchRoot = "";

before(async () => {

    scratchRoot = await mkdtemp(join(tmpdir(), "report-test-"));
});

after(async () => {

    await rm(scratchRoot, { recursive: true, force: true });
});

interface Scenario {

    context: FailureContext;

    workspace: Workspace;

    report: (gitCommand?: string) => Promise<RepairReport>;
}

// Builds a patched workspace whose calculator contains a planted key, so the
// test can check that redaction reaches the diff.
async function createScenario(): Promise<Scenario> {

    const context = await createBaselineContext();

    context.logs.stdout = `request failed Authorization: Bearer ${PLANTED_BEARER}`;

    const workspace = await createWorkspace(context);

    const original = context.sourceFiles[0];

    const patched = correctCalculator(original.content) +
        `\n// planted ${PLANTED_KEY}\n`;

    await writeFile(
        join(workspace.workspacePath, original.path),
        patched,
        "utf8"
    );

    const repairId = "11111111-2222-4333-8444-555555555555";

    const proposal: RepairProposal = {

        repairId,

        failureId: context.failureId,

        summary: "Correct the add operator",

        changes: [{

            path: original.path,

            originalHash: original.hash,

            newContent: patched,

            explanation: "add() must return a + b"
        }],

        requiresHumanApproval: true
    };

    const patch: PatchResult = {

        success: true,

        workspaceId: workspace.workspaceId,

        repairId,

        appliedChanges: [{

            path: original.path,

            originalHash: original.hash,

            updatedHash: hashContent(patched),

            sizeBefore: Buffer.byteLength(original.content, "utf8"),

            sizeAfter: Buffer.byteLength(patched, "utf8")
        }],

        error: null,

        durationMs: 0,

        timestamp: new Date().toISOString()
    };

    const validation = createValidation(context, workspace, createBaselineResult(context), {

        passed: true,

        repairId
    });

    return {

        context,

        workspace,

        report: (gitCommand?: string) => buildReport({

            jobId: "job-report-test",

            repository: "demo-repository",

            context,

            diagnosis: createBaselineDiagnosis(context),

            attempts: [{

                attempt: 1,

                diagnosisId: "diagnosis-test",

                repairId,

                validationId: validation.validationId,

                validationStatus: "validated",

                status: "validated",

                durationMs: 0,

                failureReason: null
            }],

            proposal,

            patch,

            validation,

            workspace,

            durationMs: 1,

            gitCommand
        })
    };
}

describe("unifiedDiff", () => {

    it("produces a git unified diff with repository paths in the headers", async () => {

        const context = await createBaselineContext();

        const original = context.sourceFiles[0].content;

        const result = await unifiedDiff(

            original,

            correctCalculator(original),

            "src/calculator.js"
        );

        assert.equal(result.error, null);

        assert.ok(result.diff);

        assert.match(result.diff, /^diff --git a\/src\/calculator\.js b\/src\/calculator\.js/m);

        assert.match(result.diff, /^--- a\/src\/calculator\.js$/m);

        assert.match(result.diff, /^\+\+\+ b\/src\/calculator\.js$/m);

        assert.match(result.diff, /^@@ /m);

        assert.match(result.diff, /^\+.*return a \+ b;/m);

        assert.equal(result.diff.includes("/a/a/"), false);
    });

    it("returns a null diff with the error recorded when git cannot run", async () => {

        const result = await unifiedDiff(

            "a\n",

            "b\n",

            "src/calculator.js",

            "agentic-cicd-missing-git-binary"
        );

        assert.equal(result.diff, null);

        assert.match(result.error ?? "", /git unavailable/);
    });

    it("rejects an unsafe path before running git", async () => {

        const result = await unifiedDiff("a\n", "b\n", "../escape.js");

        assert.equal(result.diff, null);

        assert.ok(result.error);
    });
});

describe("buildReport and rendering", () => {

    it("builds the report fields and marks it as requiring human approval", async () => {

        const scenario = await createScenario();

        try {

            const report = await scenario.report();

            assert.equal(report.schemaVersion, 1);

            assert.equal(report.jobId, "job-report-test");

            assert.equal(report.finalStatus, "validated");

            assert.equal(report.requiresHumanApproval, true);

            assert.equal(report.failure.category, "assertion_failure");

            assert.equal(report.proposal.changes[0].originalHash, scenario.context.sourceFiles[0].hash);

            assert.equal(report.testMetrics.before.totalTests, 5);

            assert.equal(report.testMetrics.after.passedTests, 5);

            assert.equal(report.testMetrics.comparison.improvementPercentagePoints, 20);

            assert.equal(report.modelUsage, null);

            assert.ok(report.modelUsageReason);

            assert.equal(report.qualityGates, null);

            assert.ok(report.diff.unified?.includes("+++ b/src/calculator.js"));

        } finally {

            await destroyWorkspace(scenario.workspace);
        }
    });

    it("renders the Markdown sections", async () => {

        const scenario = await createScenario();

        try {

            const markdown = renderMarkdown(await scenario.report());

            for (const heading of [

                "## Failure",

                "## Diagnosis",

                "## Affected files and functions",

                "## Proposed changes",

                "## Unified diff",

                "## Attempt history",

                "## Test metrics",

                "## Validation checks",

                "## Model usage",

                "## Quality gates",

                "## Logs"
            ]) {

                assert.ok(markdown.includes(heading), `missing ${heading}`);
            }

        } finally {

            await destroyWorkspace(scenario.workspace);
        }
    });

    it("reports validated_diff_unavailable when git cannot produce the diff", async () => {

        const scenario = await createScenario();

        try {

            const report = await scenario.report("agentic-cicd-missing-git-binary");

            assert.equal(report.finalStatus, "validated_diff_unavailable");

            assert.equal(report.diff.unified, null);

            assert.match(report.diff.error ?? "", /git unavailable/);

        } finally {

            await destroyWorkspace(scenario.workspace);
        }
    });

    it("never writes a planted key or bearer token to report.json, report.md, or the patch", async () => {

        const scenario = await createScenario();

        try {

            const report = await scenario.report();

            const directory = await persistReport(

                "job-report-test",

                report,

                report.diff.unified ?? "",

                scratchRoot
            );

            for (const file of ["report.json", "report.md", "validated.patch"]) {

                const text = await readFile(join(directory, file), "utf8");

                assert.equal(text.includes(PLANTED_KEY), false, `${file} leaked the key`);

                assert.equal(text.includes(PLANTED_BEARER), false, `${file} leaked the bearer token`);

                assert.ok(text.includes("[REDACTED"), `${file} shows no redaction marker`);
            }

        } finally {

            await destroyWorkspace(scenario.workspace);
        }
    });
});

describe("persistReport", () => {

    it("writes report.json, report.md, and validated.patch under reports/<jobId>", async () => {

        const scenario = await createScenario();

        try {

            const report = await scenario.report();

            const directory = await persistReport(

                "job-persist-check",

                report,

                report.diff.unified ?? "",

                scratchRoot
            );

            assert.equal(directory, join(scratchRoot, "job-persist-check"));

            const parsed = JSON.parse(

                await readFile(join(directory, "report.json"), "utf8")
            ) as RepairReport;

            assert.equal(parsed.jobId, "job-report-test");

            assert.equal(parsed.requiresHumanApproval, true);

            assert.ok((await readFile(join(directory, "report.md"), "utf8")).startsWith("# Repair report"));

            assert.ok((await readFile(join(directory, "validated.patch"), "utf8")).startsWith("diff --git"));

        } finally {

            await destroyWorkspace(scenario.workspace);
        }
    });

    it("rejects a job ID that could escape the reports directory", async () => {

        const scenario = await createScenario();

        try {

            const report = await scenario.report();

            await assert.rejects(

                persistReport("../escape", report, "", scratchRoot),

                /Invalid job ID/
            );

        } finally {

            await destroyWorkspace(scenario.workspace);
        }
    });
});
