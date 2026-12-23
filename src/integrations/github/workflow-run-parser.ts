import { z } from "zod";

// Branch prefix for repair branches this system creates. Runs on these branches
// are ignored, so a repair cannot trigger another repair.
export const REPAIR_BRANCH_PREFIX = "agentic-cicd/repair/";

// The one check for repair branches. Loop prevention and the push guard both use it.
export function isRepairBranch(branch: string): boolean {

    return branch.startsWith(REPAIR_BRANCH_PREFIX);
}

const workflowRunSchema = z.object({

    action: z.string(),

    workflow_run: z.object({

        id: z.number().int().positive(),

        name: z.string().nullable(),

        head_sha: z.string().regex(/^[0-9a-f]{40}$/),

        head_branch: z.string().nullable(),

        conclusion: z.string().nullable(),

        updated_at: z.string(),

        actor: z.object({

            login: z.string().min(1)
        })
    }),

    repository: z.object({

        full_name: z.string().regex(/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/)
    })
});

export interface WorkflowRunFailure {

    repository: string;

    headSha: string;

    runId: number;

    headBranch: string;

    workflowName: string;

    actorLogin: string;

    updatedAt: string;
}

export type WorkflowRunParseResult =
    | { relevant: true; failure: WorkflowRunFailure }
    | { relevant: false; reason: string };

export interface WorkflowRunParseOptions {

    // Login of this app's bot, for example "agentic-cicd[bot]". Null disables the
    // actor check.
    appBotLogin: string | null;
}

// Returns a failure only for a completed run that failed on a branch this system
// does not own and was not started by the app's bot.
export function parseWorkflowRunEvent(

    payload: unknown,

    options: WorkflowRunParseOptions
): WorkflowRunParseResult {

    const parsed = workflowRunSchema.safeParse(payload);

    if (!parsed.success) {

        return { relevant: false, reason: "payload does not match the workflow_run shape" };
    }

    const { action, workflow_run: run, repository } = parsed.data;

    if (action !== "completed") {

        return { relevant: false, reason: `action is ${action}, not completed` };
    }

    if (run.conclusion !== "failure") {

        return { relevant: false, reason: `conclusion is ${run.conclusion ?? "null"}, not failure` };
    }

    if (run.head_branch === null) {

        return { relevant: false, reason: "run has no head branch" };
    }

    if (isRepairBranch(run.head_branch)) {

        return { relevant: false, reason: "run is on a repair branch" };
    }

    if (options.appBotLogin !== null && run.actor.login === options.appBotLogin) {

        return { relevant: false, reason: "run was started by the app bot" };
    }

    return {

        relevant: true,

        failure: {

            repository: repository.full_name,

            headSha: run.head_sha,

            runId: run.id,

            headBranch: run.head_branch,

            workflowName: run.name ?? "",

            actorLogin: run.actor.login,

            updatedAt: run.updated_at
        }
    };
}
