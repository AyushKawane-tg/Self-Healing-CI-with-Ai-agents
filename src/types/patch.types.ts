export interface AppliedChange {

    path: string;

    originalHash: string;

    updatedHash: string;

    sizeBefore: number;

    sizeAfter: number;
}

export interface PatchResult {

    success: boolean;

    workspaceId: string;

    repairId: string;

    appliedChanges: AppliedChange[];

    error: string | null;

    durationMs: number;

    timestamp: string;
}