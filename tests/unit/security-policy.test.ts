import assert from "node:assert/strict";

import {
    existsSync
} from "node:fs";

import {
    link,
    mkdir,
    mkdtemp,
    readFile,
    rm,
    symlink,
    writeFile
} from "node:fs/promises";

import { tmpdir } from "node:os";

import {
    join,
    resolve
} from "node:path";

import { randomUUID } from "node:crypto";

import {
    after,
    before,
    describe,
    it
} from "node:test";

import {
    createWorkspace,
    destroyWorkspace,
    WORKSPACE_MARKER
} from "../../src/services/workspace.service.js";

import {
    resolveSafeFile,
    resolveSafePath
} from "../../src/utils/path.util.js";

import type {
    Workspace
} from "../../src/types/workspace.types.js";

import {
    createBaselineContext
} from "./support/fixture.js";

let root: string;

// Scratch directories outside the OS temp directory. Deletion must refuse them.
const foreignDirs: string[] = [];

before(async () => {

    root = await mkdtemp(join(tmpdir(), "security-policy-"));

    await mkdir(join(root, "real"), { recursive: true });

    await writeFile(join(root, "real", "a.txt"), "a\n");

    await writeFile(join(root, "plain.txt"), "plain\n");
});

after(async () => {

    await rm(root, { recursive: true, force: true });

    for (const dir of foreignDirs.splice(0)) {

        await rm(dir, { recursive: true, force: true });
    }
});

function fakeWorkspace(

    workspacePath: string,

    workspaceId: string

): Workspace {

    return {

        workspaceId,

        failureId: "failure-security",

        repositoryPath: resolve(process.cwd(), "demo-repository"),

        workspacePath,

        status: "created",

        createdAt: new Date().toISOString()
    };
}

describe("path traversal", () => {

    it("rejects parent-directory segments", () => {

        assert.throws(() => resolveSafePath(root, "../outside.txt"), /Unsafe path|Invalid/);

        assert.throws(() => resolveSafePath(root, "real/../../outside.txt"), /Unsafe path/);
    });

    it("rejects absolute paths and backslashes", () => {

        assert.throws(() => resolveSafePath(root, resolve("/", "etc", "passwd")), /Invalid relative path/);

        assert.throws(() => resolveSafePath(root, "real\\a.txt"), /Invalid relative path/);
    });

    it("rejects a traversal path in resolveSafeFile before reading", async () => {

        await assert.rejects(resolveSafeFile(root, "../outside.txt"), /Unsafe path|Invalid/);
    });
});

describe("symbolic links", () => {

    it("rejects a file reached through a directory link", async () => {

        const link_ = join(root, "dirlink");

        // A junction needs no privilege on Windows. A dir link is used elsewhere.
        await symlink(

            join(root, "real"),

            link_,

            process.platform === "win32" ? "junction" : "dir"
        );

        await assert.rejects(

            resolveSafeFile(root, "dirlink/a.txt"),

            /Symbolic link rejected/
        );
    });
});

describe("hard links", () => {

    it("rejects a file that has more than one name", async () => {

        await link(join(root, "plain.txt"), join(root, "plain-alias.txt"));

        await assert.rejects(

            resolveSafeFile(root, "plain.txt"),

            /Hard link rejected/
        );

        await assert.rejects(

            resolveSafeFile(root, "plain-alias.txt"),

            /Hard link rejected/
        );
    });
});

describe("workspace deletion", () => {

    it("deletes a workspace that createWorkspace created", async () => {

        const context = await createBaselineContext();

        const workspace = await createWorkspace(context);

        assert.ok(existsSync(join(workspace.workspacePath, WORKSPACE_MARKER)));

        await destroyWorkspace(workspace);

        assert.equal(workspace.status, "deleted");

        assert.equal(existsSync(workspace.workspacePath), false);
    });

    it("refuses a directory under the temp directory with no marker", async () => {

        const dir = await mkdtemp(join(tmpdir(), "security-foreign-"));

        foreignDirs.push(dir);

        await writeFile(join(dir, "keep.txt"), "keep\n");

        await assert.rejects(

            destroyWorkspace(fakeWorkspace(dir, randomUUID())),

            /ownership marker is missing/
        );

        assert.equal(await readFile(join(dir, "keep.txt"), "utf8"), "keep\n");
    });

    it("refuses a marker that holds a different workspace ID", async () => {

        const dir = await mkdtemp(join(tmpdir(), "security-mismatch-"));

        foreignDirs.push(dir);

        await writeFile(join(dir, WORKSPACE_MARKER), "other-workspace-id");

        await assert.rejects(

            destroyWorkspace(fakeWorkspace(dir, "expected-workspace-id")),

            /does not match the workspace ID/
        );

        assert.equal(existsSync(dir), true);
    });

    it("refuses a directory outside the temp directory even with a matching marker", async () => {

        const dir = resolve(process.cwd(), `.security-policy-foreign-${randomUUID()}`);

        await mkdir(dir);

        foreignDirs.push(dir);

        const workspaceId = randomUUID();

        await writeFile(join(dir, WORKSPACE_MARKER), workspaceId);

        await assert.rejects(

            destroyWorkspace(fakeWorkspace(dir, workspaceId)),

            /not under the OS temp directory/
        );

        assert.equal(existsSync(join(dir, WORKSPACE_MARKER)), true);
    });

    it("refuses a traversal path that resolves above the temp directory", async () => {

        const escaped = join(tmpdir(), "..");

        await assert.rejects(

            destroyWorkspace(fakeWorkspace(escaped, randomUUID())),

            /not under the OS temp directory/
        );

        assert.equal(existsSync(tmpdir()), true);
    });
});
