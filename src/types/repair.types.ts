export interface FileChange {

    path: string;

    originalHash: string;

    newContent: string;

    explanation: string;
}

export interface RepairProposal {

    repairId: string;

    failureId: string;

    summary: string;

    changes: FileChange[];

    requiresHumanApproval: true;
}

// transient: provider timeout or rate limit, retry after a delay.
// invalid_repair: the model output is unusable, retry with feedback.
// policy: unauthorized or out-of-policy request, do not retry.
export type RepairErrorKind =
    | "transient"
    | "invalid_repair"
    | "policy";

export interface RepairResult {

    success: boolean;

    proposal: RepairProposal | null;

    rawOutput: string;

    error: string | null;

    errorKind: RepairErrorKind | null;

    durationMs: number;

    timestamp: string;
}