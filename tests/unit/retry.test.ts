import assert from "node:assert/strict";

import {
    describe,
    it
} from "node:test";

import {
    DEFAULT_RETRY_CONFIG,
    loadRetryConfig
} from "../../src/config/retry.config.js";

import {
    Budget,
    backoffDelayMs,
    classifyOutcome,
    normalizedRepairHash
} from "../../src/services/retry.service.js";

import type {
    ValidationCheck,
    ValidationResult
} from "../../src/types/validation.types.js";

const CONFIG = {

    backoffBaseMs: 1000,

    backoffMaxMs: 30000
};

function rejectedValidation(

    name: string,

    error: string

): ValidationResult {

    const checks: ValidationCheck[] = [

        { name, passed: false, details: error }
    ];

    return {

        validationId: "validation-1",

        failureId: "failure-1",

        repairId: "repair-1",

        workspaceId: "workspace-1",

        success: false,

        status: "rejected",

        checks,

        syntaxResults: [],

        before: {} as ValidationResult["before"],

        after: null,

        comparison: null,

        requiresHumanApproval: true,

        error,

        durationMs: 0,

        timestamp: new Date().toISOString()
    };
}

describe("backoffDelayMs", () => {

    it("doubles the ceiling per attempt and uses the injected random value", () => {

        assert.equal(backoffDelayMs(1, () => 0.5, CONFIG), 500);

        assert.equal(backoffDelayMs(2, () => 0.5, CONFIG), 1000);

        assert.equal(backoffDelayMs(3, () => 0.5, CONFIG), 2000);
    });

    it("stays within [0, ceiling) and caps at backoffMaxMs", () => {

        assert.equal(backoffDelayMs(1, () => 0, CONFIG), 0);

        const nearTop = backoffDelayMs(1, () => 0.999999, CONFIG);

        assert.ok(nearTop < 1000);

        assert.ok(backoffDelayMs(20, () => 0.999999, CONFIG) < 30000);
    });

    it("rejects an attempt below 1 and a random value outside [0, 1)", () => {

        assert.throws(() => backoffDelayMs(0, () => 0.5, CONFIG), RangeError);

        assert.throws(() => backoffDelayMs(1, () => 1, CONFIG), RangeError);
    });
});

describe("classifyOutcome", () => {

    it("retries a transient provider failure", () => {

        const outcome = classifyOutcome({

            errorKind: "transient",

            reason: "Tirion timed out",

            validation: null
        });

        assert.deepEqual(outcome, {

            kind: "retry",

            cause: "transient",

            reason: "Tirion timed out"
        });
    });

    it("retries an invalid repair with its reason as feedback", () => {

        const outcome = classifyOutcome({

            errorKind: "invalid_repair",

            reason: "Hash mismatch: src/calculator.js",

            validation: null
        });

        assert.equal(outcome.kind, "retry");

        assert.equal(outcome.kind === "retry" && outcome.cause, "invalid_repair");
    });

    it("stops on a policy violation with no retry", () => {

        const outcome = classifyOutcome({

            errorKind: "policy",

            reason: "Unauthorized file: tests/calculator.test.js",

            validation: null
        });

        assert.equal(outcome.kind, "stop");
    });

    it("accepts a validated result", () => {

        const validation = rejectedValidation("x", "y");

        validation.success = true;

        validation.status = "validated";

        validation.error = null;

        assert.deepEqual(

            classifyOutcome({ errorKind: null, reason: "", validation }),

            { kind: "validated" }
        );
    });

    it("stops when the allowlist gate or an integrity check rejects the repair", () => {

        const gate = classifyOutcome({

            errorKind: null,

            reason: "",

            validation: rejectedValidation(

                "Execution allowlist",

                "manual_review_required: src/calculator.js is not the pinned correction"
            )
        });

        const integrity = classifyOutcome({

            errorKind: null,

            reason: "",

            validation: rejectedValidation(

                "Test integrity",

                "Original tests must remain unchanged"
            )
        });

        assert.equal(gate.kind, "stop");

        assert.equal(integrity.kind, "stop");
    });

    it("retries when a syntax or test check rejects the repair", () => {

        const outcome = classifyOutcome({

            errorKind: null,

            reason: "",

            validation: rejectedValidation(

                "Syntax: src/calculator.js",

                "Syntax: src/calculator.js: Unexpected token"
            )
        });

        assert.equal(outcome.kind, "retry");
    });

    it("stops when there is no validation result to evaluate", () => {

        assert.equal(

            classifyOutcome({ errorKind: null, reason: "", validation: null }).kind,

            "stop"
        );
    });
});

