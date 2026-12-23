import assert from "node:assert/strict";

import {
    after,
    describe,
    it
} from "node:test";

import {
    createIntegrationTestValidator
} from "../../src/validators/integration-test.validator.js";

import {
    createRegressionTestValidator,
    parsePassingTestNames,
    type TapRunner
} from "../../src/validators/regression-test.validator.js";

import {
    buildValidatorContext,
    createTempProject,
    removeTempProject
} from "./support/validator-context.js";

const roots: string[] = [];

after(async () => {

    for (const root of roots) {

        await removeTempProject(root);
    }
});

async function project(files: Record<string, string>): Promise<string> {

    const root = await createTempProject(files);

    roots.push(root);

    return root;
}

function manifest(scripts: Record<string, string>): string {

    return JSON.stringify({ name: "fixture", private: true, type: "module", scripts });
}

describe("integration-test validator", () => {

    it("is blocked when package.json has no test:integration script", async () => {

        const root = await project({});

        const outcome = await createIntegrationTestValidator(true).run(

            buildValidatorContext({ workspacePath: root, appliedPaths: [] })
        );

        assert.equal(outcome.status, "blocked");

        assert.match(outcome.reason, /test:integration/);
    });

    it("passes when the script exits 0", async () => {

        const root = await project({

            "package.json": manifest({ "test:integration": "node -e \"process.exit(0)\"" })
        });

        const outcome = await createIntegrationTestValidator(true).run(

            buildValidatorContext({ workspacePath: root, appliedPaths: [] })
        );

        assert.equal(outcome.status, "passed", outcome.reason);
    });

    it("fails when the script exits non-zero", async () => {

        const root = await project({

            "package.json": manifest({ "test:integration": "node -e \"process.exit(2)\"" })
        });

        const outcome = await createIntegrationTestValidator(true).run(

            buildValidatorContext({ workspacePath: root, appliedPaths: [] })
        );

        assert.equal(outcome.status, "failed");
    });
});

describe("regression-test validator", () => {

    const ctx = buildValidatorContext({

        workspacePath: "patched",

        repositoryPath: "baseline",

        appliedPaths: []
    });

    function runnerFor(outputs: Record<string, string>): TapRunner {

        return async root => ({ output: outputs[root] ?? "" });
    }

    it("parses only ok lines without skip or todo directives", () => {

        assert.deepEqual(

            parsePassingTestNames([

                "ok 1 - a",

                "not ok 2 - b",

                "ok 3 - c # SKIP later",

                "ok 4 - d # TODO soon",

                "    ok 5 - nested"

            ].join("\n")),

            ["a", "nested"]
        );
    });

    it("passes when every baseline passing test still passes", async () => {

        const outcome = await createRegressionTestValidator(true, runnerFor({

            baseline: "ok 1 - a\nnot ok 2 - b",

            patched: "ok 1 - a\nok 2 - b\nok 3 - new"

        })).run(ctx);

        assert.equal(outcome.status, "passed", outcome.reason);
    });

    it("fails when a baseline passing test regresses", async () => {

        const outcome = await createRegressionTestValidator(true, runnerFor({

            baseline: "ok 1 - a\nok 2 - b",

            patched: "ok 1 - a\nnot ok 2 - b"

        })).run(ctx);

        assert.equal(outcome.status, "failed");

        assert.match(outcome.reason, /b/);
    });

    it("is blocked when no baseline test passed", async () => {

        const outcome = await createRegressionTestValidator(true, runnerFor({

            baseline: "not ok 1 - a",

            patched: "ok 1 - a"

        })).run(ctx);

        assert.equal(outcome.status, "blocked");
    });

    it("is blocked when a run is unavailable", async () => {

        const outcome = await createRegressionTestValidator(true, async () => ({

            error: "test run timed out"

        })).run(ctx);

        assert.equal(outcome.status, "blocked");
    });
});
