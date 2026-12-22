import assert from "node:assert/strict";

import { readFileSync } from "node:fs";

import {
    describe,
    it
} from "node:test";

import {
    classifyFailure,
    extractFailedTests
} from "../../src/utils/failure.parser.js";

import type {
    FailureCategory
} from "../../src/types/failure-context.types.js";

import type {
    TestResult
} from "../../src/types/test-result.types.js";

// Real `node --test --test-reporter=spec` output from demo-repository.
const FIXTURE_LOGS = readFileSync(

    new URL("./fixtures/node-test-failure.txt", import.meta.url),

    "utf8"
);

function runResult(

    stdout: string,

    overrides: Partial<TestResult> = {}

): TestResult {

    return {

        success: false,

        status: "failed",

        exitCode: 1,

        totalTests: null,

        passedTests: null,

        failedTests: null,

        skippedTests: null,

        cancelledTests: null,

        stdout,

        stderr: "",

        error: null,

        durationMs: 0,

        timestamp: new Date().toISOString(),

        ...overrides
    };
}

describe("extractFailedTests", () => {

    it("returns the failing test name, file, and line from the real fixture", () => {

        const failedTests = extractFailedTests(FIXTURE_LOGS);

        assert.equal(failedTests.length, 1);

        const [failedTest] = failedTests;

        assert.ok(failedTest);

        assert.equal(failedTest.name, "should add two numbers");

        assert.equal(failedTest.file, "tests\\calculator.test.js");

        assert.equal(failedTest.line, 11);

        assert.equal(failedTest.column, 1);

        assert.equal(failedTest.errorCode, "ERR_ASSERTION");

        assert.equal(failedTest.expected, "8");

        assert.equal(failedTest.actual, "2");
    });

    it("returns no failed tests when the output has no failure block", () => {

        assert.deepEqual(
            extractFailedTests("ℹ tests 1\nℹ pass 1\n"),
            []
        );
    });
});

describe("classifyFailure", () => {

    it("classifies the real calculator failure as test_failure", () => {

        assert.equal(

            classifyFailure(runResult(FIXTURE_LOGS)),

            "test_failure"
        );
    });

    const samples: readonly {

        name: string;

        status?: TestResult["status"];

        logs: string;

        expected: FailureCategory;
    }[] = [

        {
            name: "timeout status",
            status: "timeout",
            logs: "",
            expected: "timeout_failure"
        },

        {
            name: "execution_error status",
            status: "execution_error",
            logs: "",
            expected: "infrastructure_failure"
        },

        {
            name: "missing package",
            logs: "Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'left-pad'",
            expected: "dependency_error"
        },

        {
            name: "JavaScript syntax error",
            logs: "SyntaxError: Unexpected token '}'",
            expected: "syntax_error"
        },

        {
            name: "TypeScript type error",
            logs: "src/a.ts(3,5): error TS2322: Type 'string' is not assignable to type 'number'.",
            expected: "type_error"
        },

        {
            name: "TypeScript syntax-level error",
            logs: "src/a.ts(3,5): error TS1005: ';' expected.",
            expected: "compilation_error"
        },

        {
            name: "invalid configuration",
            logs: "Invalid configuration: unknown compiler option 'foo'",
            expected: "configuration_error"
        },

        {
            name: "missing environment variable",
            logs: "Environment variable OMEGA_MODEL_API_KEY is not set",
            expected: "missing_environment_variable"
        },

        {
            name: "failed build",
            logs: "npm error Build failed with 2 errors",
            expected: "build_failure"
        },

        {
            name: "connection reset",
            logs: "request failed: read ECONNRESET",
            expected: "network_failure"
        },

        {
            name: "connect timeout",
            logs: "connect ETIMEDOUT 10.0.0.1:443",
            expected: "timeout_failure"
        },

        {
            name: "dependency vulnerability",
            logs: "found 3 vulnerabilities (1 high)",
            expected: "security_vulnerability"
        },

        {
            name: "quality gate",
            logs: "Quality gate status: ERROR",
            expected: "quality_gate_failure"
        },

        {
            name: "permission denied",
            logs: "Error: EACCES: permission denied, open '/var/run/x'",
            expected: "infrastructure_failure"
        },

        {
            name: "assertion error",
            logs: "AssertionError [ERR_ASSERTION]: Expected values to be strictly equal",
            expected: "test_failure"
        },

        {
            name: "spec reporter fail count",
            logs: "ℹ fail 1\nℹ pass 4",
            expected: "test_failure"
        },

        {
            name: "no known pattern",
            logs: "something unexpected happened",
            expected: "unknown"
        }
    ];

    for (const sample of samples) {

        it(`maps ${sample.name} to ${sample.expected}`, () => {

            const result = runResult(sample.logs, {

                status: sample.status ?? "failed"
            });

            assert.equal(classifyFailure(result), sample.expected);
        });
    }
});
