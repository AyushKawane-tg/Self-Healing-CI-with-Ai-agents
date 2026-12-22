import assert from "node:assert/strict";

import {
    mkdir,
    mkdtemp,
    rm,
    writeFile
} from "node:fs/promises";

import { tmpdir } from "node:os";

import {
    dirname,
    join,
    resolve
} from "node:path";

import { pathToFileURL } from "node:url";

import {
    describe,
    it
} from "node:test";

import {
    MAX_DISCOVERED_FILES,
    MAX_FILE_BYTES,
    discoverSourceFiles
} from "../../src/services/source-discovery.service.js";

import type {
    FailedTest
} from "../../src/types/failure-context.types.js";

const REPOSITORY_PATH = resolve(process.cwd(), "demo-repository");

async function createRepo(

    files: Record<string, string>

): Promise<string> {

    const root = await mkdtemp(join(tmpdir(), "agentic-cicd-discovery-"));

    for (const [relativePath, content] of Object.entries(files)) {

        const absolutePath = join(root, relativePath);

        await mkdir(dirname(absolutePath), { recursive: true });

        await writeFile(absolutePath, content);
    }

    return root;
}

function failedAt(file: string): FailedTest {

    return {

        name: "should work",

        file,

        line: 1,

        column: 1,

        errorCode: null,

        expected: null,

        actual: null
    };
}

// A stack frame line that points at an absolute path, as Node prints it.
function frameAt(absolutePath: string): string {

    return `    at check (${absolutePath}:3:5)`;
}

function pathsOf(files: readonly { path: string }[]): string[] {

    return files.map(file => file.path);
}

describe("discoverSourceFiles", () => {

    it("finds the failing test file and the source module it imports", async () => {

        const root = await createRepo({

            "src/calc.js": "export const value = 1;\n",

            "tests/calc.test.js": 'import { value } from "../src/calc.js";\n'
        });

        try {

            const files = await discoverSourceFiles(

                root,

                [failedAt("tests\\calc.test.js")],

                ""
            );

            assert.deepEqual(pathsOf(files), [

                "tests/calc.test.js",

                "src/calc.js"
            ]);

        } finally {

            await rm(root, { recursive: true, force: true });
        }
    });

    it("returns the calculator source and test for the demo failure", async () => {

        const files = await discoverSourceFiles(

            REPOSITORY_PATH,

            [failedAt("tests\\calculator.test.js")],

            ""
        );

        assert.deepEqual(
            pathsOf(files).sort(),
            ["src/calculator.js", "tests/calculator.test.js"]
        );
    });

    it("reads stack frames given as file URLs and as absolute paths", async () => {

        const root = await createRepo({

            "src/a.js": "export const a = 1;\n",

            "src/b.js": "export const b = 2;\n"
        });

        try {

            const logs = [

                `    at one (${pathToFileURL(join(root, "src/a.js")).href}:3:5)`,

                frameAt(join(root, "src/b.js"))

            ].join("\n");

            const files = await discoverSourceFiles(root, [], logs);

            assert.deepEqual(
                pathsOf(files).sort(),
                ["src/a.js", "src/b.js"]
            );

        } finally {

            await rm(root, { recursive: true, force: true });
        }
    });

    it("excludes node_modules, dotfiles, .env files, and lockfiles", async () => {

        const root = await createRepo({

            "node_modules/pkg/index.js": "module.exports = 1;\n",

            ".env": "SECRET=placeholder\n",

            "src/.hidden.js": "export const hidden = 1;\n",

            "package-lock.json": "{}\n",

            "src/ok.js": "export const ok = 1;\n"
        });

        try {

            const logs = [

                frameAt(join(root, "node_modules/pkg/index.js")),

                frameAt(join(root, ".env")),

                frameAt(join(root, "src/.hidden.js")),

                frameAt(join(root, "package-lock.json")),

                frameAt(join(root, "src/ok.js"))

            ].join("\n");

            const files = await discoverSourceFiles(root, [], logs);

            assert.deepEqual(pathsOf(files), ["src/ok.js"]);

        } finally {

            await rm(root, { recursive: true, force: true });
        }
    });

    it("rejects paths outside the repository", async () => {

        const root = await createRepo({

            "src/inside.js": "export const inside = 1;\n"
        });

        const outside = await createRepo({

            "outside.js": "export const outside = 1;\n"
        });

        try {

            const logs = frameAt(join(outside, "outside.js"));

            const files = await discoverSourceFiles(

                root,

                [failedAt("../outside.js")],

                logs
            );

            assert.deepEqual(files, []);

        } finally {

            await rm(root, { recursive: true, force: true });

            await rm(outside, { recursive: true, force: true });
        }
    });

    it("skips a file over 100 KB", async () => {

        const root = await createRepo({

            "src/big.js": "x".repeat(MAX_FILE_BYTES + 1),

            "src/small.js": "export const small = 1;\n"
        });

        try {

            const logs = [

                frameAt(join(root, "src/big.js")),

                frameAt(join(root, "src/small.js"))

            ].join("\n");

            const files = await discoverSourceFiles(root, [], logs);

            assert.deepEqual(pathsOf(files), ["src/small.js"]);

        } finally {

            await rm(root, { recursive: true, force: true });
        }
    });

    it("selects at most 5 files", async () => {

        const files: Record<string, string> = {};

        for (let index = 0; index < 7; index += 1) {

            files[`src/f${index}.js`] = `export const f${index} = ${index};\n`;
        }

        const root = await createRepo(files);

        try {

            const logs = Object.keys(files)

                .map(relativePath => frameAt(join(root, relativePath)))

                .join("\n");

            const selected = await discoverSourceFiles(root, [], logs);

            assert.equal(selected.length, MAX_DISCOVERED_FILES);

        } finally {

            await rm(root, { recursive: true, force: true });
        }
    });

    it("keeps the total under 150 KB", async () => {

        const chunk = "x".repeat(60 * 1024);

        const root = await createRepo({

            "src/f0.js": chunk,

            "src/f1.js": chunk,

            "src/f2.js": chunk
        });

        try {

            const logs = ["src/f0.js", "src/f1.js", "src/f2.js"]

                .map(relativePath => frameAt(join(root, relativePath)))

                .join("\n");

            const selected = await discoverSourceFiles(root, [], logs);

            assert.deepEqual(pathsOf(selected), ["src/f0.js", "src/f1.js"]);

            const total = selected.reduce(

                (sum, file) => sum + file.sizeBytes,

                0
            );

            assert.ok(total <= 150 * 1024);

        } finally {

            await rm(root, { recursive: true, force: true });
        }
    });
});
