import type {
    Tracer
} from "@opentelemetry/api";

import type {
    FailureAction
} from "../config/failure-policy.config.js";

import {
    getPipelineTracer,
    withStageSpan
} from "../observability/tracing.js";

import type {
    Diagnosis,
    DiagnosisResult
} from "../types/diagnosis.types.js";

import type {
    FailureContext
} from "../types/failure-context.types.js";

import type {
    PatchResult
} from "../types/patch.types.js";

import type {
    RepairProposal,
    RepairResult
} from "../types/repair.types.js";

import type {
    RepairReport
} from "../types/report.types.js";

import type {
    RetryConfig,
    RetryOutcome
} from "../types/retry.types.js";

import type {
    TestResult
} from "../types/test-result.types.js";

import type {
    ValidationResult
} from "../types/validation.types.js";

import type {
    Workspace
} from "../types/workspace.types.js";

import {
    evaluateFailurePolicy
} from "../services/failure-policy.service.js";

import {
    runRepairJob
} from "../services/repair-orchestrator.service.js";

import {
    logger
} from "../utils/logger.js";

export type WorkflowState =
    | "baseline"
    | "collect"
    | "policy"
    | "diagnose"
    | "repair_loop"
    | "report";

export type WorkflowStatus =
    | "awaiting_human_approval"
    | "manual_review_required"
    | "escalated"
    | "failed";

export interface WorkflowInput {

    jobId: string;

    repository: string;

    config: RetryConfig;

    // Checked before each state. An aborted run stops with status failed.
    signal?: AbortSignal;
}

// Every external step is injected. The real wiring lives in composition/real-deps.ts.
export interface WorkflowDeps {

    runBaseline: () => Promise<TestResult>;

    collectContext: (baseline: TestResult) => Promise<FailureContext>;

    diagnose: (context: FailureContext) => Promise<DiagnosisResult>;

    generate: (

        context: FailureContext,

        diagnosis: Diagnosis,

        feedback: readonly string[]
    ) => Promise<RepairResult>;

    createWorkspace: (context: FailureContext) => Promise<Workspace>;

    applyRepair: (

        workspace: Workspace,

        proposal: RepairProposal,

        context: FailureContext
    ) => Promise<PatchResult>;

    validate: (

        workspace: Workspace,

        context: FailureContext,

        patch: PatchResult,

        baseline: TestResult
    ) => Promise<ValidationResult>;

    persistReport: (

        jobId: string,

        report: RepairReport,

        patchText: string
    ) => Promise<string>;

    destroyWorkspace: (workspace: Workspace) => Promise<void>;

    tracer?: Tracer;

    clock?: () => number;

    sleep?: (ms: number) => Promise<void>;

    random?: () => number;
}

export interface WorkflowResult {

    jobId: string;

    status: WorkflowStatus;

    reason: string | null;

    // States entered, in order.
    states: WorkflowState[];

    outcome: RetryOutcome | null;

    // Every temporary workspace the job created. Each one is removed before the result returns.
    workspacePaths: string[];

    durationMs: number;
}

interface Decision {

    status: WorkflowStatus;

    reason: string | null;

    outcome: RetryOutcome | null;
}

interface RunState {

    input: WorkflowInput;

    deps: WorkflowDeps;

    tracer: Tracer;

    states: WorkflowState[];

    created: Workspace[];

    destroyed: Set<string>;
}

function describeError(error: unknown): string {

    return error instanceof Error
        ? error.message
        : String(error);
}

// Maps a blocked repair to a final status. A repair blocked by policy (generate_repair
// at too high a risk, or stop_and_report) needs a human decision.
function statusForBlockedRepair(action: FailureAction): WorkflowStatus {

    switch (action) {

        case "escalate":
            return "escalated";

        case "retry_operation":
            return "failed";

        case "generate_repair":
        case "stop_and_report":
            return "manual_review_required";
    }
}

function enter(state: RunState, next: WorkflowState): void {

    if (state.input.signal?.aborted) {

        throw new Error("Workflow aborted before entering " + next);
    }

    state.states.push(next);

    logger.info("Workflow state entered", {

        jobId: state.input.jobId,

        state: next
    });
}

