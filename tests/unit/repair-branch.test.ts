import assert from "node:assert/strict";

import { execFile } from "node:child_process";

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";

import { tmpdir } from "node:os";

import { join } from "node:path";

import { promisify } from "node:util";

import { after, before, describe, it } from "node:test";

import {
    applyPatchAndCommit,
    disposeCheckout
} from "../../src/services/repository-checkout.service.js";

import {
    buildGitAuthEnv,
    cloneAtSha,
    pushRepairBranch,
    repairBranchRefusal
} from "../../src/services/repair-branch.service.js";

const run = promisify(execFile);

const IDENTITY = ["-c", "user.name=Synthetic Tester", "-c", "user.email=tester@example.invalid"];

const PATCH = [

    "--- a/src/calc.js",

    "+++ b/src/calc.js",

    "@@ -1,3 +1,3 @@",

    " export function add(a, b) {",

    "-  return a - b;",

    "+  return a + b;",

    " }",

    ""

].join("\n");

const TOKEN = "ghs_synthetictoken1234567890";

let root: string;

let bare: string;

let failingSha: string;

const checkouts: string[] = [];

async function git(cwd: string, ...args: string[]): Promise<string> {

    return (await run("git", [...IDENTITY, ...args], { cwd })).stdout.trim();
}

async function repairCheckout(jobId: string): Promise<{ path: string; branch: string }> {

    const result = await cloneAtSha({ remoteUrl: bare, headSha: failingSha, jobId, auth: { token: TOKEN } });

    assert.equal(result.success, true, result.error ?? "");

    assert.ok(result.checkoutPath && result.branch);

    checkouts.push(result.checkoutPath);

    return { path: result.checkoutPath, branch: result.branch };
}

before(async () => {

    root = await mkdtemp(join(tmpdir(), "cicd-repair-branch-test-"));

    const work = join(root, "work");

    bare = join(root, "remote.git");

    await mkdir(join(work, "src"), { recursive: true });

    await git(work, "init", "--quiet", "-b", "main");

    await writeFile(join(work, "src", "calc.js"), "export function add(a, b) {\n  return a - b;\n}\n");

    await git(work, "add", ".");

    await git(work, "commit", "--quiet", "-m", "buggy");

    failingSha = await git(work, "rev-parse", "HEAD");

    await writeFile(join(work, "README.md"), "later\n");

    await git(work, "add", ".");

    await git(work, "commit", "--quiet", "-m", "later commit");

    await git(root, "clone", "--bare", "--quiet", work, bare);
});

after(async () => {

    for (const path of checkouts) {

        await disposeCheckout(path).catch(() => undefined);
    }

    await rm(root, { recursive: true, force: true });
});

describe("repairBranchRefusal", () => {

    it("accepts only repair-prefixed, unprotected names", () => {

        assert.equal(repairBranchRefusal("agentic-cicd/repair/job-1"), null);

        for (const name of ["main", "master", "feature/x", "agentic-cicd/repair/", "agentic-cicd/repair/../main", "agentic-cicd/repair/a b", "agentic-cicd/repair/x.lock", ""]) {

            assert.notEqual(repairBranchRefusal(name), null, name);
        }

        assert.match(repairBranchRefusal("agentic-cicd/repair/keep", ["agentic-cicd/repair/keep"]) ?? "", /protected/);
    });
});

describe("buildGitAuthEnv", () => {

    it("puts the token in env config only, base64 encoded", () => {

        const env = buildGitAuthEnv({ token: TOKEN });

        assert.equal(env.GIT_CONFIG_KEY_0, "http.extraheader");

        assert.equal(env.GIT_CONFIG_VALUE_0?.includes(TOKEN), false);

        assert.ok(Buffer.from(env.GIT_CONFIG_VALUE_0?.split(" ")[2] ?? "", "base64").toString().endsWith(TOKEN));

        assert.deepEqual(buildGitAuthEnv(null), {});
    });
});

describe("repair branch clone, commit and push", () => {

    it("clones at the exact failing SHA and pushes only the repair branch", async () => {

        const { path, branch } = await repairCheckout("job-push");

        assert.equal(await git(path, "rev-parse", "HEAD"), failingSha);

        const commit = await applyPatchAndCommit({ checkoutPath: path, patchText: PATCH, jobId: "job-push" });

        assert.equal(commit.success, true, commit.error ?? "");

        const pushed = await pushRepairBranch({ checkoutPath: path, branch, remoteUrl: bare, auth: { token: TOKEN } });

        assert.deepEqual(pushed, { success: true, error: null });

        assert.equal(await git(bare, "rev-parse", `refs/heads/${branch}`), commit.commitSha);

        // main on the remote did not move.
        assert.notEqual(await git(bare, "rev-parse", "refs/heads/main"), commit.commitSha);

        assert.equal(await git(bare, "for-each-ref", "--format=%(refname)"), `refs/heads/${branch}\nrefs/heads/main`);
    });

    it("refuses a push to main, to a non repair name and to a protected repair name", async () => {

        const { path, branch } = await repairCheckout("job-refuse");

        const before = await git(bare, "rev-parse", "refs/heads/main");

        for (const refused of ["main", "feature/x", "agentic-cicd/repair/"]) {

            const result = await pushRepairBranch({ checkoutPath: path, branch: refused, remoteUrl: bare, auth: null });

            assert.equal(result.success, false);

            assert.match(result.error ?? "", /push refused/);
        }

        const protectedPush = await pushRepairBranch({

            checkoutPath: path,

            branch,

            remoteUrl: bare,

            auth: null,

            protectedBranches: [branch]
        });

        assert.match(protectedPush.error ?? "", /protected/);

        assert.equal(await git(bare, "rev-parse", "refs/heads/main"), before);
    });

    it("refuses a repair branch the checkout was not made for", async () => {

        const { path } = await repairCheckout("job-one");

        const result = await pushRepairBranch({

            checkoutPath: path,

            branch: "agentic-cicd/repair/job-two",

            remoteUrl: bare,

            auth: null
        });

        assert.match(result.error ?? "", /not created for this branch/);
    });

    it("refuses credentials in the remote URL and unknown SHAs", async () => {

        const withCreds = await cloneAtSha({ remoteUrl: `https://user:${TOKEN}@example.invalid/a/b.git`, headSha: failingSha, jobId: "j", auth: null });

        assert.equal(withCreds.success, false);

        assert.ok(!(withCreds.error ?? "").includes(TOKEN));

        const badSha = await cloneAtSha({ remoteUrl: bare, headSha: "0".repeat(40), jobId: "j", auth: null });

        assert.equal(badSha.success, false);
    });

    it("keeps the token out of error messages when the remote rejects the push", async () => {

        const hooks = join(bare, "hooks");

        await writeFile(join(hooks, "pre-receive"), `#!/bin/sh\necho "denied for ${TOKEN}" >&2\nexit 1\n`, { mode: 0o755 });

        try {

            const { path, branch } = await repairCheckout("job-hook");

            await applyPatchAndCommit({ checkoutPath: path, patchText: PATCH, jobId: "job-hook" });

            const result = await pushRepairBranch({ checkoutPath: path, branch, remoteUrl: bare, auth: { token: TOKEN } });

            assert.equal(result.success, false);

            assert.match(result.error ?? "", /push failed/);

            assert.ok(!(result.error ?? "").includes(TOKEN));

            assert.ok(!(result.error ?? "").includes(Buffer.from(`x-access-token:${TOKEN}`).toString("base64")));

        } finally {

            await rm(join(hooks, "pre-receive"), { force: true });
        }
    });
});
