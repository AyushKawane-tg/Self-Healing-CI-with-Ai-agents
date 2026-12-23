import assert from "node:assert/strict";

import { after, before, describe, it } from "node:test";

import {
    KEYS,
    call,
    seedJob,
    startHarness,
    type Harness
} from "./harness.js";

let harness: Harness;

before(async () => {

    harness = await startHarness();

    for (let index = 0; index < 25; index += 1) {

        await seedJob(harness.store);
    }
});

after(async () => {

    await harness.close();
});

function errorCode(json: unknown): string | undefined {

    return (json as { error?: { code?: string } }).error?.code;
}

describe("pagination bounds", () => {

    it("defaults to a page of 20", async () => {

        const reply = await call(harness, "GET", "/api/jobs", { key: KEYS.viewer });

        assert.equal(reply.status, 200);

        const page = reply.json as { items: unknown[]; total: number; limit: number; offset: number };

        assert.equal(page.limit, 20);

        assert.equal(page.items.length, 20);

        assert.equal(page.total, 25);
    });

    it("accepts the maximum limit of 100", async () => {

        const reply = await call(harness, "GET", "/api/jobs?limit=100", { key: KEYS.viewer });

        assert.equal(reply.status, 200);

        assert.equal((reply.json as { limit: number }).limit, 100);
    });

    it("rejects a limit above 100 with 400", async () => {

        const reply = await call(harness, "GET", "/api/jobs?limit=101", { key: KEYS.viewer });

        assert.equal(reply.status, 400);

        assert.equal(errorCode(reply.json), "invalid_request");
    });

    it("rejects a limit of zero and a non-numeric limit", async () => {

        assert.equal((await call(harness, "GET", "/api/jobs?limit=0", { key: KEYS.viewer })).status, 400);

        assert.equal((await call(harness, "GET", "/api/jobs?limit=abc", { key: KEYS.viewer })).status, 400);
    });

    it("rejects a negative offset", async () => {

        assert.equal((await call(harness, "GET", "/api/jobs?offset=-1", { key: KEYS.viewer })).status, 400);
    });

    it("pages through results with offset", async () => {

        const reply = await call(harness, "GET", "/api/jobs?limit=20&offset=20", { key: KEYS.viewer });

        assert.equal((reply.json as { items: unknown[] }).items.length, 5);
    });
});

describe("request validation", () => {

    it("rejects a job ID with characters outside the allowed set", async () => {

        const reply = await call(harness, "GET", "/api/jobs/bad%20id%21", { key: KEYS.viewer });

        assert.equal(reply.status, 400);
    });

    it("rejects an approval body whose hash is not a lowercase SHA-256 hex digest", async () => {

        const job = await seedJob(harness.store, { state: "awaiting_human_approval" });

        const reply = await call(harness, "POST", `/api/jobs/${job.id}/approve`, {

            key: KEYS.approver,

            json: { validatedPatchSha256: "not-a-hash" }
        });

        assert.equal(reply.status, 400);
    });

    it("rejects a repository name without an owner", async () => {

        const reply = await call(harness, "POST", "/api/repositories", {

            key: KEYS.operator,

            json: { fullName: "no-owner" }
        });

        assert.equal(reply.status, 400);
    });

    it("returns 400 with the invalid_json code for a malformed body", async () => {

        const reply = await call(harness, "POST", "/api/repositories", {

            key: KEYS.operator,

            rawBody: Buffer.from("{")
        });

        assert.equal(reply.status, 400);

        assert.equal(errorCode(reply.json), "invalid_json");
    });

    it("returns a JSON 404 for an unknown route", async () => {

        const reply = await call(harness, "GET", "/api/unknown", { key: KEYS.viewer });

        assert.equal(reply.status, 404);

        assert.equal(errorCode(reply.json), "not_found");
    });

    it("returns 404 for an unknown job", async () => {

        const reply = await call(harness, "GET", "/api/jobs/does-not-exist", { key: KEYS.viewer });

        assert.equal(reply.status, 404);

        assert.equal(errorCode(reply.json), "job_not_found");
    });
});
