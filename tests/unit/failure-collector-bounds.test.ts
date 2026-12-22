import assert from "node:assert/strict";

import {
    describe,
    it
} from "node:test";

import {
    collectFailureContext
} from "../../src/services/failure-collector.service.js";

import type {
    TestResult
} from "../../src/types/test-result.types.js";

// Fake values. The planted strings must never reach the collected context.
const FAKE_KEY = "AIzaFAKEFAKEFAKEFAKEFAKEFAKE0002";

const FAKE_STDERR_KEY = "AIzaFAKEFAKEFAKEFAKEFAKEFAKE0003";

const ONE_MEGABYTE = 1024 * 1024;

function failingResult(

    stdout: string,

    stderr = ""

): TestResult {

    return {

        success: false,

        status: "failed",

        exitCode: 1,

        totalTests: 5,

        passedTests: 4,

        failedTests: 1,

        skippedTests: 0,

        cancelledTests: 0,

        stdout,

        stderr,

        error: null,

        durationMs: 0,

        timestamp: new Date().toISOString()
    };
}

function noise(length: number): string {

    const line = "routine output line that is not a failure\n";

    return line.repeat(Math.ceil(length / line.length)).slice(0, length);
}

describe("failure collector log bounds", () => {

    it("truncates a 1 MB log and keeps its head and tail", async () => {

        const stdout = noise(ONE_MEGABYTE) + "TAIL-MARKER";

        const context = await collectFailureContext(failingResult(stdout));

        assert.ok(

            context.logs.stdout.length < 40 * 1024,

            `bounded log is ${context.logs.stdout.length} characters`
        );

        assert.match(context.logs.stdout, /characters omitted/);

        assert.ok(context.logs.stdout.endsWith("TAIL-MARKER"));
    });

    it("removes a planted fake key from stdout and stderr", async () => {

        const stdout = `start\nkey=${FAKE_KEY}\n` + noise(ONE_MEGABYTE);

        const stderr = `warning ${FAKE_STDERR_KEY}\n`;

        const context = await collectFailureContext(

            failingResult(stdout, stderr)
        );

        const serialized = JSON.stringify(context);

        assert.equal(serialized.includes(FAKE_KEY), false);

        assert.equal(serialized.includes(FAKE_STDERR_KEY), false);

        assert.match(context.logs.stdout, /\[REDACTED API KEY\]/);
    });
});
