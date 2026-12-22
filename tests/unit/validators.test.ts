import assert from "node:assert/strict";

import {
    after,
    describe,
    it
} from "node:test";

import { buildValidator } from "../../src/validators/build.validator.js";
import { createEslintValidator } from "../../src/validators/eslint.validator.js";
import { patchLimitsValidator } from "../../src/validators/patch-limits.validator.js";
import { protectedFilesValidator } from "../../src/validators/protected-files.validator.js";
import { syntaxValidator } from "../../src/validators/syntax.validator.js";
import { createTypeScriptValidator } from "../../src/validators/typescript.validator.js";
import { unitTestsValidator } from "../../src/validators/unit-tests.validator.js";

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

const TEN_LINES = Array.from(

    { length: 10 },

    (_, index) => `const line${index} = ${index};`
).join("\n") + "\n";

describe("syntax validator", () => {

    it("passes valid JavaScript", async () => {

        const root = await project({ "src/calc.js": "export const a = 1;\n" });

        const ctx = buildValidatorContext({ workspacePath: root, appliedPaths: ["src/calc.js"] });

        assert.equal((await syntaxValidator.run(ctx)).status, "passed");
    });

    it("fails invalid JavaScript", async () => {

        const root = await project({ "src/calc.js": "export const = ;\n" });

        const ctx = buildValidatorContext({ workspacePath: root, appliedPaths: ["src/calc.js"] });

        assert.equal((await syntaxValidator.run(ctx)).status, "failed");
    });
});

describe("unit-tests validator", () => {

    it("passes when the workspace tests pass", async () => {

        const root = await project({

            "calc.test.js": 'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("adds", () => assert.equal(1 + 1, 2));\n'
        });

        const ctx = buildValidatorContext({ workspacePath: root, appliedPaths: [] });

        const outcome = await unitTestsValidator.run(ctx);

        assert.equal(outcome.status, "passed", outcome.reason);
    });

    it("fails when a workspace test fails", async () => {

        const root = await project({

            "calc.test.js": 'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("adds", () => assert.equal(1 + 1, 3));\n'
        });

        const ctx = buildValidatorContext({ workspacePath: root, appliedPaths: [] });

        assert.equal((await unitTestsValidator.run(ctx)).status, "failed");
    });
});

describe("typescript validator", () => {

    // A stand-in compiler. It is run with node, so it only has to exit with
    // the right code and print what tsc would print.
    const fakeCompiler = (body: string) => ({

        "node_modules/typescript/bin/tsc": body
    });

    it("passes when the compiler exits 0", async () => {

        const root = await project({

            "tsconfig.json": "{}",

            ...fakeCompiler("process.exit(0);\n")
        });

        const ctx = buildValidatorContext({ workspacePath: root, appliedPaths: [] });

        assert.equal((await createTypeScriptValidator().run(ctx)).status, "passed");
    });

    it("fails when the compiler reports an error", async () => {

        const root = await project({

            "tsconfig.json": "{}",

            ...fakeCompiler('console.log("src/a.ts(1,1): error TS2322: bad");\nprocess.exit(2);\n')
        });

        const ctx = buildValidatorContext({ workspacePath: root, appliedPaths: [] });

        const outcome = await createTypeScriptValidator().run(ctx);

        assert.equal(outcome.status, "failed");

        assert.match(outcome.reason, /TS2322/);
    });

    it("is skipped when the workspace has no tsconfig.json", async () => {

        const root = await project({});

        const ctx = buildValidatorContext({ workspacePath: root, appliedPaths: [] });

        assert.equal((await createTypeScriptValidator().run(ctx)).status, "skipped");
    });
});

