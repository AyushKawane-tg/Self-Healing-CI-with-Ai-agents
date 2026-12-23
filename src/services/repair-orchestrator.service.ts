import type {
    Diagnosis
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
    RepairReport,
    ReportModelUsage
} from "../types/report.types.js";

import type {
    AttemptRecord,
    AttemptStatus,
    RepairJobStatus,
    RetryConfig,
    RetryOutcome
} from "../types/retry.types.js";

import type {
    ValidationResult
} from "../types/validation.types.js";

import type {
    Workspace
} from "../types/workspace.types.js";

import {
    buildReport
} from "./report.service.js";

import {
    Budget,
    backoffDelayMs,
    classifyOutcome,
    normalizedRepairHash,
    type AttemptOutcome
} from "./retry.service.js";

export interface RepairJob {

    jobId: string;

    repository: string;

    diagnosisId: string;

    diagnosis: Diagnosis;

    context: FailureContext;

    

    modelUsage?: ReportModelUsage | null;
}

// Every side effect is injected, so tests control time, randomness, and the
// generator. Retry limits and policy live here, outside model control.
export interface RepairJobDeps {

    job: RepairJob;

    config: RetryConfig;

    createWorkspace: (context: FailureContext) => Promise<Workspace>;

    destroyWorkspace: (workspace: Workspace) => Promise<void>;

    generate: (feedback: readonly string[]) => Promise<RepairResult>;

    applyRepair: (

        workspace: Workspace,

        proposal: RepairProposal,

        context: FailureContext
    ) => Promise<PatchResult>;

    validate: (

        workspace: Workspace,

        patch: PatchResult
    ) => Promise<ValidationResult>;

    persistReport: (

        jobId: string,

        report: RepairReport,

        patchText: string
    ) => Promise<string>;

    clock: () => number;

    sleep: (ms: number) => Promise<void>;

    random: () => number;
}

type Decision =
    | AttemptOutcome
    | { kind: "escalate"; reason: string };

interface Step {

    status: AttemptStatus;

    decision: Decision;

    repairId: string | null;

    validation: ValidationResult | null;

    reportDir: string | null;
}

interface JobState {

    deps: RepairJobDeps;

    budget: Budget;

    startedAt: number;

    attempts: AttemptRecord[];

    feedback: string[];

    seenHashes: Set<string>;
}

function describeError(error: unknown): string {

    return error instanceof Error
        ? error.message
        : String(error);
}

function toRecord(

    attempt: number,

    diagnosisId: string,

    step: Step,

    durationMs: number

): AttemptRecord {

    return {

        attempt,

        diagnosisId,

        repairId: step.repairId,

        validationId: step.validation?.validationId ?? null,

        validationStatus: step.validation?.status ?? null,

        status: step.status,

        durationMs,

        failureReason: step.decision.kind === "validated"
            ? null
            : step.decision.reason
    };
}

// Creates a fresh workspace, applies and validates the repair, and persists
// the report while the workspace still exists. The workspace is always removed.
async function runInWorkspace(

    state: JobState,

    proposal: RepairProposal,

    attemptNumber: number,

    attemptStartedAt: number

): Promise<Step> {

    const { deps, budget } = state;

    const workspace = await deps.createWorkspace(deps.job.context);

    try {

        const patch = await deps.applyRepair(

            workspace,

            proposal,

            deps.job.context
        );

        if (!patch.success) {

            return {

                status: "patch_failed",

                decision: classifyOutcome({

                    errorKind: "invalid_repair",

                    reason: patch.error ?? "Patch failed",

                    validation: null
                }),

                repairId: proposal.repairId,

                validation: null,

                reportDir: null
            };
        }

        const blocked = budget.blockReason(

            "execution",

            deps.clock()
        );

        if (blocked !== null) {

            return {

                status: "not_executed",

                decision: { kind: "escalate", reason: blocked },

                repairId: proposal.repairId,

                validation: null,

                reportDir: null
            };
        }

        budget.spend("execution");

        const validation = await deps.validate(workspace, patch);

        const decision = classifyOutcome({

            errorKind: null,

            reason: "",

            validation
        });

        if (decision.kind !== "validated") {

            return {

                status: "validation_rejected",

                decision,

                repairId: proposal.repairId,

                validation,

                reportDir: null
            };
        }

        const report = await buildReport({

            jobId: deps.job.jobId,

            repository: deps.job.repository,

            context: deps.job.context,

            diagnosis: deps.job.diagnosis,

            attempts: [

                ...state.attempts,

                {
                    attempt: attemptNumber,

                    diagnosisId: deps.job.diagnosisId,

                    repairId: proposal.repairId,

                    validationId: validation.validationId,

                    validationStatus: validation.status,

                    status: "validated",

                    durationMs: deps.clock() - attemptStartedAt,

                    failureReason: null
                }
            ],

            proposal,

            patch,

            validation,

            workspace,

            durationMs: deps.clock() - state.startedAt,

            modelUsage: deps.job.modelUsage ?? null
        });

        const reportDir = await deps.persistReport(

            deps.job.jobId,

            report,

            report.diff.unified ?? ""
        );

        return {

            status: "validated",

            decision,

            repairId: proposal.repairId,

            validation,

            reportDir
        };

    } finally {

        await deps.destroyWorkspace(workspace);
    }
}

