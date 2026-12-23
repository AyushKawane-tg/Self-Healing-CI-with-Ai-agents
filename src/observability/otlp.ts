import { stripTrailingSlashes } from "../utils/text.util.js";
import { trace } from "@opentelemetry/api";
import {
    OTLPTraceExporter
} from "@opentelemetry/exporter-trace-otlp-http";
import {
    BasicTracerProvider,
    BatchSpanProcessor,
    type SpanExporter
} from "@opentelemetry/sdk-trace-base";

export interface TracingHandle {
    provider: BasicTracerProvider;
    // Flushes queued spans and stops the exporter. Safe to call more than once.
    shutdown: () => Promise<void>;
}

export interface SetupTracingOptions {
    // Test seam: replaces the HTTP exporter. Production code leaves it unset.
    exporter?: SpanExporter;
    // Registers the provider as the global tracer provider. Default true.
    registerGlobal?: boolean;
    // Batch delay in ms. Tests lower it. Default is the SDK default.
    scheduledDelayMillis?: number;
}

const TRACES_PATH = "/v1/traces";

// OTLP_ENDPOINT is a collector base URL such as http://collector:4318. The
// traces path is appended unless the value already ends with it.
export function resolveTracesUrl(endpoint: string): string {
    const trimmed = stripTrailingSlashes(endpoint.trim());
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new Error("OTLP_ENDPOINT must be an http or https URL");
    }
    return trimmed.endsWith(TRACES_PATH) ? trimmed : `${trimmed}${TRACES_PATH}`;
}

// Returns null and registers nothing unless OTLP_ENDPOINT is set. When it is
// set, spans go through a BatchSpanProcessor to the OTLP HTTP exporter.
export function setupTracing(
    env: NodeJS.ProcessEnv,
    options: SetupTracingOptions = {}
): TracingHandle | null {
    const endpoint = env.OTLP_ENDPOINT;
    if (endpoint === undefined || endpoint.trim() === "") {
        return null;
    }
    const exporter = options.exporter ?? new OTLPTraceExporter({
        url: resolveTracesUrl(endpoint)
    });
    const provider = new BasicTracerProvider({
        spanProcessors: [
            new BatchSpanProcessor(exporter, {
                scheduledDelayMillis: options.scheduledDelayMillis
            })
        ]
    });
    if (options.registerGlobal ?? true) {
        trace.setGlobalTracerProvider(provider);
    }
    let stopped: Promise<void> | null = null;
    return {
        provider,
        shutdown: () => {
            stopped ??= provider.shutdown();
            return stopped;
        }
    };
}