// Runs the repair loop with the injected steps. Each stage is a span.
async function execute(state: RunState): Promise<Decision> {

    const { input, deps, tracer } = state;

    const jobId = input.jobId;

    enter(state, "baseline");

    const baseline = await withStageSpan(

        tracer,

        "baseline",

        { jobId },

        () => deps.runBaseline()
    );

    if (baseline.success) {

        return {

            status: "failed",

            reason: "Baseline tests passed. There is no failure to repair.",

            outcome: null
        };
    }

    if (baseline.status !== "failed") {

        return {

            status: "failed",

            reason: `Baseline run ended with status ${baseline.status}`,

            outcome: null
        };
    }

    enter(state, "collect");

    const context = await withStageSpan(

        tracer,

        "collect",

        { jobId },

        () => deps.collectContext(baseline)
    );

    // The collector's category is coarse (a calculator failure is test_failure),
    // so the policy gate runs on Omega's diagnosis instead.
    enter(state, "diagnose");

    const diagnosisResult = await withStageSpan(

        tracer,

        "diagnose",

        { jobId, failureId: context.failureId },

        () => deps.diagnose(context)
    );

    if (!diagnosisResult.success || diagnosisResult.diagnosis === null) {

        return {

            status: "failed",

            reason: `Diagnosis failed: ${diagnosisResult.error ?? "unknown error"}`,

            outcome: null
        };
    }

    const diagnosis = diagnosisResult.diagnosis;

    enter(state, "policy");

    const policy = evaluateFailurePolicy(

        diagnosis.category,

        diagnosis.riskLevel
    );

    if (!policy.repairAllowed) {

        return {

            status: statusForBlockedRepair(policy.action),

            reason: policy.reason,

            outcome: null
        };
    }

    if (!diagnosis.repairable) {

        return {

            status: "manual_review_required",

            reason: "Diagnosis marks the failure as not repairable",

            outcome: null
        };
    }

    enter(state, "repair_loop");

    const outcome = await runRepairJob({

        job: {

            jobId,

            repository: input.repository,

            diagnosisId: `${jobId}-diagnosis`,

            diagnosis,

            context,

            modelUsage: diagnosisResult.usage ?? null
        },

        config: input.config,

        createWorkspace: async (ctx) => {

            const workspace = await deps.createWorkspace(ctx);

            state.created.push(workspace);

            return workspace;
        },

        destroyWorkspace: async (workspace) => {

            await deps.destroyWorkspace(workspace);

            state.destroyed.add(workspace.workspaceId);
        },

        generate: (feedback) => withStageSpan(

            tracer,

            "generate",

            { jobId, failureId: context.failureId },

            () => deps.generate(context, diagnosis, feedback)
        ),

        applyRepair: (workspace, proposal, ctx) => withStageSpan(

            tracer,

            "patch",

            { jobId, workspaceId: workspace.workspaceId, repairId: proposal.repairId },

            () => deps.applyRepair(workspace, proposal, ctx)
        ),

        validate: (workspace, patch) => withStageSpan(

            tracer,

            "validate",

            {
                jobId,

                failureId: context.failureId,

                workspaceId: workspace.workspaceId,

                repairId: patch.repairId
            },

            () => deps.validate(workspace, context, patch, baseline)
        ),

        persistReport: (id, report, patchText) => withStageSpan(

            tracer,

            "report",

            { jobId: id, failureId: context.failureId },

            () => deps.persistReport(id, report, patchText)
        ),

        clock: deps.clock ?? Date.now,

        sleep: deps.sleep ?? ((ms) => new Promise(resolve => setTimeout(resolve, ms))),

        random: deps.random ?? Math.random
    });

    if (outcome.status === "validated") {

        enter(state, "report");

        return {

            status: "awaiting_human_approval",

            reason: null,

            outcome
        };
    }

    if (outcome.status === "escalated") {

        return {

            status: "escalated",

            reason: outcome.reason,

            outcome
        };
    }

    return {

        status: "manual_review_required",

        reason: outcome.reason,

        outcome
    };
}

// Removes any workspace the job created and did not destroy. This runs on every path.
async function cleanup(state: RunState): Promise<void> {

    for (const workspace of state.created) {

        if (!state.destroyed.has(workspace.workspaceId)) {

            await state.deps.destroyWorkspace(workspace);

            state.destroyed.add(workspace.workspaceId);
        }
    }
}

export async function runRepairWorkflow(

    input: WorkflowInput,

    deps: WorkflowDeps

): Promise<WorkflowResult> {

    const clock = deps.clock ?? Date.now;

    const startedAt = clock();

    const state: RunState = {

        input,

        deps,

        tracer: deps.tracer ?? getPipelineTracer(),

        states: [],

        created: [],

        destroyed: new Set<string>()
    };

    let decision: Decision;

    try {

        decision = await execute(state);

    } catch (error) {

        decision = {

            status: "failed",

            reason: describeError(error),

            outcome: null
        };
    }

    try {

        await cleanup(state);

    } catch (error) {

        // A workspace that cannot be removed is a failure, even when the repair validated.
        decision = {

            status: "failed",

            reason: `Cleanup failed: ${describeError(error)}`,

            outcome: decision.outcome
        };
    }

    return {

        jobId: input.jobId,

        status: decision.status,

        reason: decision.reason,

        states: state.states,

        outcome: decision.outcome,

        workspacePaths: state.created.map(workspace => workspace.workspacePath),

        durationMs: clock() - startedAt
    };
}
