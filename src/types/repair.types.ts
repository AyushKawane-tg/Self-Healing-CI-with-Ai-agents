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

export interface RepairResult {

    success: boolean;

    proposal: RepairProposal | null;

    rawOutput: string;

    error: string | null;

    durationMs: number;

    timestamp: string;
}