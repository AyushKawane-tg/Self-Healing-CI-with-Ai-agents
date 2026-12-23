import { readFileSync, unlinkSync, writeFileSync } from "node:fs";

export class RunLockError extends Error {}

export function defaultIsAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);

        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === "EPERM";
    }
}

interface LockBody {
    pid: number;
    acquiredAt: string;
}

function readLock(path: string): LockBody | null {
    try {
        const body = JSON.parse(readFileSync(path, "utf8")) as Partial<LockBody>;

        return typeof body.pid === "number" ? { pid: body.pid, acquiredAt: String(body.acquiredAt) } : null;
    } catch {
        return null;
    }
}

// Exclusive create, so two runners cannot both take the lock. A lock whose process is gone
// is stale and is replaced.
export function acquireRunLock(
    path: string,
    pid: number,
    now: () => string = () => new Date().toISOString(),
    isAlive: (pid: number) => boolean = defaultIsAlive
): void {
    const body: LockBody = { pid, acquiredAt: now() };

    try {
        writeFileSync(path, JSON.stringify(body), { flag: "wx" });

        return;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
            throw error;
        }
    }

    const holder = readLock(path);

    if (holder !== null && isAlive(holder.pid)) {

        throw new RunLockError(`Another autonomous run is active (pid ${holder.pid}).`);
    }

    unlinkSync(path);

    writeFileSync(path, JSON.stringify(body), { flag: "wx" });
}

export function releaseRunLock(path: string, pid: number): void {
    const holder = readLock(path);

    if (holder !== null && holder.pid === pid) {

        unlinkSync(path);
    }
}