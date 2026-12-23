import assert from "node:assert/strict";

import { after, before, describe, it } from "node:test";

import {
    KEYS,
    call,
    seedJob,
    startHarness,
    type Harness
} from "./harness.js";

const APPROVAL_HASH = "a".repeat(64);

let harness: Harness;

before(async () => {

    harness = await startHarness();
});

after(async () => {

    await harness.close();
});

describe("API authentication", () => {

    it("returns 401 when no bearer key is sent", async () => {

        const reply = await call(harness, "GET", "/api/jobs");

        assert.equal(reply.status, 401);

        assert.equal((reply.json as { error: { code: string } }).error.code, "unauthorized");
    });

    it("returns 401 for a key that is not configured", async () => {

        const reply = await call(harness, "GET", "/api/jobs", { key: "synthetic-unknown-key-9999" });

        assert.equal(reply.status, 401);
    });

    it("returns 401 for a malformed Authorization header", async () => {

        const reply = await call(harness, "GET", "/api/jobs", {

            headers: { authorization: `Basic ${KEYS.viewer}` }
        });

        assert.equal(reply.status, 401);
    });
});

describe("API role checks", () => {

    it("lets a viewer read a job", async () => {

        const job = await seedJob(harness.store);

        const reply = await call(harness, "GET", `/api/jobs/${job.id}`, { key: KEYS.viewer });

        assert.equal(reply.status, 200);

        assert.equal((reply.json as { id: string }).id, job.id);
    });

    it("returns 403 when a viewer tries an operator action", async () => {

        const job = await seedJob(harness.store, { state: "failed" });

        const reply = await call(harness, "POST", `/api/jobs/${job.id}/retry`, { key: KEYS.viewer });

        assert.equal(reply.status, 403);

        const stored = await harness.store.jobs.get(job.id);

        assert.equal(stored?.state, "failed", "a forbidden retry must not change the job");
    });

    it("returns 403 when a viewer registers a repository", async () => {

        const reply = await call(harness, "POST", "/api/repositories", {

            key: KEYS.viewer,

            json: { fullName: "synthetic-org/new-repo" }
        });

        assert.equal(reply.status, 403);
    });

    it("returns 403 when an operator tries to approve, because approval needs the approver role", async () => {

        const job = await seedJob(harness.store, {

            state: "awaiting_human_approval",

            validatedPatchSha256: APPROVAL_HASH
        });

        const reply = await call(harness, "POST", `/api/jobs/${job.id}/approve`, {

            key: KEYS.operator,

            json: { validatedPatchSha256: APPROVAL_HASH }
        });

        assert.equal(reply.status, 403);

        const stored = await harness.store.jobs.get(job.id);

        assert.equal(stored?.state, "awaiting_human_approval");
    });

    it("never returns a stack trace in an error body", async () => {

        const reply = await call(harness, "POST", "/api/repositories", {

            key: KEYS.operator,

            rawBody: Buffer.from("{not json")
        });

        assert.equal(reply.status, 400);

        assert.equal(reply.text.includes("    at "), false);

        assert.equal(reply.text.includes(".ts:"), false);
    });
});
