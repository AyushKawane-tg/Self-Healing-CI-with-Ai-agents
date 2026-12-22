import assert from "node:assert/strict";

import { randomUUID } from "node:crypto";

import { existsSync } from "node:fs";

import { readFile } from "node:fs/promises";

import { join, resolve } from "node:path";

import {
    describe,
    it
} from "node:test";

import { createRealWorkflowDeps } from "../../src/composition/real-deps.js";

import { loadRetryConfig } from "../../src/config/retry.config.js";

import { hashFile } from "../../src/utils/hash.util.js";

import { runRepairWorkflow } from "../../src/workflows/repair.workflow.js";

// Uses real Gemini and Tirion calls, so it spends API quota. Run it once per change.
const REPOSITORY_ROOT = resolve(process.cwd(), "demo-repository");

const CALCULATOR = join(REPOSITORY_ROOT, "src", "calculator.js");

const REAL_PROVIDER_TIMEOUT_MS = 10 * 60 * 1000;

describe("end-to-end repair on demo-repository", () => {

    it("runs the real pipeline to awaiting_human_approval", { timeout: REAL_PROVIDER_TIMEOUT_MS }, async () => {

        const calculatorBefore = await hashFile(CALCULATOR);

        const jobId = randomUUID();

        const result = await runRepairWorkflow(

            {
                jobId,

                repository: "calculator-demo",

                config: loadRetryConfig()
            },

            createRealWorkflowDeps()
        );

        assert.equal(

            result.status,

            "awaiting_human_approval",

            `final status ${result.status}: ${result.reason ?? "no reason recorded"}`
        );

        const reportDir = result.outcome?.reportDir;

        assert.ok(reportDir, "the validated run did not return a report directory");

        for (const name of ["report.json", "report.md", "validated.patch"]) {

            assert.ok(

                existsSync(join(reportDir, name)),

                `missing ${name} in ${reportDir}`
            );
        }

        const report = JSON.parse(

            await readFile(join(reportDir, "report.json"), "utf8")
        ) as { finalStatus: string; requiresHumanApproval: boolean; jobId: string };

        assert.equal(report.jobId, jobId);

        assert.equal(report.finalStatus, "validated");

        assert.equal(report.requiresHumanApproval, true);

        for (const path of result.workspacePaths) {

            assert.equal(existsSync(path), false, `temporary workspace left behind: ${path}`);
        }

        assert.equal(

            await hashFile(CALCULATOR),

            calculatorBefore,

            "demo-repository/src/calculator.js changed during the run"
        );
    });
});
