import assert from "node:assert/strict";

import { join } from "node:path";

import {
    after,
    describe,
    it
} from "node:test";

import {
    coverageValidator,
    parseLineCoverage
} from "../../src/validators/coverage.validator.js";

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

// Two exported functions, so a test that calls only one leaves coverage below 100%.
const CALCULATOR = [

    "export function add(a, b) {",

    "    return a + b;",

    "}",

    "",

    "export function sub(a, b) {",

    "    return a - b;",

    "}",

    ""

].join("\n");

const TEST_BOTH = [

    'import test from "node:test";',

    'import assert from "node:assert/strict";',

    'import { add, sub } from "./src/calc.js";',

    'test("both", () => { assert.equal(add(1, 2), 3); assert.equal(sub(3, 1), 2); });',

    ""

].join("\n");

const TEST_ADD_ONLY = [

    'import test from "node:test";',

    'import assert from "node:assert/strict";',

    'import { add } from "./src/calc.js";',

    'test("add", () => { assert.equal(add(1, 2), 3); });',

    ""

].join("\n");

describe("parseLineCoverage", () => {

    it("reads the all-files line from the spec reporter table", () => {

        const output = [

            "ℹ start of coverage report",

            "ℹ file           | line % | branch % | funcs % | uncovered lines",

            "ℹ src            |        |          |         | ",

            "ℹ  calculator.js | 100.00 |   100.00 |  100.00 | ",

            "ℹ all files      | 100.00 |   100.00 |  100.00 | ",

            "ℹ end of coverage report"

        ].join("\n");

        assert.equal(parseLineCoverage(output), 100);
    });

    it("reads the all-files line from the TAP table", () => {

        assert.equal(

            parseLineCoverage("# all files | 83.33 | 50.00 | 75.00 |"),

            83.33
        );
    });

    it("returns null when the output has no all-files line", () => {

        assert.equal(parseLineCoverage("ℹ tests 1\nℹ pass 1"), null);
    });
});

describe("coverage validator", () => {

    it("passes when coverage stays the same", async () => {

        const repository = await project({

            "src/calc.js": CALCULATOR,

            "calc.test.js": TEST_BOTH
        });

        const workspace = await project({

            "src/calc.js": CALCULATOR,

            "calc.test.js": TEST_BOTH
        });

        const ctx = buildValidatorContext({

            workspacePath: workspace,

            repositoryPath: repository,

            appliedPaths: []
        });

        const outcome = await coverageValidator.run(ctx);

        assert.equal(outcome.status, "passed", outcome.reason);
    });

    it("fails when coverage after the patch is lower", async () => {

        const repository = await project({

            "src/calc.js": CALCULATOR,

            "calc.test.js": TEST_BOTH
        });

        const workspace = await project({

            "src/calc.js": CALCULATOR,

            "calc.test.js": TEST_ADD_ONLY
        });

        const ctx = buildValidatorContext({

            workspacePath: workspace,

            repositoryPath: repository,

            appliedPaths: []
        });

        const outcome = await coverageValidator.run(ctx);

        assert.equal(outcome.status, "failed", outcome.reason);

        assert.match(outcome.reason, /fell from 100% to/);
    });

    it("is blocked when the patched workspace cannot be run", async () => {

        const repository = await project({

            "src/calc.js": CALCULATOR,

            "calc.test.js": TEST_BOTH
        });

        // A missing directory makes the spawn fail. The validator must not
        // report a coverage value it could not measure.
        const ctx = buildValidatorContext({

            workspacePath: join(repository, "does-not-exist"),

            repositoryPath: repository,

            appliedPaths: []
        });

        const outcome = await coverageValidator.run(ctx);

        assert.equal(outcome.status, "blocked", outcome.reason);

        assert.match(outcome.reason, /Patched coverage unavailable/);
    });
});
