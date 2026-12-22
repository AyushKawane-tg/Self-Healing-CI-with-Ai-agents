import assert from "node:assert/strict";

import {
    describe,
    it
} from "node:test";

import {
    BasicTracerProvider,
    InMemorySpanExporter,
    SimpleSpanProcessor
} from "@opentelemetry/sdk-trace-base";

import {
    getPipelineTracer,
    withStageSpan,
    type CorrelationAttributes
} from "../../src/observability/tracing.js";

const CORRELATION: CorrelationAttributes = {

    jobId: "job-trace-1",

    failureId: "failure-trace-1",

    workspaceId: "workspace-trace-1",

    repairId: "repair-trace-1",

    validationId: "validation-trace-1",

    attemptId: "1"
};

// A fake key the span must not carry.
const FAKE_KEY = "AIzaFAKEFAKEFAKEFAKEFAKEFAKE0003";

function inMemoryTracer() {

    const exporter = new InMemorySpanExporter();

    const provider = new BasicTracerProvider({

        spanProcessors: [new SimpleSpanProcessor(exporter)]
    });

    return {

        exporter,

        tracer: provider.getTracer("test")
    };
}

describe("withStageSpan", () => {

    it("records a span per stage with the correlation attributes", async () => {

        const { exporter, tracer } = inMemoryTracer();

        const value = await withStageSpan(

            tracer,

            "validate",

            CORRELATION,

            async () => 42
        );

        assert.equal(value, 42);

        const spans = exporter.getFinishedSpans();

        assert.equal(spans.length, 1);

        const span = spans[0]!;

        assert.equal(span.name, "cicd.validate");

        assert.equal(span.attributes["cicd.stage"], "validate");

        assert.equal(span.attributes["cicd.jobId"], "job-trace-1");

        assert.equal(span.attributes["cicd.failureId"], "failure-trace-1");

        assert.equal(span.attributes["cicd.workspaceId"], "workspace-trace-1");

        assert.equal(span.attributes["cicd.repairId"], "repair-trace-1");

        assert.equal(span.attributes["cicd.validationId"], "validation-trace-1");

        assert.equal(span.attributes["cicd.attemptId"], "1");
    });

    it("covers the seven pipeline stages in order", async () => {

        const { exporter, tracer } = inMemoryTracer();

        for (const stage of [

            "baseline",
            "collect",
            "diagnose",
            "generate",
            "patch",
            "validate",
            "report"
        ] as const) {

            await withStageSpan(tracer, stage, {}, async () => undefined);
        }

        assert.deepEqual(

            exporter.getFinishedSpans().map(span => span.name),

            [
                "cicd.baseline",
                "cicd.collect",
                "cicd.diagnose",
                "cicd.generate",
                "cicd.patch",
                "cicd.validate",
                "cicd.report"
            ]
        );
    });

    it("marks a failed stage as an error, redacts the message, and rethrows", async () => {

        const { exporter, tracer } = inMemoryTracer();

        await assert.rejects(

            withStageSpan(tracer, "generate", CORRELATION, async () => {

                throw new Error(`provider rejected key ${FAKE_KEY}`);
            }),

            /provider rejected key/
        );

        const [span] = exporter.getFinishedSpans();

        assert.ok(span);

        assert.equal(span.status.code, 2);

        assert.ok(!(span.status.message ?? "").includes(FAKE_KEY));

        const exceptionEvent = span.events.find(event => event.name === "exception");

        assert.ok(exceptionEvent);

        assert.ok(!JSON.stringify(exceptionEvent.attributes ?? {}).includes(FAKE_KEY));
    });
});

describe("getPipelineTracer", () => {

    it("records nothing when no provider is registered", () => {

        const span = getPipelineTracer().startSpan("cicd.baseline");

        assert.equal(span.isRecording(), false);

        span.end();
    });
});
