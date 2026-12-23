import assert from "node:assert/strict";

import { describe, it } from "node:test";

import {
    compareCodeUnits,
    stripTrailingFence,
    stripTrailingSlashes,
    trimTrailingBlanks
} from "../../src/utils/text.util.js";

describe("compareCodeUnits", () => {

    it("orders strings the same way as the default sort", () => {

        const values = ["beta", "Alpha", "alpha", "a/b", "a-b", "", "zeta", "ä"];

        assert.deepEqual([...values].sort(compareCodeUnits), [...values].sort());
    });

    it("returns 0 for equal strings", () => {

        assert.equal(compareCodeUnits("same", "same"), 0);
    });
});

describe("stripTrailingSlashes", () => {

    it("removes every trailing slash and keeps inner slashes", () => {

        assert.equal(stripTrailingSlashes("http://collector:4318///"), "http://collector:4318");
        assert.equal(stripTrailingSlashes("https://a/b/"), "https://a/b");
        assert.equal(stripTrailingSlashes("/"), "");
        assert.equal(stripTrailingSlashes(""), "");
    });

    it("handles a long run of slashes without backtracking", () => {

        const input = `${"/".repeat(50_000)}x`;

        assert.equal(stripTrailingSlashes(input), input);
    });
});

describe("trimTrailingBlanks", () => {

    it("removes trailing spaces and tabs only", () => {

        assert.equal(trimTrailingBlanks("value \t "), "value");
        assert.equal(trimTrailingBlanks("value\u00a0"), "value\u00a0");
        assert.equal(trimTrailingBlanks("  "), "");
    });

    it("handles a long run of blanks followed by text", () => {

        const input = `${" ".repeat(50_000)}x`;

        assert.equal(trimTrailingBlanks(input), input);
    });
});

describe("stripTrailingFence", () => {

    it("removes a closing fence and whitespace before it", () => {

        assert.equal(stripTrailingFence('{"a":1}\n   ```  '), '{"a":1}');
        assert.equal(stripTrailingFence("plain"), "plain");
    });

    it("leaves a value that only mentions the fence in the middle", () => {

        assert.equal(stripTrailingFence("```a``` b"), "```a``` b");
    });
});