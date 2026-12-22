import assert from "node:assert/strict";

import {
    describe,
    it
} from "node:test";

import {
    createLogger,
    formatLogLine,
    type LogLevel
} from "../../src/utils/logger.js";

// Every value below is fake. The planted strings must never appear in output.
const FAKE_GEMINI_KEY = "AIzaFAKEFAKEFAKEFAKEFAKEFAKE0002";

const FAKE_ENV_NAME = "AGENTIC_LOGGER_TEST_API_KEY";

const FAKE_ENV_VALUE = "planted-logger-env-secret-0002";

const NOW = new Date("2026-01-02T03:04:05.000Z");

describe("formatLogLine", () => {

    it("writes one JSON object with level, msg, timestamp and correlation fields", () => {

        const line = formatLogLine(

            "info",

            "Executing repaired application tests",

            {
                jobId: "job-1",
                failureId: "failure-1",
                workspaceId: "workspace-1",
                repairId: "repair-1",
                validationId: "validation-1",
                attemptId: "1"
            },

            NOW
        );

        assert.ok(!line.includes("\n"));

        const record = JSON.parse(line) as Record<string, unknown>;

        assert.equal(record.level, "info");

        assert.equal(record.msg, "Executing repaired application tests");

        assert.equal(record.timestamp, "2026-01-02T03:04:05.000Z");

        assert.equal(record.jobId, "job-1");

        assert.equal(record.failureId, "failure-1");

        assert.equal(record.workspaceId, "workspace-1");

        assert.equal(record.repairId, "repair-1");

        assert.equal(record.validationId, "validation-1");

        assert.equal(record.attemptId, "1");
    });

    it("omits undefined fields", () => {

        const line = formatLogLine("warn", "note", { jobId: undefined }, NOW);

        const record = JSON.parse(line) as Record<string, unknown>;

        assert.equal("jobId" in record, false);
    });

    it("does not let a field overwrite level or msg", () => {

        const line = formatLogLine(

            "error",

            "real message",

            { level: "debug", msg: "spoofed" },

            NOW
        );

        const record = JSON.parse(line) as Record<string, unknown>;

        assert.equal(record.level, "error");

        assert.equal(record.msg, "real message");
    });

    it("redacts planted keys in the message and in every string field", () => {

        const line = formatLogLine(

            "info",

            `request failed with key ${FAKE_GEMINI_KEY}`,

            {
                jobId: `job ${FAKE_GEMINI_KEY}`,

                note: "password=FAKEpassword0002"
            },

            NOW
        );

        assert.ok(!line.includes(FAKE_GEMINI_KEY));

        assert.ok(!line.includes("FAKEpassword0002"));

        assert.ok(line.includes("[REDACTED API KEY]"));
    });

    it("redacts the value of a secret environment variable", () => {

        const previous = process.env[FAKE_ENV_NAME];

        process.env[FAKE_ENV_NAME] = FAKE_ENV_VALUE;

        try {

            const line = formatLogLine(

                "info",

                `value is ${FAKE_ENV_VALUE}`,

                {},

                NOW
            );

            assert.ok(!line.includes(FAKE_ENV_VALUE));

        } finally {

            if (previous === undefined) {

                delete process.env[FAKE_ENV_NAME];

            } else {

                process.env[FAKE_ENV_NAME] = previous;
            }
        }
    });
});

describe("createLogger", () => {

    it("sends each record to the sink with the level", () => {

        const written: { level: LogLevel; line: string }[] = [];

        const log = createLogger({

            sink: (level, line) => written.push({ level, line }),

            clock: () => NOW
        });

        log.debug("d");

        log.info("i");

        log.warn("w");

        log.error("e");

        assert.deepEqual(

            written.map(entry => entry.level),

            ["debug", "info", "warn", "error"]
        );

        for (const entry of written) {

            assert.equal(JSON.parse(entry.line).level, entry.level);
        }
    });

    it("child loggers add their fields to every record", () => {

        const lines: string[] = [];

        const log = createLogger({

            sink: (_, line) => lines.push(line),

            clock: () => NOW

        }).child({ jobId: "job-9" });

        log.info("first", { attemptId: "2" });

        log.info("second");

        const first = JSON.parse(lines[0]!);

        const second = JSON.parse(lines[1]!);

        assert.equal(first.jobId, "job-9");

        assert.equal(first.attemptId, "2");

        assert.equal(second.jobId, "job-9");

        assert.equal("attemptId" in second, false);
    });
});
