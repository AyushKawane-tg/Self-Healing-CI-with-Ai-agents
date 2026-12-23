import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import { dirname } from "node:path";

import { homedir } from "node:os";
import { redact } from "../utils/redact.util.js";

export const RUN_EVENT_TYPES = [
    "run_start",
    "run_resume",
    "heartbeat",
    "cycle",
    "test_result",
    "failure_detected",
    "model_request",
    "tool_call",
    "file_modified",
    "validation",
    "repair_attempt",
    "retry_scheduled",
    "budget_exhausted",
    "human_intervention",
    "shutdown",
    "run_end"
] as const;

export type RunEventType = typeof RUN_EVENT_TYPES[number];

export type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject;

export interface JsonObject {
    [key: string]: JsonValue;
}

export interface RunEvent {
    v: 1;
    runId: string;
    // Consecutive from 1 within one run file. A gap or repeat means lines were lost or edited.
    seq: number;
    // UTC instant from the injected clock, in ISO 8601 with a trailing Z.
    ts: string;
    type: RunEventType;
    data: JsonObject;
}

// Local paths are replaced before a line is written, so committed logs do not reveal the
// machine layout. The workspace and home directory are the two that matter.
export function sanitizePaths(text: string, workspace: string, home: string): string {
    let out = text;
    for (const [from, to] of [[workspace, "<workspace>"], [home, "<home>"]] as const) {
        if (from.length > 0) {
            out = out.split(from).join(to);
            out = out.split(from.replace(/\\/g, "\\\\")).join(to);
        }
    }
    return out;
}

// Redacts every string leaf before serialization, so a secret cannot break the JSON
// encoding by containing a quote or backslash.
function redactDeep(value: JsonValue): JsonValue {
    if (typeof value === "string") {
        return sanitizePaths(redact(value), process.cwd(), homedir());
    }

    if (Array.isArray(value)) {
        return value.map(redactDeep);
    }

    if (value !== null && typeof value === "object") {
        const out: JsonObject = {};

        for (const [key, inner] of Object.entries(value)) {
            out[redact(key)] = redactDeep(inner);
        }

        return out;
    }

    return value;
}

// Appends one line per event and flushes it to disk before returning. A crash loses at
// most the event being written.
function appendDurably(path: string, text: string): void {
    const fd = openSync(path, "a");

    try {
        writeSync(fd, text);
        fsyncSync(fd);
    } finally {
        closeSync(fd);
    }
}

export class RunLog {
    private seq: number;

    constructor(
        private readonly path: string,
        private readonly runId: string,
        startSeq: number,
        private readonly clock: () => number = Date.now
    ) {
        if (!Number.isInteger(startSeq) || startSeq < 0) {
            throw new RangeError("startSeq must be a non-negative integer");
        }

        mkdirSync(dirname(path), { recursive: true });

        this.seq = startSeq;
    }

    get lastSeq(): number {

        return this.seq;
    }

    get filePath(): string {

        return this.path;
    }

    append(type: RunEventType, data: JsonObject): RunEvent {

        const seq = this.seq + 1;

        const event: RunEvent = {
            v: 1,
            runId: this.runId,
            seq,
            ts: new Date(this.clock()).toISOString(),
            type,
            data: redactDeep(data) as JsonObject
        };

        appendDurably(this.path, `${JSON.stringify(event)}\n`);

        this.seq = seq;

        return event;
    }
}

export interface ParsedRunLog {
    events: RunEvent[];
    // 1-based line numbers that are not valid JSON. The validator reports them.
    malformedLines: number[];
}

export function parseRunLog(text: string): ParsedRunLog {
    const events: RunEvent[] = [];
    const malformedLines: number[] = [];

    const lines = text.split("\n");

    lines.forEach((line, index) => {

        if (line.trim() === "") {

            return;
        }

        try {
            events.push(JSON.parse(line) as RunEvent);
        } catch {
            malformedLines.push(index + 1);
        }
    });

    return { events, malformedLines };
}

export function readRunLog(path: string): ParsedRunLog {

    return parseRunLog(readFileSync(path, "utf8"));
}