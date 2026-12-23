import assert from "node:assert/strict";

import { createHash } from "node:crypto";

import { describe, it } from "node:test";

import { idempotencyKey } from "../../src/domain/idempotency.js";

const BASE = {

    repository: "synthetic-org/calculator-demo",

    headSha: "4b825dc642cb6eb9a060e54bf8d69288fbee4904",

    failingJobName: "CI / test"
};

describe("idempotencyKey", () => {

    it("equals sha256 over repository, headSha, and failingJobName joined by a pipe", () => {

        const expected = createHash("sha256")
            .update(`${BASE.repository}|${BASE.headSha}|${BASE.failingJobName}`, "utf8")
            .digest("hex");

        assert.equal(idempotencyKey(BASE), expected);
    });

    it("returns the same key for the same failure, so a redelivery maps to one job", () => {

        assert.equal(idempotencyKey(BASE), idempotencyKey({ ...BASE }));
    });

    it("changes when any part changes", () => {

        const key = idempotencyKey(BASE);

        assert.notEqual(idempotencyKey({ ...BASE, repository: "synthetic-org/other" }), key);

        assert.notEqual(idempotencyKey({ ...BASE, headSha: "9c1185a5c5e9fc54612808977ee8f548b2258d31" }), key);

        assert.notEqual(idempotencyKey({ ...BASE, failingJobName: "CI / lint" }), key);
    });

    it("rejects a part that contains the separator, so two inputs cannot collide", () => {

        assert.throws(

            () => idempotencyKey({ ...BASE, failingJobName: "a|b" }),

            /must not contain/
        );

        // Without the check, ("a|b", "c") and ("a", "b|c") would both join to "a|b|c".
        assert.throws(() => idempotencyKey({ repository: "a|b", headSha: "c", failingJobName: "d" }));
    });

    it("rejects an empty part", () => {

        assert.throws(() => idempotencyKey({ ...BASE, failingJobName: "  " }), /must not be empty/);
    });
});
