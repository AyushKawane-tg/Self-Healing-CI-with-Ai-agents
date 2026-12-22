import assert from "node:assert/strict";

import {
    describe,
    it
} from "node:test";

import {
    createQualityGate
} from "../../src/services/quality-gate.service.js";

import type {
    OutcomeStatus,
    ValidationPlugin,
    ValidatorContext
} from "../../src/validators/types.js";

import {
    buildValidatorContext
} from "./support/validator-context.js";

function fakePlugin(

    id: string,

    status: OutcomeStatus,

    required: boolean

): ValidationPlugin {

    return {

        id,

        stage: "execution",

        required,

        async run() {

            return { status, reason: `${id} is ${status}` };
        }
    };
}

function throwingPlugin(id: string, required: boolean): ValidationPlugin {

    return {

        id,

        stage: "execution",

        required,

        async run(): Promise<never> {

            throw new Error("boom");
        }
    };
}

const ctx: ValidatorContext = buildValidatorContext({

    workspacePath: "not-read",

    appliedPaths: []
});

describe("quality gate", () => {

    it("passes when every required plugin passes or is skipped", async () => {

        const gate = createQualityGate();

        gate.registerValidator(fakePlugin("a", "passed", true));

        gate.registerValidator(fakePlugin("b", "skipped", true));

        const result = await gate.runGate(ctx);

        assert.equal(result.passed, true);

        assert.deepEqual(

            result.results.map(item => item.id),

            ["a", "b"]
        );
    });

    it("fails when a required plugin fails", async () => {

        const gate = createQualityGate();

        gate.registerValidator(fakePlugin("a", "failed", true));

        assert.equal((await gate.runGate(ctx)).passed, false);
    });

    it("fails when a required plugin is blocked", async () => {

        const gate = createQualityGate();

        gate.registerValidator(fakePlugin("a", "blocked", true));

        assert.equal((await gate.runGate(ctx)).passed, false);
    });

    it("fails when a required plugin throws, mapping the error to failed", async () => {

        const gate = createQualityGate();

        gate.registerValidator(throwingPlugin("a", true));

        const result = await gate.runGate(ctx);

        assert.equal(result.passed, false);

        assert.equal(result.results[0]?.outcome.status, "failed");

        assert.match(result.results[0]?.outcome.reason ?? "", /boom/);
    });

    it("ignores a failed or blocked plugin that is not required", async () => {

        const gate = createQualityGate();

        gate.registerValidator(fakePlugin("a", "failed", false));

        gate.registerValidator(fakePlugin("b", "blocked", false));

        assert.equal((await gate.runGate(ctx)).passed, true);
    });

    it("passes an empty gate", async () => {

        assert.equal((await createQualityGate().runGate(ctx)).passed, true);
    });

    it("rejects a second plugin with the same id", () => {

        const gate = createQualityGate();

        gate.registerValidator(fakePlugin("a", "passed", true));

        assert.throws(

            () => gate.registerValidator(fakePlugin("a", "passed", true)),

            /already registered/
        );
    });
});
