import {
    mkdtemp,
    readFile,
    rm,
    writeFile
} from "node:fs/promises";

import { tmpdir } from "node:os";

import {
    dirname,
    isAbsolute,
    join,
    relative,
    resolve,
    sep
} from "node:path";

import { realpathSync } from "node:fs";

import {
    REPAIR_BRANCH_PREFIX
} from "../integrations/github/workflow-run-parser.js";

import {
    runBounded,
    type BoundedResult
} from "../utils/process.util.js";

// This module creates local clones and local commits only. It has no push
// function, and it never changes git config. Identity is passed per command with -c.

const GIT_TIMEOUT_MS = 60000;

const SHA_PATTERN = /^[0-9a-f]{40}$/;

const JOB_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

const PATCH_FILE_NAME = "repair.patch";

const CHECKOUT_DIR_NAME = "repo";

// Written in the temp root by prepareRepairCheckout. It holds the repair branch name.
// Commit and removal both require it, so a path that this module did not create is refused.
const CHECKOUT_MARKER = ".agentic-cicd-checkout";

export interface CommitIdentity {

    name: string;

    email: string;
}

// A bot identity. It is a label on the local commit, not a real account.
export const DEFAULT_COMMIT_IDENTITY: CommitIdentity = {

    name: "agentic-cicd[bot]",

    email: "agentic-cicd@users.noreply.github.com"
};

export interface CheckoutInput {

    // Absolute path to a local repository, or an https:// URL. It is cloned, never modified.
    sourcePath: string;

    // Extra environment for the clone only, for example http.extraheader auth.
    // Never put a token in sourcePath.
    cloneEnv?: NodeJS.ProcessEnv;

    headSha: string;

    jobId: string;
}

export interface CheckoutResult {

    success: boolean;

    error: string | null;

    // Path to the clone. Pass it to applyPatchAndCommit and disposeCheckout.
    checkoutPath: string | null;

    branch: string | null;

    durationMs: number;

    timestamp: string;
}

export interface CommitInput {

    checkoutPath: string;

    patchText: string;

    jobId: string;

    identity?: CommitIdentity;
}

export interface CommitResult {

    success: boolean;

    error: string | null;

    commitSha: string | null;

    durationMs: number;

    timestamp: string;
}

// Returns refs/heads/<prefix><jobId>. Throws on a job ID that could escape the name.
export function repairBranchName(jobId: string): string {

    if (!JOB_ID_PATTERN.test(jobId)) {

        throw new Error("jobId must be 1 to 128 letters, digits, '-' or '_'");
    }

    return `${REPAIR_BRANCH_PREFIX}${jobId}`;
}

function gitEnv(): NodeJS.ProcessEnv {

    return {

        ...process.env,

        GIT_TERMINAL_PROMPT: "0"
    };
}

function failureText(run: BoundedResult): string {

    if (run.error !== null) {

        return run.error;
    }

    if (run.timedOut) {

        return "git timed out";
    }

    return run.stderr.trim() || `git exited with ${run.exitCode}`;
}

