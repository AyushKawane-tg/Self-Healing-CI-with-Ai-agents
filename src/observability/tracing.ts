import {
    SpanStatusCode,
    trace,
    type Span,
    type Tracer
} from "@opentelemetry/api";

import { redact } from "../utils/redact.util.js";

export const PIPELINE_STAGES = [

    "baseline",
    "collect",
    "diagnose",
    "generate",
    "patch",
    "validate",
    "report"
] as const;

export type PipelineStage = (typeof PIPELINE_STAGES)[number];

export const TRACER_NAME = "agentic-cicd";

export interface CorrelationAttributes {

    jobId?: string;

    failureId?: string;

    workspaceId?: string;

    repairId?: string;

    validationId?: string;

    attemptId?: string;
}

// Returns the API tracer. No exporter is registered here, so spans are not
// recorded or exported until setupTracing (otlp.ts) registers a provider, which
// happens only when OTLP_ENDPOINT is set. Delivery to a real collector is unverified.
export function getPipelineTracer(): Tracer {

    return trace.getTracer(TRACER_NAME);
}

// Runs fn inside a span named cicd.<stage>. Correlation IDs become span
// attributes. A thrown error marks the span as failed and is rethrown.
export async function withStageSpan<T>(

    tracer: Tracer,

    stage: PipelineStage,

    correlation: CorrelationAttributes,

    fn: () => Promise<T>

): Promise<T> {

    const attributes: Record<string, string> = {

        "cicd.stage": stage
    };

    for (const [key, value] of Object.entries(correlation)) {

        if (value !== undefined) {

            attributes[`cicd.${key}`] = value;
        }
    }

    const span: Span = tracer.startSpan(

        `cicd.${stage}`,

        { attributes }
    );

    try {

        return await fn();

    } catch (error) {

        // Exception text can carry secrets from a provider, so it is redacted.
        const message = redact(

            error instanceof Error
                ? error.message
                : String(error)
        );

        span.recordException({

            name: error instanceof Error ? error.name : "Error",

            message
        });

        span.setStatus({

            code: SpanStatusCode.ERROR,

            message
        });

        throw error;

    } finally {

        span.end();
    }
}
