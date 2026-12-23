import assert from "node:assert/strict";

import { after, before, describe, it } from "node:test";

import {
    KEYS,
    call,
    seedJob,
    startHarness,
    type Harness
} from "./harness.js";

interface SseStream {

    text(): string;

    waitFor(needle: string, timeoutMs?: number): Promise<void>;

    close(): Promise<void>;
}

// Opens GET /api/events with fetch, because EventSource cannot send the bearer header.
async function openStream(harness: Harness, key: string): Promise<SseStream> {

    const abort = new AbortController();

    const response = await fetch(`${harness.baseUrl}/api/events`, {

        headers: { authorization: `Bearer ${key}` },

        signal: abort.signal
    });

    assert.equal(response.status, 200);

    assert.match(response.headers.get("content-type") ?? "", /^text\/event-stream/);

    if (response.body === null) {

        throw new Error("the event stream has no body");
    }

    const reader = response.body.getReader();

    const decoder = new TextDecoder();

    let received = "";

    // Reads until the client aborts. An abort rejects the pending read, which ends the loop.
    const pump = (async () => {

        for (;;) {

            const { done, value } = await reader.read();

            if (done) {

                return;
            }

            received += decoder.decode(value, { stream: true });
        }
    })().catch(() => undefined);

    return {

        text: () => received,

        async waitFor(needle, timeoutMs = 5000) {

            const deadline = Date.now() + timeoutMs;

            while (!received.includes(needle)) {

                if (Date.now() > deadline) {

                    throw new Error(`timed out waiting for ${JSON.stringify(needle)}; received ${JSON.stringify(received)}`);
                }

                await new Promise(resolve => setTimeout(resolve, 10));
            }
        },

        async close() {

            abort.abort();

            await pump;
        }
    };
}

describe("GET /api/events", () => {

    let harness: Harness;

    before(async () => {

        harness = await startHarness({ eventPollMs: 20 });
    });

    after(async () => {

        await harness.close();
    });

    it("rejects a request with no API key", async () => {

        const reply = await call(harness, "GET", "/api/events");

        assert.equal(reply.status, 401);
    });

    it("emits job.updated after a job state change", async () => {

        const job = await seedJob(harness.store);

        const stream = await openStream(harness, KEYS.viewer);

        try {

            await stream.waitFor(": connected");

            const reply = await call(harness, "POST", `/api/jobs/${job.id}/cancel`, { key: KEYS.operator });

            assert.equal(reply.status, 200);

            await stream.waitFor("event: job.updated");

            const dataLine = stream.text()

                .split("\n")

                .find(line => line.startsWith("data: ") && line.includes(job.id));

            assert.ok(dataLine, "the event carries the changed job ID");

            const event = JSON.parse(dataLine.slice("data: ".length)) as {

                jobId: string;

                state: string;

                version: number;
            };

            assert.equal(event.jobId, job.id);

            assert.equal(event.state, "cancelled");

            assert.equal(event.version, 2);
        } finally {

            await stream.close();
        }
    });

    it("emits nothing for jobs that exist before the stream opens", async () => {

        await seedJob(harness.store);

        const stream = await openStream(harness, KEYS.viewer);

        try {

            await stream.waitFor(": connected");

            // Several poll cycles pass with no change.
            await new Promise(resolve => setTimeout(resolve, 150));

            assert.equal(stream.text().includes("event: job.updated"), false);
        } finally {

            await stream.close();
        }
    });
});
