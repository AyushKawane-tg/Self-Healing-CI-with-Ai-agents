import assert from "node:assert/strict";

import {
    after,
    describe,
    it
} from "node:test";

import {
    normalizedRepairHash
} from "../../src/services/retry.service.js";

import {
    parseTapTestNames,
    testIdentityValidator
} from "../../src/validators/test-identity.validator.js";

import {
    secretScanValidator
} from "../../src/validators/secret-scan.validator.js";

import {
    createDuplicateRepairValidator
} from "../../src/validators/duplicate-repair.validator.js";

import {
    buildValidatorContext,
    createTempProject,
    removeTempProject
} from "./support/validator-context.js";

const createdRoots: string[] = [];

async function project(files: Record<string, string>): Promise<string> {

    const root = await createTempProject(files);

    createdRoots.push(root);

    return root;
}

after(async () => {

    for (const root of createdRoots) {

        await removeTempProject(root);
    }
});

const PASSING_TESTS = [

    'import test from "node:test";',

    'import assert from "node:assert/strict";',

    'test("adds", () => assert.equal(1 + 1, 2));',

    'test("subtracts", () => assert.equal(3 - 1, 2));'

].join("\n") + "\n";

// Builds a fake credential at runtime, so the source tree never contains a
// key-shaped literal.
const FAKE_GEMINI_KEY = "AIza" + "FAKEFAKEFAKEFAKEFAKEFAKEFAKE0003";

describe("parseTapTestNames", () => {

    it("reads top-level and nested names and strips TAP directives", () => {

        const tap = [

            "TAP version 13",

            "# Subtest: adds",

            "ok 1 - adds",

            "not ok 2 - subtracts",

            "ok 3 - skipped one # SKIP reason",

            "# Subtest: suite",

            "    ok 4 - nested case",

            "1..4"

        ].join("\n");

        assert.deepEqual(

            parseTapTestNames(tap),

            ["adds", "subtracts", "skipped one", "nested case"]
        );
    });
});

describe("test-identity validator", () => {

    it("passes when every baseline test name still exists", async () => {

        const repository = await project({ "calc.test.js": PASSING_TESTS });

        const workspace = await project({ "calc.test.js": PASSING_TESTS });

        const ctx = buildValidatorContext({

            workspacePath: workspace,

            repositoryPath: repository,

            appliedPaths: []
        });

        const outcome = await testIdentityValidator.run(ctx);

        assert.equal(outcome.status, "passed", outcome.reason);
    });

    it("fails when a baseline test is renamed", async () => {

        const repository = await project({ "calc.test.js": PASSING_TESTS });

        const workspace = await project({

            "calc.test.js": PASSING_TESTS.replace("subtracts", "minus")
        });

        const ctx = buildValidatorContext({

            workspacePath: workspace,

            repositoryPath: repository,

            appliedPaths: []
        });

        const outcome = await testIdentityValidator.run(ctx);

        assert.equal(outcome.status, "failed");

        assert.match(outcome.reason, /subtracts/);
    });

    it("is blocked when the baseline has no test names", async () => {

        const repository = await project({});

        const workspace = await project({ "calc.test.js": PASSING_TESTS });

        const ctx = buildValidatorContext({

            workspacePath: workspace,

            repositoryPath: repository,

            appliedPaths: []
        });

        assert.equal((await testIdentityValidator.run(ctx)).status, "blocked");
    });
});

describe("secret-scan validator", () => {

    it("passes a patched file with no secret patterns", async () => {

        const root = await project({ "src/calc.js": "export const a = 1;\n" });

        const ctx = buildValidatorContext({

            workspacePath: root,

            appliedPaths: ["src/calc.js"]
        });

        assert.equal((await secretScanValidator.run(ctx)).status, "passed");
    });

    it("fails a patched file that contains a key-shaped value, without echoing it", async () => {

        const root = await project({

            "src/calc.js": `export const key = "${FAKE_GEMINI_KEY}";\n`
        });

        const ctx = buildValidatorContext({

            workspacePath: root,

            appliedPaths: ["src/calc.js"]
        });

        const outcome = await secretScanValidator.run(ctx);

        assert.equal(outcome.status, "failed");

        assert.match(outcome.reason, /src\/calc\.js/);

        assert.equal(outcome.reason.includes(FAKE_GEMINI_KEY), false);
    });

    it("fails a patched file that contains the value of a secret environment variable", async () => {

        const secretValue = "planted-env-secret-0002";

        const root = await project({

            "src/calc.js": `export const v = "${secretValue}";\n`
        });

        const ctx = buildValidatorContext({

            workspacePath: root,

            appliedPaths: ["src/calc.js"],

            env: { SERVICE_TOKEN: secretValue }
        });

        assert.equal((await secretScanValidator.run(ctx)).status, "failed");
    });
});

describe("duplicate-repair validator", () => {

    const content = "export const a = 1;\n";

    it("passes a repair whose hash is not in the store", async () => {

        const root = await project({ "src/calc.js": content });

        const ctx = buildValidatorContext({

            workspacePath: root,

            appliedPaths: ["src/calc.js"]
        });

        const validator = createDuplicateRepairValidator({

            has: () => false
        });

        assert.equal((await validator.run(ctx)).status, "passed");
    });

    it("fails a repair whose normalized hash is already in the store", async () => {

        const root = await project({ "src/calc.js": content });

        const ctx = buildValidatorContext({

            workspacePath: root,

            appliedPaths: ["src/calc.js"]
        });

        const seen = new Set([

            normalizedRepairHash([{ path: "src/calc.js", newContent: content }])
        ]);

        const validator = createDuplicateRepairValidator({

            has: hash => seen.has(hash)
        });

        const outcome = await validator.run(ctx);

        assert.equal(outcome.status, "failed");

        assert.match(outcome.reason, /duplicates an earlier repair/);
    });
});
