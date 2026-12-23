import { existsSync, readFileSync, renameSync, writeFileSync, openSync, fsyncSync, closeSync } from "node:fs";

// Everything a restarted run needs to continue without repeating completed work.
export interface Checkpoint {
    version: 1;
    runId: string;
    // Wall-clock start of the first segment. The run window is measured from here.
    originalStartMs: number;
    lastSeq: number;
    // Fingerprints of failures that reached a terminal decision. A repeat is never executed.
    completedFingerprints: string[];
    repairsStarted: number;
    cycles: number;
    activeMs: number;
    // Times of model requests in the last hour, for the rate budget.
    modelRequestTimesMs: number[];
    updatedAt: string;
}

export class CheckpointError extends Error {}

function isStringArray(value: unknown): value is string[] {

    return Array.isArray(value) && value.every(item => typeof item === "string");
}

function isNumberArray(value: unknown): value is number[] {

    return Array.isArray(value) && value.every(item => typeof item === "number" && Number.isFinite(item));
}

// Writes to a temporary file, flushes it, then renames over the old checkpoint. A crash
// leaves either the old checkpoint or the new one, never a partial file.
export function writeCheckpoint(path: string, checkpoint: Checkpoint): void {
    const tmp = `${path}.tmp`;
    const fd = openSync(tmp, "w");

    try {
        writeFileSync(fd, `${JSON.stringify(checkpoint, null, 2)}\n`);
        fsyncSync(fd);
    } finally {
        closeSync(fd);
    }

    renameSync(tmp, path);
}

export function readCheckpoint(path: string): Checkpoint | null {

    if (!existsSync(path)) {

        return null;
    }

    let parsed: unknown;

    try {
        parsed = JSON.parse(readFileSync(path, "utf8"));
    } catch {
        throw new CheckpointError(`Checkpoint is not valid JSON: ${path}`);
    }

    const c = parsed as Partial<Checkpoint>;

    if (
        c.version !== 1 ||
        typeof c.runId !== "string" ||
        typeof c.originalStartMs !== "number" ||
        typeof c.lastSeq !== "number" ||
        !isStringArray(c.completedFingerprints) ||
        typeof c.repairsStarted !== "number" ||
        typeof c.cycles !== "number" ||
        typeof c.activeMs !== "number" ||
        !isNumberArray(c.modelRequestTimesMs) ||
        typeof c.updatedAt !== "string"
    ) {
        throw new CheckpointError(`Checkpoint has an unexpected shape: ${path}`);
    }

    return c as Checkpoint;
}