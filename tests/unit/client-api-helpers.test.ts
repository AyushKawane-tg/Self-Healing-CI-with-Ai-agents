import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
    ApiRequestError,
    buildHeaders,
    buildQuery,
    createRequester
} from "../../client/src/api/http.js";
import {
    SseParser,
    backoffMs,
    streamEvents
} from "../../client/src/api/sse.js";

function streamOf(...parts: string[]): Response {
    const encoder = new TextEncoder();
    return new Response(new ReadableStream({
        start(controller) {
            for (const part of parts) controller.enqueue(encoder.encode(part));
            controller.close();
        }
    }), { status: 200 });
}

describe("SseParser", () => {
    it("parses named events and ignores comments", () => {
        const frames = new SseParser().push(": connected\n\nevent: job.updated\ndata: {\"a\":1}\n\n");
        assert.deepEqual(frames, [{ event: "job.updated", data: "{\"a\":1}" }]);
    });

    it("joins frames split across chunks and handles CRLF", () => {
        const parser = new SseParser();
        assert.deepEqual(parser.push("event: x\r\ndata: he"), []);
        assert.deepEqual(parser.push("llo\r\n\r\n"), [{ event: "x", data: "hello" }]);
    });

    it("defaults the event name and joins multi-line data", () => {
        assert.deepEqual(new SseParser().push("data: a\ndata: b\n\n"), [{ event: "message", data: "a\nb" }]);
    });

    it("drops frames without data", () => {
        assert.deepEqual(new SseParser().push("event: error\n\n"), []);
    });
});

describe("backoffMs", () => {
    it("doubles and caps at 30 seconds", () => {
        assert.equal(backoffMs(0), 1000);
        assert.equal(backoffMs(3), 8000);
        assert.equal(backoffMs(20), 30000);
    });
});

describe("streamEvents", () => {
    it("sends the bearer header and delivers frames", async () => {
        let seen: Headers | undefined;
        const frames: string[] = [];
        let opened = false;
        await streamEvents({
            url: "http://x/api/events",
            token: "tok",
            signal: new AbortController().signal,
            onOpen: () => { opened = true; },
            onFrame: frame => frames.push(frame.event),
            fetchImpl: (async (_url: unknown, init?: RequestInit) => {
                seen = new Headers(init?.headers);
                return streamOf(": connected\n\n", "event: job.updated\ndata: {}\n\n");
            }) as typeof fetch
        });
        assert.equal(seen?.get("authorization"), "Bearer tok");
        assert.equal(opened, true);
        assert.deepEqual(frames, ["job.updated"]);
    });

    it("rejects on a non-2xx status", async () => {
        await assert.rejects(streamEvents({
            url: "http://x",
            token: "t",
            signal: new AbortController().signal,
            onOpen: () => {},
            onFrame: () => {},
            fetchImpl: (async () => new Response("no", { status: 401 })) as typeof fetch
        }), /HTTP 401/);
    });
});

describe("request helpers", () => {
    it("builds the bearer header only when a token exists", () => {
        assert.deepEqual(buildHeaders("abc", false), { Authorization: "Bearer abc" });
        assert.deepEqual(buildHeaders(null, true), { "Content-Type": "application/json" });
    });

    it("builds a query string and skips undefined values", () => {
        assert.equal(buildQuery({ limit: 5, offset: 0, jobId: undefined }), "?limit=5&offset=0");
        assert.equal(buildQuery({}), "");
    });

    it("sends Authorization on every request and parses JSON", async () => {
        let auth: string | null = null;
        const request = createRequester({
            baseUrl: "http://api",
            getToken: () => "k1",
            fetchImpl: (async (_url: unknown, init?: RequestInit) => {
                auth = new Headers(init?.headers).get("authorization");
                return new Response(JSON.stringify({ ok: true }), { status: 200 });
            }) as typeof fetch
        });
        assert.deepEqual(await request("/api/jobs"), { ok: true });
        assert.equal(auth, "Bearer k1");
    });

    it("turns an error body into ApiRequestError", async () => {
        const request = createRequester({
            baseUrl: "",
            getToken: () => null,
            fetchImpl: (async () => new Response(
                JSON.stringify({ error: { code: "forbidden", message: "needs approver" } }),
                { status: 403 }
            )) as typeof fetch
        });
        await assert.rejects(request("/x", { method: "POST", body: {} }), (error: unknown) =>
            error instanceof ApiRequestError && error.status === 403 && error.code === "forbidden");
    });
});
