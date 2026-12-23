import assert from "node:assert/strict";
import {
    createServer,
    type IncomingMessage
} from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import {
    resolveTracesUrl,
    setupTracing
} from "../../src/observability/otlp.js";

interface Received {
    method: string | undefined;
    url: string | undefined;
    contentType: string | undefined;
    bytes: number;
}

function readBody(request: IncomingMessage): Promise<number> {
    return new Promise((resolve, reject) => {
        let bytes = 0;
        request.on("data", (chunk: Buffer) => {
            bytes += chunk.length;
        });
        request.on("end", () => resolve(bytes));
        request.on("error", reject);
    });
}

describe("OTLP tracing setup", () => {
    it("registers nothing when OTLP_ENDPOINT is unset or blank", () => {
        assert.equal(setupTracing({}, { registerGlobal: false }), null);
        assert.equal(setupTracing({ OTLP_ENDPOINT: "  " }, { registerGlobal: false }), null);
    });

    it("builds the traces URL and rejects non-http endpoints", () => {
        assert.equal(resolveTracesUrl("http://c:4318"), "http://c:4318/v1/traces");
        assert.equal(resolveTracesUrl("http://c:4318/"), "http://c:4318/v1/traces");
        assert.equal(resolveTracesUrl("http://c:4318/v1/traces"), "http://c:4318/v1/traces");
        assert.throws(() => resolveTracesUrl("file:///etc/passwd"), /http or https/);
        assert.throws(() => resolveTracesUrl("not a url"));
    });

    // Verifies the wiring against an in-process receiver. It is not a real collector.
    it("exports one span to a local fake HTTP receiver on flush", async () => {
        const received: Received[] = [];
        const server = createServer((request, response) => {
            readBody(request).then(bytes => {
                received.push({
                    method: request.method,
                    url: request.url,
                    contentType: request.headers["content-type"],
                    bytes
                });
                response.writeHead(200, { "content-type": "application/json" });
                response.end("{}");
            }, () => response.destroy());
        });
        await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
        const port = (server.address() as AddressInfo).port;
        const handle = setupTracing(
            { OTLP_ENDPOINT: `http://127.0.0.1:${port}` },
            { registerGlobal: false }
        );
        try {
            assert.notEqual(handle, null);
            const span = handle!.provider.getTracer("otlp-test").startSpan("cicd.test");
            span.end();
            await handle!.shutdown();
            await handle!.shutdown();
        } finally {
            await new Promise<void>(resolve => server.close(() => resolve()));
        }
        assert.equal(received.length, 1);
        assert.equal(received[0]?.method, "POST");
        assert.equal(received[0]?.url, "/v1/traces");
        assert.ok((received[0]?.bytes ?? 0) > 0);
    });
});
