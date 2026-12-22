import assert from "node:assert/strict";

import {
    link,
    mkdir,
    mkdtemp,
    rm,
    symlink,
    writeFile
} from "node:fs/promises";

import { tmpdir } from "node:os";

import { join } from "node:path";

import {
    after,
    before,
    describe,
    it
} from "node:test";

import {
    ALLOWED_FILES,
    listWorkspaceFiles
} from "../../src/services/workspace.service.js";

import {
    resolveSafeFile,
    resolveSafePath
} from "../../src/utils/path.util.js";

let root = "";

let fileSymlinksSupported = true;

before(async () => {

    root = await mkdtemp(join(tmpdir(), "path-ws-test-"));

    await mkdir(join(root, "src"), { recursive: true });

    await mkdir(join(root, "tests"), { recursive: true });

    await mkdir(join(root, "real-dir"), { recursive: true });

    await writeFile(join(root, "src", "calculator.js"), "export {};\n");

    await writeFile(join(root, "tests", "calculator.test.js"), "// test\n");

    await writeFile(join(root, "package.json"), "{}\n");

    await writeFile(join(root, "real-dir", "inside.js"), "export {};\n");

    // Directory junctions need no elevation on Windows.
    await symlink(
        join(root, "real-dir"),
        join(root, "dir-link"),
        "junction"
    );

    try {

        await symlink(
            join(root, "src", "calculator.js"),
            join(root, "file-link.js"),
            "file"
        );

    } catch (error) {

        if ((error as NodeJS.ErrnoException).code !== "EPERM") {

            throw error;
        }

        fileSymlinksSupported = false;
    }

    await writeFile(join(root, "hard-target.js"), "export {};\n");

    await link(
        join(root, "hard-target.js"),
        join(root, "hard-link.js")
    );
});

after(async () => {

    await rm(root, {
        recursive: true,
        force: true
    });
});

describe("resolveSafePath", () => {

    it("rejects traversal, absolute, and malformed relative paths", () => {

        const unsafe = [
            "../escape.js",
            "src/../../escape.js",
            "src/./calculator.js",
            "/etc/passwd",
            "src\\calculator.js",
            "C:calculator.js",
            "src//calculator.js",
            ""
        ];

        for (const path of unsafe) {

            assert.throws(
                () => resolveSafePath(root, path),
                /Invalid relative path|Unsafe path/,
                `expected rejection for ${JSON.stringify(path)}`
            );
        }
    });

    it("accepts a plain nested relative path inside the root", () => {

        const resolved = resolveSafePath(root, "src/calculator.js");

        assert.equal(resolved, join(root, "src", "calculator.js"));
    });
});

describe("resolveSafeFile", () => {

    it("accepts a regular file", async () => {

        const resolved = await resolveSafeFile(root, "src/calculator.js");

        assert.ok(resolved.endsWith("calculator.js"));
    });

    it("rejects a path whose directory segment is a junction", async () => {

        await assert.rejects(
            () => resolveSafeFile(root, "dir-link/inside.js"),
            /Symbolic link rejected/
        );
    });

    it("rejects a file symlink", async (t) => {

        if (!fileSymlinksSupported) {

            t.skip("file symlinks need Windows Developer Mode or admin rights");

            return;
        }

        await assert.rejects(
            () => resolveSafeFile(root, "file-link.js"),
            /Symbolic link rejected/
        );
    });

    it("rejects a hard-linked file (nlink > 1)", async () => {

        await assert.rejects(
            () => resolveSafeFile(root, "hard-link.js"),
            /Hard link rejected/
        );

        await assert.rejects(
            () => resolveSafeFile(root, "hard-target.js"),
            /Hard link rejected/
        );
    });

    it("rejects a directory where a file is expected", async () => {

        await assert.rejects(
            () => resolveSafeFile(root, "real-dir"),
            /Not a regular file/
        );
    });
});

describe("listWorkspaceFiles", () => {

    it("returns regular files recursively, sorted, with no directories", async () => {

        const files = await listWorkspaceFiles(root);

        assert.ok(files.includes("src/calculator.js"));

        assert.ok(files.includes("tests/calculator.test.js"));

        assert.ok(files.includes("package.json"));

        assert.ok(files.includes("real-dir/inside.js"));

        assert.ok(!files.includes("real-dir"));

        assert.deepEqual(files, [...files].sort());
    });

    it("reports an unexpected extra file as outside ALLOWED_FILES", async () => {

        await mkdir(join(root, "tests", "nested"), { recursive: true });

        await writeFile(join(root, "src", "extra.js"), "export {};\n");

        await writeFile(join(root, "tests", "nested", "deep.txt"), "x\n");

        const unauthorized = (await listWorkspaceFiles(root))

            .filter(file => !ALLOWED_FILES.includes(file));

        assert.ok(unauthorized.includes("src/extra.js"));

        assert.ok(unauthorized.includes("tests/nested/deep.txt"));

        assert.ok(!unauthorized.includes("src/calculator.js"));

        assert.deepEqual(

            ALLOWED_FILES,

            ["package.json", "src/calculator.js", "tests/calculator.test.js"]
        );
    });
});
