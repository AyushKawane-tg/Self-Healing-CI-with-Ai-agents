import assert from "node:assert/strict";

import {
    describe,
    it
} from "node:test";

import {
    boundLog,
    redact
} from "../../src/utils/redact.util.js";

// Every value below is fake. The planted strings must never survive redaction.
const FAKE_GEMINI_KEY = "AIzaFAKEFAKEFAKEFAKEFAKEFAKE0001";

const FAKE_AWS_KEY_ID = "AKIAFAKEFAKEFAKE0001";

const FAKE_BEARER = "FAKEbearerTOKENvalue0001";

const FAKE_PASSWORD = "FAKEpassword0001";

const FAKE_ENV_VALUE = "planted-env-secret-0001";

const FAKE_PEM_BODY = "FAKEPEMBODYLINE0001";

describe("redact", () => {

    it("masks Gemini keys, AWS key IDs, bearer tokens and PEM blocks", () => {

        const input = [

            `key=${FAKE_GEMINI_KEY}`,

            `aws=${FAKE_AWS_KEY_ID}`,

            `Authorization: Bearer ${FAKE_BEARER}`,

            "-----BEGIN RSA PRIVATE KEY-----",

            FAKE_PEM_BODY,

            "-----END RSA PRIVATE KEY-----"

        ].join("\n");

        const output = redact(input, {});

        assert.equal(output.includes(FAKE_GEMINI_KEY), false);

        assert.equal(output.includes(FAKE_AWS_KEY_ID), false);

        assert.equal(output.includes(FAKE_BEARER), false);

        assert.equal(output.includes(FAKE_PEM_BODY), false);

        assert.ok(output.includes("[REDACTED"));
    });

    it("masks password, token and secret assignments in plain and JSON form", () => {

        const output = redact(

            `password=${FAKE_PASSWORD} {"token": "FAKEtoken0001", "secret":"FAKEsecret0001"}`,

            {}
        );

        assert.equal(output.includes(FAKE_PASSWORD), false);

        assert.equal(output.includes("FAKEtoken0001"), false);

        assert.equal(output.includes("FAKEsecret0001"), false);
    });

    it("keeps counters whose names contain token readable", () => {

        const input = `{"inputTokens": 12, "totalTokens": 30}`;

        assert.equal(redact(input, {}), input);
    });

    it("masks values of secret-named environment variables of 8 or more characters", () => {

        const env = {

            FAKE_TEST_API_KEY: FAKE_ENV_VALUE,

            FAKE_TEST_NAME: "not-a-secret-name",

            FAKE_TEST_TOKEN: "short"
        };

        const output = redact(

            `value ${FAKE_ENV_VALUE} name not-a-secret-name short`,

            env
        );

        assert.equal(output.includes(FAKE_ENV_VALUE), false);

        assert.ok(output.includes("not-a-secret-name"));

        assert.ok(output.includes("short"));
    });

    it("leaves ordinary text unchanged", () => {

        const input = "function add(a, b) { return a + b; }";

        assert.equal(redact(input, {}), input);
    });
});

describe("boundLog", () => {

    it("returns short text unchanged", () => {

        assert.equal(boundLog("short log", 100, 100), "short log");
    });

    it("keeps the head and tail of a long log and reports the omitted count", () => {

        const text = "H".repeat(1000) + "M".repeat(5000) + "T".repeat(1000);

        const output = boundLog(text, 200, 100);

        assert.ok(output.startsWith("H".repeat(200)));

        assert.ok(output.endsWith("T".repeat(100)));

        assert.ok(output.includes("6700 characters omitted"));

        assert.ok(output.length < 500);
    });

    it("rejects negative bounds", () => {

        assert.throws(() => boundLog("text", -1, 0), RangeError);
    });
});
