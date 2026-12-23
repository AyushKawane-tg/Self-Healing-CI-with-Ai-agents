import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseCliArgs } from "../../../src/autonomous/cli.js";
import { parseRunLog, type RunEventType, type JsonObject } from "../../../src/autonomous/run-log.js";
import { buildRunSummary } from "../../../src/autonomous/summary.js";
import { validateRunLog } from "../../../src/autonomous/validate-log.js";
import { computeRunMetrics } from "../../../src/autonomous/metrics.js";

// Test fixtures only. They are built in memory, never written to runs/, and never used as
// evidence of a real run.
const RUN_ID = "run-20261223T120000Z-aaaaaaaa";
const HOUR = 3_600_000;
const START = Date.UTC(2026, 11, 23, 12, 0, 0);

function fixture(events: Array<{ type: RunEventType; data?: JsonObject; atMs: number }>): string {
    const lines = events.map((event, index) => JSON.stringify({
        v: 1,
        runId: RUN_ID,
        seq: index + 1,
        ts: new Date(event.atMs).toISOString(),
        type: event.type,
        data: event.data ?? {}
    }));

    return `${lines.join("\n")}\n`;
}
// A log that covers the full window with heartbeats every 5 minutes and a clean end.
function fullWindow(hours: number, endReason = "duration_reached"): Array<{ type: RunEventType; data?: JsonObject; atMs: number }> {
    const events: Array<{ type: RunEventType; data?: JsonObject; atMs: number }> = [
        { type: "run_start", atMs: START }
    ];
    const steps = Math.round((hours * HOUR) / 60_000);

    for (let minute = 1; minute <= steps; minute += 1) {
        const at = START + minute * 60_000;

        events.push({ type: "cycle", data: { n: minute, outcome: "no_failure", activeMs: 200 }, atMs: at });

        if (minute % 5 === 0) {
            events.push({ type: "heartbeat", data: { elapsedMs: minute * 60_000, activeMs: minute * 200 }, atMs: at });
        }
    }

    events.push({ type: "run_end", data: { reason: endReason }, atMs: START + steps * 60_000 });

    return events;
}

const OPTIONS = { fileRunId: RUN_ID, requiredHours: 6, heartbeatMs: 300_000 };

describe("validateRunLog", () => {

    it("passes an intact log that covers the required window", () => {
        const report = validateRunLog(fixture(fullWindow(6)), OPTIONS);

        assert.equal(report.integrityOk, true);
        assert.equal(report.meetsRequirement, true);
        assert.ok(report.wallClockHours >= 6);
    });

    it("fails the requirement when the window is shorter than required", () => {
        const report = validateRunLog(fixture(fullWindow(1)), OPTIONS);

        assert.equal(report.integrityOk, true);
        assert.equal(report.meetsRequirement, false);
    });

    it("fails the requirement when the run did not end at its limit", () => {
        const report = validateRunLog(fixture(fullWindow(6, "signal")), OPTIONS);

        assert.equal(report.meetsRequirement, false);
        assert.equal(report.endReason, "signal");
    });

    it("fails the requirement when the log has no run_end (crash or kill)", () => {
        const events = fullWindow(6).filter(event => event.type !== "run_end");
        const report = validateRunLog(fixture(events), OPTIONS);

        assert.equal(report.meetsRequirement, false);
        assert.equal(report.endReason, null);
    });

    it("fails the requirement on a gap longer than the limit", () => {
        const events = fullWindow(6);
        const shifted = events.map(event => event.atMs > START + 2 * HOUR ? { ...event, atMs: event.atMs + HOUR } : event);
        const report = validateRunLog(fixture(shifted), OPTIONS);

        assert.equal(report.integrityOk, true);
        assert.equal(report.meetsRequirement, false, "an hour-long gap breaks continuity");
    });

    it("fails integrity when a sequence number is edited", () => {
        const text = fixture(fullWindow(1)).replace('"seq":3,', '"seq":9,');
        const report = validateRunLog(text, OPTIONS);

        assert.equal(report.integrityOk, false);
        assert.equal(report.checks.find(c => c.name === "sequence numbers are consecutive from 1")?.passed, false);
    });

    it("fails integrity when timestamps go backwards", () => {
        const events = fullWindow(1);
        const edited = events.map((event, index) => index === 5 ? { ...event, atMs: START - 1000 } : event);
        const report = validateRunLog(fixture(edited), OPTIONS);

        assert.equal(report.integrityOk, false);
    });

    it("fails integrity when a line is not valid JSON", () => {
        const report = validateRunLog(`${fixture(fullWindow(1))}{broken\n`, OPTIONS);

        assert.equal(report.integrityOk, false);
    });

    it("fails integrity when a credential-like value is in the log", () => {
        const events = fullWindow(1);
        events.push({ type: "model_request", data: { kind: "diagnosis", detail: "AIzaSyD0000000000000000000000000000000" }, atMs: START + 61_000 });
        const report = validateRunLog(fixture(events), OPTIONS);

        assert.equal(report.integrityOk, false);
    });

    it("fails integrity when the run ID does not match the file name", () => {
        const report = validateRunLog(fixture(fullWindow(1)), { ...OPTIONS, fileRunId: "run-20261223T120000Z-bbbbbbbb" });

        assert.equal(report.integrityOk, false);
    });
});

describe("parseRunLog", () => {

    it("reads one event per line and reports malformed lines by number", () => {
        const parsed = parseRunLog('{"seq":1}\nbad\n');

        assert.equal(parsed.events.length, 1);
        assert.deepEqual(parsed.malformedLines, [2]);
    });
});

describe("buildRunSummary", () => {

    it("states the verdict and lists the checks, using only logged events", () => {
        const text = fixture(fullWindow(6));
        const report = validateRunLog(text, OPTIONS);
        const events = parseRunLog(text).events;
        const summary = buildRunSummary(events, report);

        assert.match(summary.markdown, /Requirement met: yes/);
        assert.match(summary.markdown, /## Timeline/);
        assert.match(summary.markdown, /## Checks/);
        assert.equal(summary.json.meetsRequirement, true);
        assert.equal(computeRunMetrics(events).cycles, report.metrics.cycles);
    });
});

describe("parseCliArgs", () => {

    it("reads command, value options and flags", () => {
        const args = parseCliArgs(["start", "--hours", "6", "--require-window", "--cycle-seconds", "60"]);

        assert.equal(args.command, "start");
        assert.equal(args.values.get("hours"), "6");
        assert.equal(args.values.get("cycle-seconds"), "60");
        assert.equal(args.flags.has("require-window"), true);
    });

    it("rejects an unknown option and a value option without a value", () => {
        assert.throws(() => parseCliArgs(["start", "--surprise"]), /Unknown option/);
        assert.throws(() => parseCliArgs(["start", "--hours"]), /needs a value/);
        assert.throws(() => parseCliArgs(["start", "stray"]), /Unexpected argument/);
    });
});