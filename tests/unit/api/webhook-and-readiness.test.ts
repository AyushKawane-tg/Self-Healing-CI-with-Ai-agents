import assert from "node:assert/strict";

import { readFile } from "node:fs/promises";

import { after, before, describe, it } from "node:test";

import { signWebhookBody } from "../../../src/integrations/github/webhook-verifier.js";

import {
    BOT_LOGIN,
    KEYS,
    WEBHOOK_SECRET,
    call,
    startHarness,
    type Harness
} from "./harness.js";

const FAILURE_FIXTURE = new URL("../fixtures/github-workflow-run-failure.json", import.meta.url);

const REPAIR_FIXTURE = new URL("../fixtures/github-workflow-run-repair-branch.json", import.meta.url);

let deliveryCounter = 0;

// Loads a fixture and sets updated_at to now, so the replay guard accepts it.
async function freshPayload(url: URL, changes: Record<string, unknown> = {}): Promise<Record<string, unknown>> {

    const fixture = JSON.parse(await readFile(url, "utf8")) as Record<string, unknown>;

    const run = fixture.workflow_run as Record<string, unknown>;

    return {

        ...fixture,

        ...changes,

        workflow_run: { ...run, updated_at: new Date().toISOString(), ...(changes.workflow_run as object | undefined) }
    };
}

function signedHeaders(body: Buffer, deliveryId: string, secret = WEBHOOK_SECRET): Record<string, string> {

    return {

        "x-hub-signature-256": signWebhookBody(secret, body),

        "x-github-event": "workflow_run",

        "x-github-delivery": deliveryId,

        "content-type": "application/json"
    };
}

function nextDelivery(): string {

    deliveryCounter += 1;

    return `synthetic-delivery-${Date.now()}-${deliveryCounter}`;
}

describe("health and readiness", () => {

    let harness: Harness;

    before(async () => {

        harness = await startHarness();
    });

    after(async () => {

        await harness.close();
    });

    it("reports liveness without an API key", async () => {

        const reply = await call(harness, "GET", "/health");

        assert.equal(reply.status, 200);
    });

    it("returns 200 from /ready when a data store is configured", async () => {

        const reply = await call(harness, "GET", "/ready");

        assert.equal(reply.status, 200);

        assert.equal((reply.json as { dataStore: string }).dataStore, "memory");
    });
});

describe("readiness without a data store", () => {

    let harness: Harness;

    before(async () => {

        harness = await startHarness({ store: null });
    });

    after(async () => {

        await harness.close();
    });

    it("returns 503 from /ready when no data store is configured", async () => {

        const reply = await call(harness, "GET", "/ready");

        assert.equal(reply.status, 503);

        assert.equal((reply.json as { status: string }).status, "not_ready");
    });

    it("returns 503 for API routes that need the store", async () => {

        const reply = await call(harness, "GET", "/api/jobs", { key: KEYS.viewer });

        assert.equal(reply.status, 503);

        assert.equal((reply.json as { error: { code: string } }).error.code, "data_store_unavailable");
    });
});

