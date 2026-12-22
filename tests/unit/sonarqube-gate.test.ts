import assert from "node:assert/strict";

import {
    afterEach,
    beforeEach,
    describe,
    it
} from "node:test";

import { createQualityGate } from "../../src/services/quality-gate.service.js";

import {
    createSonarQubeValidator
} from "../../src/validators/sonarqube.validator.js";

import {
    buildValidatorContext
} from "./support/validator-context.js";

// Fake values. The adapter must not read or echo them when it is not configured.
const FAKE_HOST = "https://sonar.invalid";

const FAKE_TOKEN = "planted-sonar-token-0001";

describe("SonarQube adapter", () => {

    const realFetch = globalThis.fetch;

    let networkCalls = 0;

    beforeEach(() => {

        networkCalls = 0;

        globalThis.fetch = (async () => {

            networkCalls += 1;

            throw new Error("network must not be used by the SonarQube gate");

        }) as typeof fetch;
    });

    afterEach(() => {

        globalThis.fetch = realFetch;
    });

    it("is blocked with 'SonarQube not configured' when no variables are set", async () => {

        const ctx = buildValidatorContext({

            workspacePath: "not-read",

            appliedPaths: [],

            env: {}
        });

        const outcome = await createSonarQubeValidator(false).run(ctx);

        assert.equal(outcome.status, "blocked");

        assert.equal(outcome.reason, "SonarQube not configured");

        assert.equal(networkCalls, 0);
    });

    it("is blocked when only the host is set", async () => {

        const ctx = buildValidatorContext({

            workspacePath: "not-read",

            appliedPaths: [],

            env: { SONAR_HOST_URL: FAKE_HOST }
        });

        assert.equal(

            (await createSonarQubeValidator(false).run(ctx)).reason,

            "SonarQube not configured"
        );
    });

    it("stays blocked when both variables are set, and makes no network call", async () => {

        const ctx = buildValidatorContext({

            workspacePath: "not-read",

            appliedPaths: [],

            env: {

                SONAR_HOST_URL: FAKE_HOST,

                SONAR_TOKEN: FAKE_TOKEN
            }
        });

        const outcome = await createSonarQubeValidator(false).run(ctx);

        assert.equal(outcome.status, "blocked");

        assert.equal(outcome.reason.includes(FAKE_TOKEN), false);

        assert.equal(networkCalls, 0);
    });

    it("fails the gate when Sonar is required and unconfigured", async () => {

        const gate = createQualityGate();

        gate.registerValidator(createSonarQubeValidator(true));

        const result = await gate.runGate(buildValidatorContext({

            workspacePath: "not-read",

            appliedPaths: [],

            env: {}
        }));

        assert.equal(result.passed, false);
    });

    it("does not fail the gate when Sonar is optional and unconfigured", async () => {

        const gate = createQualityGate();

        gate.registerValidator(createSonarQubeValidator(false));

        const result = await gate.runGate(buildValidatorContext({

            workspacePath: "not-read",

            appliedPaths: [],

            env: {}
        }));

        assert.equal(result.passed, true);
    });
});