async function runAttempt(

    state: JobState,

    attemptNumber: number,

    attemptStartedAt: number

): Promise<Step> {

    try {

        const generation = await state.deps.generate(
            state.feedback
        );

        if (!generation.success || generation.proposal === null) {

            return {

                status: "generation_failed",

                decision: classifyOutcome({

                    // A failure without a kind is treated as policy, so it is not retried.
                    errorKind: generation.errorKind ?? "policy",

                    reason: generation.error ?? "Repair generation failed",

                    validation: null
                }),

                repairId: null,

                validation: null,

                reportDir: null
            };
        }

        const proposal = generation.proposal;

        // A repeated proposal is not executed. It counts as an invalid attempt.
        const hash = normalizedRepairHash(proposal.changes);

        if (state.seenHashes.has(hash)) {

            return {

                status: "duplicate",

                decision: classifyOutcome({

                    errorKind: "invalid_repair",

                    reason: "Proposal duplicates an earlier attempt and was not executed",

                    validation: null
                }),

                repairId: proposal.repairId,

                validation: null,

                reportDir: null
            };
        }

        state.seenHashes.add(hash);

        return await runInWorkspace(

            state,

            proposal,

            attemptNumber,

            attemptStartedAt
        );

    } catch (error) {

        return {

            status: "error",

            decision: {

                kind: "stop",

                reason: `Unexpected error: ${describeError(error)}`
            },

            repairId: null,

            validation: null,

            reportDir: null
        };
    }
}

export async function runRepairJob(

    deps: RepairJobDeps

): Promise<RetryOutcome> {

    const startedAt = deps.clock();

    const state: JobState = {

        deps,

        budget: new Budget(deps.config, startedAt),

        startedAt,

        attempts: [],

        feedback: [],

        seenHashes: new Set<string>()
    };

    let repairId: string | null = null;

    let validation: ValidationResult | null = null;

    const finish = (

        status: RepairJobStatus,

        reason: string | null,

        reportDir: string | null = null

    ): RetryOutcome => ({

        jobId: deps.job.jobId,

        status,

        reason,

        attempts: state.attempts,

        repairId,

        validation,

        reportDir,

        budgetUsed: state.budget.snapshot(),

        durationMs: deps.clock() - startedAt
    });

    for (;;) {

        const attemptNumber = state.attempts.length + 1;

        const attemptStartedAt = deps.clock();

        const blocked =

            state.budget.blockReason("attempt", attemptStartedAt) ??

            state.budget.blockReason("modelRequest", attemptStartedAt);

        if (blocked !== null) {

            return finish("escalated", blocked);
        }

        state.budget.spend("attempt");

        state.budget.spend("modelRequest");

        const step = await runAttempt(

            state,

            attemptNumber,

            attemptStartedAt
        );

        state.attempts.push(toRecord(

            attemptNumber,

            deps.job.diagnosisId,

            step,

            deps.clock() - attemptStartedAt
        ));

        repairId = step.repairId ?? repairId;

        validation = step.validation ?? validation;

        const decision = step.decision;

        if (decision.kind === "validated") {

            return finish("validated", null, step.reportDir);
        }

        if (decision.kind === "stop") {

            return finish("stopped", decision.reason);
        }

        if (decision.kind === "escalate") {

            return finish("escalated", decision.reason);
        }

        if (decision.cause === "invalid_repair") {

            // The reason is passed to the next generation as feedback.
            state.feedback.push(

                `Attempt ${attemptNumber} was rejected: ${decision.reason}`
            );

            continue;
        }

        // Transient failures wait before the next attempt. The wait is skipped
        // when it would run past the deadline or when no attempt is left.
        const delay = backoffDelayMs(

            attemptNumber,

            deps.random,

            deps.config
        );

        const retryBlocked = state.budget.blockReason(

            "attempt",

            deps.clock() + delay
        );

        if (retryBlocked !== null) {

            return finish("escalated", retryBlocked);
        }

        await deps.sleep(delay);
    }
}