describe("build validator", () => {

    const manifest = (command: string) => JSON.stringify({

        name: "validator-fixture",

        private: true,

        type: "module",

        scripts: { build: command }
    });

    it("passes when the build script exits 0", async () => {

        const root = await project({

            "package.json": manifest('node -e "process.exit(0)"')
        });

        const ctx = buildValidatorContext({ workspacePath: root, appliedPaths: [] });

        const outcome = await buildValidator.run(ctx);

        assert.equal(outcome.status, "passed", outcome.reason);
    });

    it("fails when the build script exits non-zero", async () => {

        const root = await project({

            "package.json": manifest('node -e "process.exit(3)"')
        });

        const ctx = buildValidatorContext({ workspacePath: root, appliedPaths: [] });

        assert.equal((await buildValidator.run(ctx)).status, "failed");
    });

    it("is skipped when there is no build script", async () => {

        const root = await project({});

        const ctx = buildValidatorContext({ workspacePath: root, appliedPaths: [] });

        assert.equal((await buildValidator.run(ctx)).status, "skipped");
    });
});

describe("eslint validator", () => {

    it("passes when the linter exits 0", async () => {

        const root = await project({

            "eslint.config.js": "export default [];\n",

            "node_modules/eslint/bin/eslint.js": "process.exit(0);\n"
        });

        const ctx = buildValidatorContext({ workspacePath: root, appliedPaths: [] });

        assert.equal((await createEslintValidator().run(ctx)).status, "passed");
    });

    it("fails when the linter reports problems", async () => {

        const root = await project({

            "eslint.config.js": "export default [];\n",

            "node_modules/eslint/bin/eslint.js": 'console.log("1:1 error unused");\nprocess.exit(1);\n'
        });

        const ctx = buildValidatorContext({ workspacePath: root, appliedPaths: [] });

        assert.equal((await createEslintValidator().run(ctx)).status, "failed");
    });

    it("is skipped without an ESLint config", async () => {

        const root = await project({

            "node_modules/eslint/bin/eslint.js": "process.exit(0);\n"
        });

        const ctx = buildValidatorContext({ workspacePath: root, appliedPaths: [] });

        assert.equal((await createEslintValidator().run(ctx)).status, "skipped");
    });
});

describe("patch-limits validator", () => {

    it("passes a change to one line of ten", async () => {

        const patched = TEN_LINES.replace("const line0 = 0;", "const line0 = 99;");

        const root = await project({ "src/calc.js": patched });

        const ctx = buildValidatorContext({

            workspacePath: root,

            appliedPaths: ["src/calc.js"],

            originals: { "src/calc.js": TEN_LINES }
        });

        assert.equal((await patchLimitsValidator.run(ctx)).status, "passed");
    });

    it("fails a change to four lines of ten", async () => {

        const patched = TEN_LINES

            .replace("const line0 = 0;", "const line0 = 90;")

            .replace("const line1 = 1;", "const line1 = 91;")

            .replace("const line2 = 2;", "const line2 = 92;")

            .replace("const line3 = 3;", "const line3 = 93;");

        const root = await project({ "src/calc.js": patched });

        const ctx = buildValidatorContext({

            workspacePath: root,

            appliedPaths: ["src/calc.js"],

            originals: { "src/calc.js": TEN_LINES }
        });

        const outcome = await patchLimitsValidator.run(ctx);

        assert.equal(outcome.status, "failed");

        assert.match(outcome.reason, /4 of 10 lines changed/);
    });
});

describe("protected-files validator", () => {

    it("passes a source-only change", async () => {

        const ctx = buildValidatorContext({

            workspacePath: "not-read",

            appliedPaths: ["src/calc.js"]
        });

        assert.equal((await protectedFilesValidator.run(ctx)).status, "passed");
    });

    it("fails a change to package.json, a test file, or a .env file", async () => {

        for (const path of ["package.json", "tests/calc.test.js", ".env"]) {

            // This validator reads only the applied paths, not the workspace.
            const ctx = buildValidatorContext({

                workspacePath: "not-read",

                appliedPaths: [path]
            });

            const outcome = await protectedFilesValidator.run(ctx);

            assert.equal(outcome.status, "failed", path);

            assert.ok(outcome.reason.includes(path), outcome.reason);
        }
    });
});
