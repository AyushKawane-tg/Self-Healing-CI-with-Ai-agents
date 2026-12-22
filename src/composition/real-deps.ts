import { tirionGenerator } from "../providers/tirion.provider.js";

import { diagnoseFailure } from "../services/diagnosis.service.js";

import { collectFailureContext } from "../services/failure-collector.service.js";

import { applyRepair } from "../services/patch-executor.service.js";

import { persistReport } from "../services/report.service.js";

import { generateRepair } from "../services/repair.service.js";

import { runTests } from "../services/test-runner.service.js";

import { validateRepair } from "../services/validation.service.js";

import {
    createWorkspace,
    destroyWorkspace
} from "../services/workspace.service.js";

import type {
    WorkflowDeps
} from "../workflows/repair.workflow.js";

// Wires the workflow to the real providers. Diagnosis uses Omega with Gemini,
// and repair generation uses Tirion. The rest is local.
export function createRealWorkflowDeps(): WorkflowDeps {

    return {

        runBaseline: () => runTests(),

        collectContext: (baseline) => collectFailureContext(baseline),

        diagnose: (context) => diagnoseFailure(context),

        generate: (context, diagnosis, feedback) =>
            generateRepair(context, diagnosis, tirionGenerator, feedback),

        createWorkspace: (context) => createWorkspace(context),

        applyRepair: (workspace, proposal, context) =>
            applyRepair(workspace, proposal, context),

        validate: (workspace, context, patch, baseline) =>
            validateRepair(workspace, context, patch, baseline),

        persistReport: (jobId, report, patchText) =>
            persistReport(jobId, report, patchText),

        destroyWorkspace: (workspace) => destroyWorkspace(workspace)
    };
}