describe("normalizedRepairHash", () => {

    it("ignores CRLF versus LF and trailing whitespace", () => {

        const lf = normalizedRepairHash([

            { path: "src/calculator.js", newContent: "a\nb\n" }
        ]);

        const crlf = normalizedRepairHash([

            { path: "src/calculator.js", newContent: "a  \r\nb\t\r\n" }
        ]);

        assert.equal(lf, crlf);
    });

    it("does not depend on change order", () => {

        const first = normalizedRepairHash([

            { path: "src/a.js", newContent: "1" },

            { path: "src/b.js", newContent: "2" }
        ]);

        const second = normalizedRepairHash([

            { path: "src/b.js", newContent: "2" },

            { path: "src/a.js", newContent: "1" }
        ]);

        assert.equal(first, second);
    });

    it("differs when the code differs", () => {

        const original = normalizedRepairHash([

            { path: "src/calculator.js", newContent: "return a + b;" }
        ]);

        const other = normalizedRepairHash([

            { path: "src/calculator.js", newContent: "return a * b;" }
        ]);

        assert.notEqual(original, other);
    });
});

describe("Budget", () => {

    const LIMITS = {

        maxAttempts: 2,

        maxModelRequests: 2,

        maxExecutions: 1,

        jobDeadlineMs: 1000
    };

    it("blocks an attempt once its count is spent", () => {

        const budget = new Budget(LIMITS, 0);

        budget.spend("attempt");

        budget.spend("attempt");

        assert.equal(budget.blockReason("attempt", 0), "attempt budget exhausted");

        assert.throws(() => budget.spend("attempt"));
    });

    it("blocks execution after the single allowed run", () => {

        const budget = new Budget(LIMITS, 0);

        assert.equal(budget.blockReason("execution", 0), null);

        budget.spend("execution");

        assert.equal(budget.blockReason("execution", 0), "execution budget exhausted");
    });

    it("blocks every kind once the deadline passes", () => {

        const budget = new Budget(LIMITS, 0);

        assert.equal(budget.blockReason("modelRequest", 999), null);

        assert.equal(budget.blockReason("modelRequest", 1000), "job deadline exceeded");

        assert.equal(budget.blockReason("attempt", 5000), "job deadline exceeded");
    });

    it("reports the spent counts", () => {

        const budget = new Budget(LIMITS, 0);

        budget.spend("attempt");

        budget.spend("modelRequest");

        assert.deepEqual(budget.snapshot(), {

            attempts: 1,

            modelRequests: 1,

            executions: 0
        });
    });
});

describe("loadRetryConfig", () => {

    it("returns the defaults when no variable is set", () => {

        assert.deepEqual(loadRetryConfig({}), DEFAULT_RETRY_CONFIG);

        assert.equal(DEFAULT_RETRY_CONFIG.maxAttempts, 3);

        assert.equal(DEFAULT_RETRY_CONFIG.jobDeadlineMs, 600000);
    });

    it("applies overrides from the environment", () => {

        const config = loadRetryConfig({

            RETRY_MAX_ATTEMPTS: "2",

            RETRY_BACKOFF_MAX_MS: "5000"
        });

        assert.equal(config.maxAttempts, 2);

        assert.equal(config.backoffMaxMs, 5000);
    });

    it("rejects values that are not positive integers", () => {

        assert.throws(() => loadRetryConfig({ RETRY_MAX_ATTEMPTS: "0" }));

        assert.throws(() => loadRetryConfig({ RETRY_MAX_EXECUTIONS: "two" }));

        assert.throws(() => loadRetryConfig({ RETRY_MAX_MODEL_REQUESTS: "1.5" }));
    });

    it("rejects counts above the hard ceiling and a base above the cap", () => {

        assert.throws(() => loadRetryConfig({ RETRY_MAX_ATTEMPTS: "11" }));

        assert.throws(() => loadRetryConfig({

            RETRY_BACKOFF_BASE_MS: "40000",

            RETRY_BACKOFF_MAX_MS: "30000"
        }));
    });
});