describe("GitHub webhook", () => {

    let harness: Harness;

    before(async () => {

        harness = await startHarness();
    });

    after(async () => {

        await harness.close();
    });

    it("rejects an unsigned webhook with 401 and creates no job", async () => {

        const body = Buffer.from(JSON.stringify(await freshPayload(FAILURE_FIXTURE)));

        const reply = await call(harness, "POST", "/api/webhooks/github", {

            rawBody: body,

            headers: {

                "x-github-event": "workflow_run",

                "x-github-delivery": nextDelivery()
            }
        });

        assert.equal(reply.status, 401);

        assert.equal((await harness.store.jobs.list({ limit: 10, offset: 0 })).total, 0);
    });

    it("rejects a tampered body with 401", async () => {

        const original = Buffer.from(JSON.stringify(await freshPayload(FAILURE_FIXTURE)));

        const headers = signedHeaders(original, nextDelivery());

        const tampered = Buffer.from(original.toString("utf8").replace("main", "release"));

        const reply = await call(harness, "POST", "/api/webhooks/github", { rawBody: tampered, headers });

        assert.equal(reply.status, 401);

        assert.equal((await harness.store.jobs.list({ limit: 10, offset: 0 })).total, 0);
    });

    it("rejects a body signed with a different secret", async () => {

        const body = Buffer.from(JSON.stringify(await freshPayload(FAILURE_FIXTURE)));

        const reply = await call(harness, "POST", "/api/webhooks/github", {

            rawBody: body,

            headers: signedHeaders(body, nextDelivery(), "synthetic-other-secret-value")
        });

        assert.equal(reply.status, 401);
    });

    it("rejects a body that is not application/json with 415", async () => {

        const reply = await call(harness, "POST", "/api/webhooks/github", {

            rawBody: Buffer.from("plain"),

            headers: { "content-type": "text/plain", "x-github-event": "workflow_run", "x-github-delivery": nextDelivery() }
        });

        assert.equal(reply.status, 415);
    });

    it("queues a signed failure and returns 202 with the job ID", async () => {

        const body = Buffer.from(JSON.stringify(await freshPayload(FAILURE_FIXTURE)));

        const reply = await call(harness, "POST", "/api/webhooks/github", {

            rawBody: body,

            headers: signedHeaders(body, nextDelivery())
        });

        assert.equal(reply.status, 202);

        const jobId = (reply.json as { jobId: string }).jobId;

        const job = await harness.store.jobs.get(jobId);

        assert.equal(job?.state, "queued");

        assert.equal(job?.headBranch, "main");

        assert.deepEqual(await harness.queue.depth(), { waiting: 1, active: 0, deadLetter: 0 });
    });

    it("returns duplicate for a redelivered delivery ID", async () => {

        const body = Buffer.from(JSON.stringify(await freshPayload(FAILURE_FIXTURE)));

        const headers = signedHeaders(body, nextDelivery());

        await call(harness, "POST", "/api/webhooks/github", { rawBody: body, headers });

        const replay = await call(harness, "POST", "/api/webhooks/github", { rawBody: body, headers });

        assert.equal(replay.status, 200);

        assert.equal((replay.json as { status: string }).status, "duplicate");
    });

    it("maps a second delivery of the same failed run to the existing job", async () => {

        const payload = await freshPayload(FAILURE_FIXTURE);

        const body = Buffer.from(JSON.stringify(payload));

        const first = await call(harness, "POST", "/api/webhooks/github", {

            rawBody: body,

            headers: signedHeaders(body, nextDelivery())
        });

        const second = await call(harness, "POST", "/api/webhooks/github", {

            rawBody: body,

            headers: signedHeaders(body, nextDelivery())
        });

        assert.equal(second.status, 200);

        assert.equal((second.json as { status: string }).status, "duplicate_job");

        assert.equal((second.json as { jobId: string }).jobId, (first.json as { jobId: string }).jobId);
    });

    it("ignores a run on a repair branch", async () => {

        const body = Buffer.from(JSON.stringify(await freshPayload(REPAIR_FIXTURE)));

        const reply = await call(harness, "POST", "/api/webhooks/github", {

            rawBody: body,

            headers: signedHeaders(body, nextDelivery())
        });

        assert.equal(reply.status, 202);

        assert.equal((reply.json as { status: string }).status, "ignored");
    });

    it("ignores a run started by the app bot", async () => {

        const payload = await freshPayload(FAILURE_FIXTURE, {

            workflow_run: { actor: { login: BOT_LOGIN } }
        });

        const body = Buffer.from(JSON.stringify(payload));

        const reply = await call(harness, "POST", "/api/webhooks/github", {

            rawBody: body,

            headers: signedHeaders(body, nextDelivery())
        });

        assert.equal((reply.json as { status: string }).status, "ignored");
    });

    it("rejects a run whose updated_at is older than 24 hours", async () => {

        const payload = await freshPayload(FAILURE_FIXTURE, {

            workflow_run: { updated_at: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString() }
        });

        const body = Buffer.from(JSON.stringify(payload));

        const reply = await call(harness, "POST", "/api/webhooks/github", {

            rawBody: body,

            headers: signedHeaders(body, nextDelivery())
        });

        assert.equal(reply.status, 422);

        assert.equal((reply.json as { error: { code: string } }).error.code, "stale_payload");
    });
});
