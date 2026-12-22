import assert from "node:assert/strict";

import {
    mkdtemp,
    readFile,
    rm,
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
    DEFAULT_MAX_OUTPUT_BYTES,
    runBounded
} from "../../src/utils/process.util.js";

// Node needs roughly 75 to 150 ms to start on this host. The parent must
// start and spawn its grandchild before the timeout fires, so the timeout
// is longer than the 300 ms used for simple timeout checks.
const TREE_TIMEOUT_MS = 2000;

let dir = "";

// On Windows the grandchild is detached. A non-detached grandchild dies with
// its parent on the host used here, so a direct-child kill would also pass.
// A detached grandchild outlives a direct kill, so this case tests the tree kill.
// On POSIX the grandchild stays in the parent's process group, which the group kill covers.
const PARENT_SCRIPT = `
const { spawn } = require("node:child_process");
const { writeFileSync } = require("node:fs");

const grandchild = spawn(
    process.execPath,
    ["-e", "setInterval(() => {}, 1000)"],
    {
        stdio: "inherit",
        windowsHide: true,
        detached: process.platform === "win32"
    }
);

writeFileSync(process.argv[2], String(grandchild.pid));

setInterval(() => {}, 1000);
`;

function isAlive(pid: number): boolean {

    try {

        process.kill(pid, 0);

        return true;

    } catch (error) {

        return (error as NodeJS.ErrnoException).code === "EPERM";
    }
}

async function waitForExit(

    pid: number,

    timeoutMs: number

): Promise<boolean> {

    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {

        if (!isAlive(pid)) {

            return true;
        }

        await new Promise(resolve => setTimeout(resolve, 100));
    }

    return !isAlive(pid);
}

before(async () => {

    dir = await mkdtemp(join(tmpdir(), "process-control-test-"));
});

after(async () => {

    await rm(dir, {
        recursive: true,
        force: true
    });
});

describe("runBounded", () => {

    it("kills the timed-out process tree, including the grandchild", async () => {

        const parentPath = join(dir, "parent.cjs");

        const pidPath = join(dir, "grandchild.pid");

        await writeFile(parentPath, PARENT_SCRIPT, "utf8");

        const result = await runBounded(

            process.execPath,

            [parentPath, pidPath],

            {
                cwd: dir,

                timeoutMs: TREE_TIMEOUT_MS
            }
        );

        assert.equal(result.timedOut, true);

        const grandchildPid = Number(

            await readFile(pidPath, "utf8")
        );

        assert.ok(

            Number.isInteger(grandchildPid) && grandchildPid > 0,

            "grandchild pid was not recorded"
        );

        try {

            assert.equal(

                await waitForExit(grandchildPid, 5000),

                true,

                `grandchild ${grandchildPid} survived the tree kill`
            );

        } finally {

            if (isAlive(grandchildPid)) {

                process.kill(grandchildPid, "SIGKILL");
            }
        }
    });

    it("truncates a stream at the byte cap and reports it", async () => {

        const result = await runBounded(

            process.execPath,

            ["-e", "process.stdout.write('a'.repeat(3 * 1024 * 1024))"],

            {
                cwd: dir,

                timeoutMs: 30000
            }
        );

        assert.equal(result.timedOut, false);

        assert.equal(result.exitCode, 0);

        assert.equal(result.stdoutTruncated, true);

        assert.equal(

            Buffer.byteLength(result.stdout, "utf8"),

            DEFAULT_MAX_OUTPUT_BYTES
        );
    });

    it("does not mark small output as truncated", async () => {

        const result = await runBounded(

            process.execPath,

            ["-e", "process.stdout.write('ok')"],

            {
                cwd: dir,

                timeoutMs: 30000
            }
        );

        assert.equal(result.exitCode, 0);

        assert.equal(result.stdout, "ok");

        assert.equal(result.stdoutTruncated, false);
    });
});