function isUnderTemp(path: string): boolean {

    let target: string;

    try {

        target = realpathSync(path);

    } catch {

        return false;
    }

    const rel = relative(realpathSync(tmpdir()), target);

    return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

// True when the checkout sits in an OS temp directory with this module's marker file.
// When branch is given, the marker must also name that branch.
export async function isOwnedCheckout(

    checkoutPath: string,

    branch: string | null
): Promise<boolean> {

    if (!isUnderTemp(checkoutPath)) {

        return false;
    }

    try {

        const marker = (await readFile(join(dirname(checkoutPath), CHECKOUT_MARKER), "utf8")).trim();

        return branch === null || marker === branch;

    } catch {

        return false;
    }
}

async function git(

    args: readonly string[],

    cwd: string,

    extraEnv: NodeJS.ProcessEnv = {}
): Promise<BoundedResult> {

    return runBounded("git", args, {

        cwd,

        timeoutMs: GIT_TIMEOUT_MS,

        env: { ...gitEnv(), ...extraEnv }
    });
}

// Clones sourcePath into a new temp directory, detaches at headSha, and creates
// the repair branch. The branch is created from the failing commit.
export async function prepareRepairCheckout(

    input: CheckoutInput
): Promise<CheckoutResult> {

    const started = Date.now();

    const timestamp = new Date(started).toISOString();

    const fail = (error: string): CheckoutResult => ({

        success: false,

        error,

        checkoutPath: null,

        branch: null,

        durationMs: Date.now() - started,

        timestamp
    });

    if (!isAbsolute(input.sourcePath) && !/^https:\/\/[^@\s]+$/.test(input.sourcePath)) {

        return fail("sourcePath must be an absolute path or an https URL without credentials");
    }

    if (!SHA_PATTERN.test(input.headSha)) {

        return fail("headSha must be a full 40 character lowercase hex SHA");
    }

    let branch: string;

    try {

        branch = repairBranchName(input.jobId);

    } catch (error) {

        return fail(error instanceof Error ? error.message : String(error));
    }

    const root = await mkdtemp(join(tmpdir(), "cicd-checkout-"));

    const checkoutPath = join(root, CHECKOUT_DIR_NAME);

    try {

        await writeFile(join(root, CHECKOUT_MARKER), branch, "utf8");

        const clone = await git(

            ["clone", "--no-hardlinks", "--quiet", "--", input.sourcePath, checkoutPath],

            root,

            input.cloneEnv
        );

        if (clone.error !== null || clone.timedOut || clone.exitCode !== 0) {

            throw new Error(`clone failed: ${failureText(clone)}`);
        }

        const detach = await git(["checkout", "--detach", input.headSha], checkoutPath);

        if (detach.error !== null || detach.timedOut || detach.exitCode !== 0) {

            throw new Error(`checkout of ${input.headSha} failed: ${failureText(detach)}`);
        }

        const create = await git(["checkout", "-b", branch], checkoutPath);

        if (create.error !== null || create.timedOut || create.exitCode !== 0) {

            throw new Error(`branch creation failed: ${failureText(create)}`);
        }

        return {

            success: true,

            error: null,

            checkoutPath,

            branch,

            durationMs: Date.now() - started,

            timestamp
        };

    } catch (error) {

        // The clone may not exist yet, so remove the temp root this call created.
        await rm(root, { recursive: true, force: true });

        return fail(error instanceof Error ? error.message : String(error));
    }
}

// Checks the patch, applies it and stages the result, then commits it. A patch that
// does not apply leaves the checkout unchanged and creates no commit.
export async function applyPatchAndCommit(

    input: CommitInput
): Promise<CommitResult> {

    const started = Date.now();

    const timestamp = new Date(started).toISOString();

    const fail = (error: string): CommitResult => ({

        success: false,

        error,

        commitSha: null,

        durationMs: Date.now() - started,

        timestamp
    });

    if (input.patchText.trim() === "") {

        return fail("patchText is empty");
    }

    let branch: string;

    try {

        branch = repairBranchName(input.jobId);

    } catch (error) {

        return fail(error instanceof Error ? error.message : String(error));
    }

    if (!(await isOwnedCheckout(input.checkoutPath, branch))) {

        return fail("checkoutPath is not a checkout created by prepareRepairCheckout for this job");
    }

    // The message is built here from the validated job ID. It never contains model output.
    const message = `agentic-cicd: repair failing check on ${branch}`;

    // The patch file sits next to the clone, outside the repository tree.
    const patchPath = join(dirname(input.checkoutPath), PATCH_FILE_NAME);

    await writeFile(patchPath, input.patchText, "utf8");

    const identity = input.identity ?? DEFAULT_COMMIT_IDENTITY;

    const check = await git(["apply", "--check", patchPath], input.checkoutPath);

    if (check.error !== null || check.timedOut || check.exitCode !== 0) {

        return fail(`patch does not apply: ${failureText(check)}`);
    }

    const apply = await git(["apply", "--index", patchPath], input.checkoutPath);

    if (apply.error !== null || apply.timedOut || apply.exitCode !== 0) {

        return fail(`patch apply failed: ${failureText(apply)}`);
    }

    const commit = await git(

        [
            "-c",
            `user.name=${identity.name}`,

            "-c",
            `user.email=${identity.email}`,

            "commit",

            "--no-verify",

            "--quiet",

            "-m",

            message
        ],

        input.checkoutPath
    );

    if (commit.error !== null || commit.timedOut || commit.exitCode !== 0) {

        return fail(`commit failed: ${failureText(commit)}`);
    }

    const head = await git(["rev-parse", "HEAD"], input.checkoutPath);

    if (head.error !== null || head.exitCode !== 0) {

        return fail(`rev-parse failed: ${failureText(head)}`);
    }

    return {

        success: true,

        error: null,

        commitSha: head.stdout.trim(),

        durationMs: Date.now() - started,

        timestamp
    };
}

// Removes the temp directory that holds a checkout. Refuses any path outside the OS
// temp directory.
export async function disposeCheckout(checkoutPath: string): Promise<void> {

    const root = dirname(resolve(checkoutPath));

    if (!isUnderTemp(root) || !(await isOwnedCheckout(checkoutPath, null))) {

        throw new Error("Refusing to remove a path that prepareRepairCheckout did not create");
    }

    await rm(root, {

        recursive: true,

        force: true
    });
}
