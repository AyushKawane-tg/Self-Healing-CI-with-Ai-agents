import type {
    FailureContext
} from "../types/failure-context.types.js";

import type {
    PatchResult
} from "../types/patch.types.js";

import type {
    TestResult
} from "../types/test-result.types.js";

import type {
    Workspace
} from "../types/workspace.types.js";

export type ValidationStage =
    | "pre_execution"
    | "execution"
    | "post_execution";

export type OutcomeStatus =
    | "passed"
    | "failed"
    | "skipped"
    | "blocked";

export interface ValidationOutcome {

    status: OutcomeStatus;

    reason: string;
}

export interface ValidatorContext {

    workspace: Workspace;

    failure: FailureContext;

    patch: PatchResult;

    // The run on the unpatched repository.
    baseline: TestResult;

    // Environment used for secret matching and SonarQube configuration.
    // Pass process.env in production, a fixed object in tests.
    env: NodeJS.ProcessEnv;
}

// Validators that execute workspace code (unit-tests, build, coverage, and
// similar) must run only after the execution allowlist gate (plan D1) passes.
export interface ValidationPlugin {

    id: string;

    stage: ValidationStage;

    // A required plugin that fails or is blocked fails the whole gate.
    required: boolean;

    run(ctx: ValidatorContext): Promise<ValidationOutcome>;
}
