import {
    REPAIR_BRANCH_PREFIX,
    isRepairBranch
} from "../integrations/github/workflow-run-parser.js";

import {
    isOwnedCheckout,
    prepareRepairCheckout,
    type CheckoutResult
} from "./repository-checkout.service.js";

import { redact } from "../utils/redact.util.js";

import { runBounded } from "../utils/process.util.js";

// Clones over an authenticated https remote and pushes the repair branch, and nothing else.
//
// Rules:
// - git runs through runBounded with shell disabled and fixed argument arrays.
// - The token travels only in the environment as an http.extraheader config entry. It is
//   never in argv, the remote URL, or any message returned from here.
// - A push is refused unless the branch starts with the repair prefix and is not on the
//   protected list. The push never forces and never deletes.

const PUSH_TIMEOUT_MS = 60000;

const BRANCH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/;

// Branch names that are never pushed, even if a caller passes them. None can start with
// the repair prefix, so this list is a second guard, not the first.
export const PROTECTED_BRANCHES: readonly string[] = Object.freeze([

    "main",
    "master",
    "develop",
    "trunk",
    "production",
    "release"
]);

export interface RemoteAuth {

    // Installation token. Used only to build the environment.
    token: string;
}

export function buildGitAuthEnv(auth: RemoteAuth | null): NodeJS.ProcessEnv {

    if (auth === null) {

        return {};
    }

    const basic = Buffer.from(`x-access-token:${auth.token}`).toString("base64");

    return {

        GIT_CONFIG_COUNT: "1",

        GIT_CONFIG_KEY_0: "http.extraheader",

        GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`
    };
}

function scrub(text: string, auth: RemoteAuth | null): string {

    let result = text;

    if (auth !== null) {

        const basic = Buffer.from(`x-access-token:${auth.token}`).toString("base64");

        for (const secret of [auth.token, basic]) {

            if (secret !== "") {

                result = result.split(secret).join("[REDACTED]");
            }
        }
    }

    return redact(result).slice(0, 500);
}

// Returns null when the branch may be pushed, otherwise the reason it may not.
export function repairBranchRefusal(

    branch: string,

    protectedBranches: readonly string[] = PROTECTED_BRANCHES

): string | null {

    if (!BRANCH_PATTERN.test(branch) || branch.includes("..") || branch.endsWith("/") || branch.endsWith(".lock")) {

        return "branch name is not a valid repair branch name";
    }

    if (!isRepairBranch(branch) || branch === REPAIR_BRANCH_PREFIX) {

        return `only branches that start with ${REPAIR_BRANCH_PREFIX} may be pushed`;
    }

    if (protectedBranches.includes(branch)) {

        return "branch is protected";
    }

    return null;
}

function validRemote(remoteUrl: string): boolean {

    // Absolute local paths are allowed so tests can push to a local bare repository.
    return /^https:\/\/[^@\s]+$/.test(remoteUrl) || /^([A-Za-z]:[\\/]|\/)/.test(remoteUrl);
}

export interface CloneInput {

    remoteUrl: string;

    headSha: string;

    jobId: string;

    auth: RemoteAuth | null;
}

// Clones the remote, checks out the exact failing SHA, and creates the repair branch.
export async function cloneAtSha(input: CloneInput): Promise<CheckoutResult> {

    if (!validRemote(input.remoteUrl)) {

        return {

            success: false,

            error: "remoteUrl must be an https URL without credentials",

            checkoutPath: null,

            branch: null,

            durationMs: 0,

            timestamp: new Date().toISOString()
        };
    }

    const result = await prepareRepairCheckout({

        sourcePath: input.remoteUrl,

        headSha: input.headSha,

        jobId: input.jobId,

        cloneEnv: buildGitAuthEnv(input.auth)
    });

    return result.error === null

        ? result

        : { ...result, error: scrub(result.error, input.auth) };
}

export interface PushInput {

    checkoutPath: string;

    branch: string;

    remoteUrl: string;

    auth: RemoteAuth | null;

    protectedBranches?: readonly string[];
}

export interface PushResult {

    success: boolean;

    error: string | null;
}

// Pushes refs/heads/<branch> to the same ref on the remote, without force.
export async function pushRepairBranch(input: PushInput): Promise<PushResult> {

    const refusal = repairBranchRefusal(input.branch, input.protectedBranches);

    if (refusal !== null) {

        return { success: false, error: `push refused: ${refusal}` };
    }

    if (!validRemote(input.remoteUrl)) {

        return { success: false, error: "push refused: remoteUrl must be an https URL without credentials" };
    }

    if (!(await isOwnedCheckout(input.checkoutPath, input.branch))) {

        return { success: false, error: "push refused: checkout was not created for this branch" };
    }

    const refspec = `refs/heads/${input.branch}:refs/heads/${input.branch}`;

    const run = await runBounded(

        "git",

        ["push", "--no-verify", "--", input.remoteUrl, refspec],

        {
            cwd: input.checkoutPath,

            timeoutMs: PUSH_TIMEOUT_MS,

            env: {

                ...process.env,

                GIT_TERMINAL_PROMPT: "0",

                ...buildGitAuthEnv(input.auth)
            }
        }
    );

    if (run.error !== null || run.timedOut || run.exitCode !== 0) {

        const text = run.error ?? (run.timedOut ? "git push timed out" : run.stderr.trim() || `git exited with ${run.exitCode}`);

        return { success: false, error: `push failed: ${scrub(text, input.auth)}` };
    }

    return { success: true, error: null };
}
