import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { acquireRunLock, RunLockError, releaseRunLock } from "../../../src/autonomous/run-lock.js";
import { readCheckpoint, writeCheckpoint, CheckpointError, type Checkpoint } from "../../../src/autonomous/checkpoint.js";
import { assertRunId, generateRunId, isValidRunId } from "../../../src/autonomous/run-id.js";
import { parseRunLog, RunLog, sanitizePaths } from "../../../src/autonomous/run-log.js";

const SECRET_NAME = "AUTONOMOUS_TEST_API_KEY";
const SECRET_VALUE = "sk-test-value-0123456789";

let dir = "";

before(() => {
    dir = mkdtempSync(join(tmpdir(), "autonomous-persist-"));
    process.env[SECRET_NAME] = SECRET_VALUE;
});

after(() => {
    delete process.env[SECRET_NAME];
    rmSync(dir, { recursive: true, force: true });
});

describe("run IDs", () => {

    it("formats a UTC timestamp and a random suffix", () => {
        const id = generateRunId(new Date("2026-12-23T12:47:56.123Z"), "1a2b3c4d");
        assert.equal(id, "run-20261223T124756Z-1a2b3c4d");
        assert.equal(isValidRunId(id), true);
    });

    it("rejects a random part that is not 8 lowercase hex characters", () => {
        assert.throws(() => generateRunId(new Date(), "XYZ"), RangeError);
    });

    it("refuses an ID that could escape the runs folder", () => {
        assert.throws(() => assertRunId("../secrets"), /Invalid run ID/);
        assert.throws(() => assertRunId("run-20261223T124756Z-1a2b3c4d/../x"), /Invalid run ID/);
    });
});

describe("persistent run log", () => {

    it("writes each event as one line with consecutive seq and UTC timestamps", () => {
        const path = join(dir, "run-a.jsonl");
        const instants = [Date.UTC(2026, 11, 23, 12, 0, 0), Date.UTC(2026, 11, 23, 12, 1, 0)];
        const log = new RunLog(path, "run-a", 0, () => instants.shift() ?? 0);

        log.append("run_start", { hours: 6 });
        log.append("cycle", { n: 1, outcome: "no_failure" });

        const lines = readFileSync(path, "utf8").trim().split("\n").map(line => JSON.parse(line) as { seq: number; ts: string; type: string });

        assert.deepEqual(lines.map(line => line.seq), [1, 2]);
        assert.deepEqual(lines.map(line => line.type), ["run_start", "cycle"]);
        assert.equal(lines[0]?.ts, "2026-12-23T12:00:00.000Z");
        assert.equal(lines[1]?.ts, "2026-12-23T12:01:00.000Z");
    });

    it("is on disk as soon as append returns, before any later write", () => {
        const path = join(dir, "run-durable.jsonl");
        const log = new RunLog(path, "run-durable", 0);

        log.append("run_start", { hours: 6 });

        assert.match(readFileSync(path, "utf8"), /"type":"run_start"/);
    });

    it("redacts a configured secret from every string, including nested data", () => {
        const path = join(dir, "run-redact.jsonl");
        const log = new RunLog(path, "run-redact", 0);

        log.append("model_request", { detail: `key was ${SECRET_VALUE}`, nested: { inner: [SECRET_VALUE] } });

        const text = readFileSync(path, "utf8");

        assert.equal(text.includes(SECRET_VALUE), false);
        assert.match(text, /\[REDACTED/);
    });

    it("continues the sequence after a restart", () => {
        const path = join(dir, "run-resume.jsonl");

        new RunLog(path, "run-resume", 0).append("run_start", {});

        const resumed = new RunLog(path, "run-resume", 1);

        assert.equal(resumed.append("run_resume", {}).seq, 2);
    });

    it("reports lines that are not valid JSON instead of skipping them", () => {
        const parsed = parseRunLog('{"seq":1}\nnot json\n\n{"seq":2}\n');

        assert.equal(parsed.events.length, 2);
        assert.deepEqual(parsed.malformedLines, [2]);
    });

    it("rejects a negative or fractional start sequence", () => {
        assert.throws(() => new RunLog(join(dir, "bad.jsonl"), "x", -1), RangeError);
        assert.throws(() => new RunLog(join(dir, "bad.jsonl"), "x", 1.5), RangeError);
    });
});

describe("checkpoint", () => {

    const sample: Checkpoint = {
        version: 1,
        runId: "run-20261223T120000Z-aaaaaaaa",
        originalStartMs: 1_000,
        lastSeq: 7,
        completedFingerprints: ["abc"],
        repairsStarted: 1,
        cycles: 3,
        activeMs: 1200,
        modelRequestTimesMs: [900],
        updatedAt: "2026-12-23T12:00:00.000Z"
    };

    it("round-trips through a write and read", () => {
        const path = join(dir, "cp.json");
        writeCheckpoint(path, sample);
        assert.deepEqual(readCheckpoint(path), sample);
    });

    it("returns null when no checkpoint exists", () => {
        assert.equal(readCheckpoint(join(dir, "missing.json")), null);
    });

    it("refuses a corrupt or incomplete checkpoint", () => {
        const path = join(dir, "corrupt.json");
        writeFileSync(path, "{not json");
        assert.throws(() => readCheckpoint(path), CheckpointError);

        writeFileSync(path, JSON.stringify({ version: 1, runId: 5 }));
        assert.throws(() => readCheckpoint(path), CheckpointError);
    });
});

describe("run lock", () => {

    it("refuses a second run while the first holder is alive", () => {
        const lock = join(dir, "lock-a.json");
        acquireRunLock(lock, 111, () => "t0", () => true);
        assert.throws(() => acquireRunLock(lock, 222, () => "t1", () => true), RunLockError);
        releaseRunLock(lock, 111);
    });

    it("replaces a stale lock whose process is gone", () => {
        const lock = join(dir, "lock-b.json");
        acquireRunLock(lock, 333, () => "t0", () => true);
        acquireRunLock(lock, 444, () => "t1", () => false);
        assert.match(readFileSync(lock, "utf8"), /"pid":444/);
        releaseRunLock(lock, 444);
    });

    it("releases only the lock it owns", () => {
        const lock = join(dir, "lock-c.json");
        acquireRunLock(lock, 555, () => "t0", () => true);
        releaseRunLock(lock, 999);
        assert.match(readFileSync(lock, "utf8"), /"pid":555/);
        releaseRunLock(lock, 555);
    });
});
describe("path sanitization", () => {

    it("replaces the workspace and home directories in text", () => {
        const text = "failed at C:\\Users\\Someone\\Projects\\repo\\src\\a.js under C:\\Users\\Someone";

        assert.equal(
            sanitizePaths(text, "C:\\Users\\Someone\\Projects\\repo", "C:\\Users\\Someone"),
            "failed at <workspace>\\src\\a.js under <home>"
        );
    });

    it("leaves text without those paths unchanged", () => {
        assert.equal(sanitizePaths("no paths here", "/work", "/home/u"), "no paths here");
    });

    it("never writes the workspace path into a log line", () => {
        const path = join(dir, "run-paths.jsonl");
        new RunLog(path, "run-paths", 0).append("repair_attempt", { reason: `error in ${process.cwd()}` });

        assert.equal(readFileSync(path, "utf8").includes(process.cwd()), false);
        assert.match(readFileSync(path, "utf8"), /<workspace>/);
    });
});