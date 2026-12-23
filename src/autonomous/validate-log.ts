import { redact } from "../utils/redact.util.js";

import { computeRunMetrics, type RunMetrics } from "./metrics.js";
import { parseRunLog, RUN_EVENT_TYPES, type RunEvent } from "./run-log.js";

// A gap longer than this means the process was not running, or the log was edited.
export const DEFAULT_MAX_GAP_MS = 3 * 60_000;

// Patterns that look like credentials. A run log must contain none of them.
const SECRET_PATTERNS: readonly RegExp[] = [
    /AIza[0-9A-Za-z_-]{30,}/,
    /sk-[A-Za-z0-9_-]{16,}/,
    /gh[pousr]_[0-9A-Za-z]{30,}/,
    /AKIA[0-9A-Z]{16}/,
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
    /Bearer [A-Za-z0-9._-]{16,}/,
    /[a-z][a-z+.-]*:\/\/[^\s"/:@]+:[^\s"/@]+@/
];

export interface ValidationCheck {
    name: string;
    passed: boolean;
    detail: string;
}

export interface ValidationOptions {
    // Name of the file the text came from. Its run ID must match the events.
    fileRunId: string;
    requiredHours: number;
    maxGapMs?: number;
    heartbeatMs: number;
}

export interface ValidationReport {
    runId: string;
    // Every check in checks[] except the requirement checks must pass for the log to be trusted.
    integrityOk: boolean;
    // True only when the log is trusted and it shows the required unattended window.
    meetsRequirement: boolean;
    requiredHours: number;
    wallClockHours: number;
    activeHours: number;
    idleHours: number;
    maxGapSeconds: number;
    heartbeats: number;
    endReason: string | null;
    checks: ValidationCheck[];
    metrics: RunMetrics;
}

const MS_PER_HOUR = 3_600_000;

function check(name: string, passed: boolean, detail: string): ValidationCheck {

    return { name, passed, detail };
}

export function validateRunLog(text: string, options: ValidationOptions): ValidationReport {
    const maxGapMs = options.maxGapMs ?? DEFAULT_MAX_GAP_MS;
    const parsed = parseRunLog(text);
    const events: RunEvent[] = parsed.events;
    const lines = text.split("\n").filter(line => line.trim() !== "");
    const checks: ValidationCheck[] = [];

    checks.push(check(
        "every line is valid JSON",
        parsed.malformedLines.length === 0,
        parsed.malformedLines.length === 0 ? `${lines.length} lines` : `malformed at lines ${parsed.malformedLines.join(", ")}`
    ));

    const badSchema = events.filter(event => event.v !== 1 || !(RUN_EVENT_TYPES as readonly string[]).includes(event.type));
    checks.push(check(
        "every event has schema v1 and a known type",
        badSchema.length === 0,
        badSchema.length === 0 ? "all known" : `${badSchema.length} events with an unknown type or version`
    ));

    const wrongRun = events.filter(event => event.runId !== options.fileRunId);
    checks.push(check(
        "every event carries the run ID of its file",
        wrongRun.length === 0,
        wrongRun.length === 0 ? options.fileRunId : `${wrongRun.length} events with another run ID`
    ));

    const badSeq = events.findIndex((event, index) => event.seq !== index + 1);
    checks.push(check(
        "sequence numbers are consecutive from 1",
        badSeq === -1,
        badSeq === -1 ? `${events.length} events` : `event ${badSeq + 1} has seq ${events[badSeq]?.seq}`
    ));

    let backwards = -1;
    const instants = events.map(event => Date.parse(event.ts));

    instants.forEach((instant, index) => {
        if (Number.isNaN(instant) || !events[index]?.ts.endsWith("Z")) {
            backwards = backwards === -1 ? index : backwards;
        } else if (index > 0 && instant < (instants[index - 1] ?? 0) && backwards === -1) {
            backwards = index;
        }
    });

    checks.push(check(
        "timestamps are UTC ISO 8601 and never go backwards",
        backwards === -1,
        backwards === -1 ? "in order" : `event ${backwards + 1} has an invalid or earlier timestamp`
    ));

    checks.push(check(
        "the log starts with run_start",
        events[0]?.type === "run_start",
        `first event is ${events[0]?.type ?? "missing"}`
    ));

    const secretLines = lines.filter(line => SECRET_PATTERNS.some(pattern => pattern.test(line)) || redact(line) !== line);
    checks.push(check(
        "no credential-like values in the log",
        secretLines.length === 0,
        secretLines.length === 0 ? "none found" : `${secretLines.length} lines look like credentials`
    ));

    const metrics = computeRunMetrics(events);
    const wallHours = metrics.wallClockMs / MS_PER_HOUR;
    const expectedHeartbeats = Math.floor(metrics.wallClockMs / options.heartbeatMs);
    const heartbeats = events.filter(event => event.type === "heartbeat").length;
    const heartbeatsOk = expectedHeartbeats < 2 || heartbeats >= Math.floor(expectedHeartbeats * 0.8);


    const integrityOk = checks.every(item => item.passed);

    const requirementChecks: ValidationCheck[] = [
        check(
            "heartbeats cover the wall-clock time",
            heartbeatsOk,
            `${heartbeats} heartbeats for ${expectedHeartbeats} expected`
        ),
        check(
            `wall-clock window is at least ${options.requiredHours} hours`,
            wallHours >= options.requiredHours,
            `${wallHours.toFixed(3)} hours`
        ),
        check(
            "run ended at its duration limit",
            metrics.endReason === "duration_reached",
            `end reason: ${metrics.endReason ?? "none (run did not end cleanly)"}`
        ),
        check(
            "no gap longer than the limit between events",
            metrics.maxGapMs <= maxGapMs,
            `largest gap ${(metrics.maxGapMs / 1000).toFixed(0)} s, limit ${(maxGapMs / 1000).toFixed(0)} s`
        )
    ];

    return {
        runId: options.fileRunId,
        integrityOk,
        meetsRequirement: integrityOk && requirementChecks.every(item => item.passed),
        requiredHours: options.requiredHours,
        wallClockHours: wallHours,
        activeHours: metrics.activeMs / MS_PER_HOUR,
        idleHours: metrics.idleMs / MS_PER_HOUR,
        maxGapSeconds: metrics.maxGapMs / 1000,
        heartbeats,
        endReason: metrics.endReason,
        checks: [...checks, ...requirementChecks],
        metrics
    };
}