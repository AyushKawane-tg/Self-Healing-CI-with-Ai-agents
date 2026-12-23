import type { RunEvent, RunEventType } from "./run-log.js";

// Every figure below is computed from the event log. The log is the only source, so the
// summary cannot disagree with the evidence.
export interface RunMetrics {
    runId: string;
    startedAt: string | null;
    endedAt: string | null;
    // Last event minus first event. Includes idle time and any gap between segments.
    wallClockMs: number;
    // Time spent inside work cycles (baseline tests, diagnosis, repair, validation).
    activeMs: number;
    // Wall-clock time that was not active work.
    idleMs: number;
    // Largest gap between consecutive events. A long gap means the process was not running.
    maxGapMs: number;
    segments: number;
    endReason: string | null;
    cycles: number;
    idleCycles: number;
    failuresDetected: number;
    modelRequests: number;
    toolCalls: number;
    filesModified: number;
    repairsAttempted: number;
    repairsSuccessful: number;
    repairsUnsuccessful: number;
    testRuns: number;
    retryAttempts: number;
    budgetExhausted: number;
    humanInterventions: number;
    agentDecisions: number;
    modelRequestsByKind: Record<string, number>;
}

// Events that record a decision the agent made, not just an observation.
const DECISION_TYPES: readonly RunEventType[] = [
    "failure_detected",
    "repair_attempt",
    "retry_scheduled",
    "budget_exhausted"
];

function parseMs(ts: string): number {
    const value = Date.parse(ts);

    if (Number.isNaN(value)) {
        throw new Error(`Event has an invalid timestamp: ${ts}`);
    }

    return value;
}

function asString(value: unknown): string | null {

    return typeof value === "string" ? value : null;
}

function asNumber(value: unknown): number {

    return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function computeRunMetrics(events: readonly RunEvent[]): RunMetrics {
    const ordered = [...events].sort((a, b) => a.seq - b.seq);
    const first = ordered[0];
    const last = ordered[ordered.length - 1];

    const count = (type: RunEventType): number => ordered.filter(event => event.type === type).length;

    let maxGapMs = 0;

    for (let i = 1; i < ordered.length; i += 1) {
        const previous = ordered[i - 1];
        const current = ordered[i];

        if (previous !== undefined && current !== undefined) {
            maxGapMs = Math.max(maxGapMs, parseMs(current.ts) - parseMs(previous.ts));
        }
    }

    const cycles = ordered.filter(event => event.type === "cycle");
    const activeMs = cycles.reduce((sum, event) => sum + asNumber(event.data.activeMs), 0);

    const wallClockMs = first !== undefined && last !== undefined
        ? parseMs(last.ts) - parseMs(first.ts)
        : 0;

    const files = new Set<string>();

    for (const event of ordered) {
        if (event.type === "file_modified") {
            const path = asString(event.data.path);

            if (path !== null) {
                files.add(path);
            }
        }
    }

    const repairs = ordered.filter(event => event.type === "repair_attempt");
    const successful = repairs.filter(event => event.data.status === "awaiting_human_approval").length;

    const byKind: Record<string, number> = {};

    for (const event of ordered) {
        if (event.type === "model_request") {
            const kind = asString(event.data.kind) ?? "unknown";

            byKind[kind] = (byKind[kind] ?? 0) + 1;
        }
    }

    const endEvent = ordered.filter(event => event.type === "run_end").pop();

    return {
        runId: last?.runId ?? "",
        startedAt: first?.ts ?? null,
        endedAt: last?.ts ?? null,
        wallClockMs,
        activeMs,
        idleMs: Math.max(0, wallClockMs - activeMs),
        maxGapMs,
        segments: count("run_start") + count("run_resume"),
        endReason: endEvent === undefined ? null : asString(endEvent.data.reason),
        cycles: cycles.length,
        idleCycles: cycles.filter(event => event.data.outcome === "no_failure" || event.data.outcome === "already_handled").length,
        failuresDetected: count("failure_detected"),
        modelRequests: count("model_request"),
        toolCalls: count("tool_call"),
        filesModified: files.size,
        repairsAttempted: repairs.length,
        repairsSuccessful: successful,
        repairsUnsuccessful: repairs.length - successful,
        testRuns: count("test_result"),
        retryAttempts: count("retry_scheduled"),
        budgetExhausted: count("budget_exhausted"),
        humanInterventions: count("human_intervention"),
        agentDecisions: ordered.filter(event => DECISION_TYPES.includes(event.type)).length,
        modelRequestsByKind: byKind
    };
}