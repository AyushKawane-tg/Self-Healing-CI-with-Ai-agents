import assert from "node:assert/strict";

import { describe, it } from "node:test";

import { normalizeToken } from "../../client/src/api/token.js";

describe("normalizeToken (dashboard API key validation)", () => {

    it("accepts a key of 16 characters and trims surrounding whitespace", () => {

        assert.equal(normalizeToken("  abcdefghijklmnop  "), "abcdefghijklmnop");
    });

    it("accepts a space inside the key, as the server does", () => {

        assert.equal(normalizeToken("abcdefgh ijklmnop"), "abcdefgh ijklmnop");
    });

    it("rejects keys shorter than 16 characters", () => {

        assert.throws(() => normalizeToken("short-key"), /16 to 512/);
    });

    it("rejects commas and control characters inside the key", () => {

        assert.throws(() => normalizeToken("abcdefgh,ijklmnop"), /16 to 512/);
        assert.throws(() => normalizeToken("abcdefghijklmno\u0007"), /16 to 512/);
        assert.throws(() => normalizeToken("abcdefghijk\nlmnop"), /16 to 512/);
        assert.throws(() => normalizeToken("abcdefghijk\u2028lmnop"), /16 to 512/);
    });

    it("rejects an empty value and a value over 512 characters", () => {

        assert.throws(() => normalizeToken(""), /16 to 512/);
        assert.throws(() => normalizeToken("a".repeat(513)), /16 to 512/);
    });
});