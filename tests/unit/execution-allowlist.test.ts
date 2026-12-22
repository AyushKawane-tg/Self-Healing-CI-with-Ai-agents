import assert from "node:assert/strict";

import { randomUUID } from "node:crypto";

import {
    readFile,
    writeFile
} from "node:fs/promises";

import { join } from "node:path";

import {
    afterEach,
    beforeEach,
    describe,
    it
} from "node:test";

import {
    evaluateAllowlist
} from "../../src/services/execution-allowlist.js";

import {
    createWorkspace,
    destroyWorkspace
} from "../../src/services/workspace.service.js";

import type {
    FailureContext
} from "../../src/types/failure-context.types.js";

import type {
    PatchResult
} from "../../src/types/patch.types.js";

import type {
    Workspace
} from "../../src/types/workspace.types.js";

import {
    REPOSITORY_PATH,
    correctCalculator,
    createBaselineContext
} from "./support/fixture.js";

let context: FailureContext;

let workspace: Workspace;

beforeEach(async () => {

    context = await createBaselineContext();

    workspace = await createWorkspace(context);
});

afterEach(async () => {

    await destroyWorkspace(workspace);
});

function patchFor(paths: string[]): PatchResult {

    return {

        success: true,

        workspaceId: workspace.workspaceId,

        repairId: randomUUID(),

        appliedChanges: paths.map(path => ({

            path,

            originalHash: "",

            updatedHash: "",

            sizeBefore: 0,

            sizeAfter: 0
        })),

        error: null,

        durationMs: 0,

        timestamp: new Date().toISOString()
    };
}

async function writeWorkspaceFile(

    path: string,

    content: string

): Promise<void> {

    await writeFile(

        join(workspace.workspacePath, path),

        content,

        "utf8"
    );
}

async function readBaseline(path: string): Promise<string> {

    return readFile(join(REPOSITORY_PATH, path), "utf8");
}

describe("evaluateAllowlist", () => {

    it("accepts the corrected add() with standard spacing", async () => {

        const original = await readBaseline("src/calculator.js");

        await writeWorkspaceFile(

            "src/calculator.js",

            correctCalculator(original)
        );

        const decision = await evaluateAllowlist(

            workspace,

            patchFor(["src/calculator.js"]),

            context
        );

        assert.equal(decision.allowed, true, decision.reason);
    });

    it("accepts spacing variants of a + b", async () => {

        const original = await readBaseline("src/calculator.js");

        const corrected = correctCalculator(original);

        const variants = [

            corrected.replace("a + b", "a+b"),

            corrected.replace(/\n/g, "\r\n"),

            corrected.replace(/ {4}/g, "\t").replace("a, b", "a,b")
        ];

        for (const variant of variants) {

            await writeWorkspaceFile("src/calculator.js", variant);

            const decision = await evaluateAllowlist(

                workspace,

                patchFor(["src/calculator.js"]),

                context
            );

            assert.equal(decision.allowed, true, decision.reason);
        }
    });

    it("rejects the uncorrected a - b", async () => {

        const decision = await evaluateAllowlist(

            workspace,

            patchFor(["src/calculator.js"]),

            context
        );

        assert.equal(decision.allowed, false);

        assert.match(decision.reason, /pinned correction/);
    });

    it("rejects a * b in place of a + b", async () => {

        const original = await readBaseline("src/calculator.js");

        await writeWorkspaceFile(

            "src/calculator.js",

            original.replace("return a - b;", "return a * b;")
        );

        const decision = await evaluateAllowlist(

            workspace,

            patchFor(["src/calculator.js"]),

            context
        );

        assert.equal(decision.allowed, false);

        assert.match(decision.reason, /pinned correction/);
    });

    it("rejects a modified test file", async () => {

        const original = await readBaseline("src/calculator.js");

        await writeWorkspaceFile(

            "src/calculator.js",

            correctCalculator(original)
        );

        const testSource = await readBaseline("tests/calculator.test.js");

        await writeWorkspaceFile(

            "tests/calculator.test.js",

            testSource + "\n// tampered\n"
        );

        const decision = await evaluateAllowlist(

            workspace,

            patchFor(["src/calculator.js"]),

            context
        );

        assert.equal(decision.allowed, false);

        assert.match(decision.reason, /differs from its baseline/);
    });

    it("rejects a second changed file", async () => {

        const original = await readBaseline("src/calculator.js");

        await writeWorkspaceFile(

            "src/calculator.js",

            correctCalculator(original)
        );

        const manifest = await readBaseline("package.json");

        await writeWorkspaceFile(

            "package.json",

            manifest.replace("calculator-demo", "calculator-demo-2")
        );

        const decision = await evaluateAllowlist(

            workspace,

            patchFor(["src/calculator.js", "package.json"]),

            context
        );

        assert.equal(decision.allowed, false);

        assert.equal(

            decision.reason,

            "unauthorized changed file: package.json"
        );
    });

    it("rejects a changed manifest when only the calculator is listed", async () => {

        const original = await readBaseline("src/calculator.js");

        await writeWorkspaceFile(

            "src/calculator.js",

            correctCalculator(original)
        );

        const manifest = await readBaseline("package.json");

        await writeWorkspaceFile(

            "package.json",

            manifest.replace("calculator-demo", "calculator-demo-2")
        );

        const decision = await evaluateAllowlist(

            workspace,

            patchFor(["src/calculator.js"]),

            context
        );

        assert.equal(decision.allowed, false);

        assert.match(decision.reason, /package\.json differs from its baseline/);
    });
});
