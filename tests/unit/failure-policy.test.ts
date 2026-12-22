import assert from "node:assert/strict";

import {
    describe,
    it
} from "node:test";

import {
    FAILURE_POLICY,
    type FailureAction
} from "../../src/config/failure-policy.config.js";

import {
    evaluateFailurePolicy
} from "../../src/services/failure-policy.service.js";

import {
    FAILURE_CATEGORIES,
    type FailureCategory
} from "../../src/types/failure-context.types.js";

describe("failure policy mapping", () => {

    it("maps every category to exactly one action", () => {

        for (const category of FAILURE_CATEGORIES) {

            const action: FailureAction | undefined = FAILURE_POLICY[category];

            assert.ok(action, `no action for ${category}`);
        }

        assert.equal(Object.keys(FAILURE_POLICY).length, FAILURE_CATEGORIES.length);
    });

    it("maps logical_bug and syntax_error to generate_repair", () => {

        assert.equal(FAILURE_POLICY.logical_bug, "generate_repair");

        assert.equal(FAILURE_POLICY.syntax_error, "generate_repair");
    });

    it("retries network and timeout failures", () => {

        assert.equal(FAILURE_POLICY.network_failure, "retry_operation");

        assert.equal(FAILURE_POLICY.timeout_failure, "retry_operation");
    });

    it("escalates missing environment variables, configuration, and infrastructure failures", () => {

        assert.equal(FAILURE_POLICY.missing_environment_variable, "escalate");

        assert.equal(FAILURE_POLICY.configuration_error, "escalate");

        assert.equal(FAILURE_POLICY.infrastructure_failure, "escalate");
    });

    it("stops and reports security vulnerabilities", () => {

        assert.equal(FAILURE_POLICY.security_vulnerability, "stop_and_report");
    });
});

describe("evaluateFailurePolicy", () => {

    it("allows repair for logical_bug at low risk", () => {

        const decision = evaluateFailurePolicy("logical_bug", "low");

        assert.equal(decision.repairAllowed, true);

        assert.equal(decision.action, "generate_repair");
    });

    it("allows repair for syntax_error at low risk", () => {

        assert.equal(evaluateFailurePolicy("syntax_error", "low").repairAllowed, true);
    });

    it("rejects repair for logical_bug above low risk", () => {

        const decision = evaluateFailurePolicy("logical_bug", "medium");

        assert.equal(decision.repairAllowed, false);

        assert.match(decision.reason, /Repair risk medium/);
    });

    it("rejects repair for every category whose action is not generate_repair", () => {

        const nonRepair = FAILURE_CATEGORIES.filter(

            (category: FailureCategory) =>

                FAILURE_POLICY[category] !== "generate_repair"
        );

        assert.ok(nonRepair.length > 0);

        for (const category of nonRepair) {

            const decision = evaluateFailurePolicy(category, "low");

            assert.equal(decision.repairAllowed, false, category);

            assert.match(decision.reason, /not generate_repair/);
        }
    });
});
