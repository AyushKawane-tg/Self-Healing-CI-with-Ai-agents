// Limits how many repair jobs run at once per repository, and makes sure one branch
// has at most one workspace.
//
// This lock lives in this process's memory. Two worker processes do not share it,
// so a multi-process deployment needs a shared lock store (planned with the Redis
// adapter, BLOCKED). Until then, the limit holds only inside one process.

export type RepoAcquireResult =
    | { acquired: true; lease: RepoLease }
    | { acquired: false; reason: "repository_at_capacity" | "branch_locked" };

export interface RepoLease {

    readonly repository: string;

    readonly branch: string;

    // Safe to call more than once. Only the first call has an effect.
    release(): void;
}

export class RepoConcurrency {

    private readonly maxPerRepository: number;

    private readonly activePerRepository = new Map<string, number>();

    private readonly lockedBranches = new Set<string>();

    constructor(maxPerRepository: number) {

        if (!Number.isInteger(maxPerRepository) || maxPerRepository < 1) {

            throw new RangeError("maxPerRepository must be a positive integer");
        }

        this.maxPerRepository = maxPerRepository;
    }

    // Never waits. A caller that is refused should re-queue the job.
    tryAcquire(repository: string, branch: string): RepoAcquireResult {

        if (this.lockedBranches.has(branchKey(repository, branch))) {

            return { acquired: false, reason: "branch_locked" };
        }

        const active = this.activePerRepository.get(repository) ?? 0;

        if (active >= this.maxPerRepository) {

            return { acquired: false, reason: "repository_at_capacity" };
        }

        this.activePerRepository.set(repository, active + 1);

        this.lockedBranches.add(branchKey(repository, branch));

        let released = false;

        const lease: RepoLease = {

            repository,

            branch,

            release: () => {

                if (released) {

                    return;
                }

                released = true;

                this.lockedBranches.delete(branchKey(repository, branch));

                const current = this.activePerRepository.get(repository) ?? 0;

                if (current <= 1) {

                    this.activePerRepository.delete(repository);
                } else {

                    this.activePerRepository.set(repository, current - 1);
                }
            }
        };

        return { acquired: true, lease };
    }

    activeCount(repository: string): number {

        return this.activePerRepository.get(repository) ?? 0;
    }
}

function branchKey(repository: string, branch: string): string {

    return `${repository}\u0000${branch}`;
}
