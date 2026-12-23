import assert from "node:assert/strict";

import { execFile } from "node:child_process";

import { randomUUID } from "node:crypto";

import { existsSync } from "node:fs";

import {
    mkdir,
    mkdtemp,
    readFile,
    rm,
    writeFile
} from "node:fs/promises";

import { tmpdir } from "node:os";

import { join } from "node:path";

import { promisify } from "node:util";

import { after, before, describe, it } from "node:test";

import * as checkoutModule from "../../src/services/repository-checkout.service.js";

import {
    applyPatchAndCommit,
    disposeCheckout,
    prepareRepairCheckout
} from "../../src/services/repository-checkout.service.js";

const run = promisify(execFile);

const IDENTITY = {

    name: "Synthetic Tester",

    email: "tester@example.invalid"
};

// Both commits are synthetic. The first holds the buggy add(). The second adds a
// line after it, so HEAD differs from the failing commit.
const BUGGY_SOURCE = "export function add(a, b) {\n  return a - b;\n}\n";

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

let root: string;

let sourcePath: string;

let failingSha: string;

let headSha: string;

const checkouts: string[] = [];

async function git(args: string[], cwd: string): Promise<string> {

    const { stdout } = await run("git", args, { cwd });

    return stdout.trim();
}

before(async () => {

    root = await mkdtemp(join(tmpdir(), "cicd-checkout-test-"));

    sourcePath = join(root, "source");

    await mkdir(join(sourcePath, "src"), { recursive: true });

    await git(["init", "-q", "-b", "main", sourcePath], root);

    await writeFile(join(sourcePath, "src", "calc.js"), BUGGY_SOURCE, "utf8");

    await git(["add", "--", "src/calc.js"], sourcePath);

    await git(

        ["-c", "user.name=Synthetic Author", "-c", "user.email=author@example.invalid", "commit", "-q", "-m", "synthetic failing commit"],

        sourcePath
    );

    failingSha = await git(["rev-parse", "HEAD"], sourcePath);

    await writeFile(join(sourcePath, "src", "calc.js"), `${BUGGY_SOURCE}// later change\n`, "utf8");

    await git(["add", "--", "src/calc.js"], sourcePath);

    await git(

        ["-c", "user.name=Synthetic Author", "-c", "user.email=author@example.invalid", "commit", "-q", "-m", "synthetic later commit"],

        sourcePath
    );

    headSha = await git(["rev-parse", "HEAD"], sourcePath);
});

after(async () => {

    for (const checkout of checkouts) {

        if (existsSync(checkout)) {

            await disposeCheckout(checkout);
        }
    }

    await rm(root, { recursive: true, force: true });
});

describe("repository checkout", () => {

    it("exposes no push function", () => {

        const exported = Object.keys(checkoutModule);

        assert.equal(exported.some(name => /push/i.test(name)), false);
    });

    it("clones the repository and detaches at the exact failing SHA on a repair branch", async () => {

        const jobId = randomUUID();

        const result = await prepareRepairCheckout({

            sourcePath,

            headSha: failingSha,

            jobId
        });

        assert.equal(result.success, true, result.error ?? "");

        checkouts.push(result.checkoutPath!);

        assert.equal(result.branch, `agentic-cicd/repair/${jobId}`);

        assert.equal(await git(["rev-parse", "HEAD"], result.checkoutPath!), failingSha);

        assert.equal(await git(["symbolic-ref", "--short", "HEAD"], result.checkoutPath!), `agentic-cicd/repair/${jobId}`);

        const sourceHead = await git(["rev-parse", "HEAD"], sourcePath);

        assert.equal(sourceHead, headSha, "the source repository must not move");
    });

    it("applies the patch and commits it with the given identity on top of the failing SHA", async () => {

        const jobId = randomUUID();

        const prepared = await prepareRepairCheckout({

            sourcePath,

            headSha: failingSha,

            jobId
        });

        assert.equal(prepared.success, true, prepared.error ?? "");

        checkouts.push(prepared.checkoutPath!);

        const commit = await applyPatchAndCommit({

            checkoutPath: prepared.checkoutPath!,

            patchText: PATCH,

            jobId,

            identity: IDENTITY
        });

        assert.equal(commit.success, true, commit.error ?? "");

        assert.match(commit.commitSha ?? "", /^[0-9a-f]{40}$/);

        const parent = await git(["rev-parse", "HEAD^"], prepared.checkoutPath!);

        assert.equal(parent, failingSha, "the repair commit must sit on the failing SHA");

        const author = await git(["log", "-1", "--format=%an|%ae"], prepared.checkoutPath!);

        assert.equal(author, `${IDENTITY.name}|${IDENTITY.email}`);

        const content = await readFile(join(prepared.checkoutPath!, "src", "calc.js"), "utf8");

        assert.match(content, /return a \+ b;/);
    });

    it("rejects a patch that does not apply and creates no commit", async () => {

        const jobId = randomUUID();

        const prepared = await prepareRepairCheckout({

            sourcePath,

            headSha: failingSha,

            jobId
        });

        assert.equal(prepared.success, true, prepared.error ?? "");

        checkouts.push(prepared.checkoutPath!);

        const badPatch = PATCH.replace("return a - b;", "return a * b;");

        const commit = await applyPatchAndCommit({

            checkoutPath: prepared.checkoutPath!,

            patchText: badPatch,

            jobId,

            identity: IDENTITY
        });

        assert.equal(commit.success, false);

        assert.match(commit.error ?? "", /patch does not apply/);

        assert.equal(await git(["rev-parse", "HEAD"], prepared.checkoutPath!), failingSha);
    });

    it("refuses a job ID that could escape the branch name and a SHA that is not a full digest", async () => {

        const badJob = await prepareRepairCheckout({

            sourcePath,

            headSha: failingSha,

            jobId: "../escape"
        });

        assert.equal(badJob.success, false);

        const badSha = await prepareRepairCheckout({

            sourcePath,

            headSha: "main",

            jobId: randomUUID()
        });

        assert.equal(badSha.success, false);
    });

    it("refuses to commit in a directory that prepareRepairCheckout did not create", async () => {

        const commit = await applyPatchAndCommit({

            checkoutPath: sourcePath,

            patchText: PATCH,

            jobId: randomUUID(),

            identity: IDENTITY
        });

        assert.equal(commit.success, false);

        assert.equal(await git(["rev-parse", "HEAD"], sourcePath), headSha);
    });
});
