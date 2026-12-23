import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { loadRetryConfig } from "../config/retry.config.js";
import { redact } from "../utils/redact.util.js";

import { readCheckpoint, writeCheckpoint, CheckpointError } from "./checkpoint.js";
import { acquireRunLock, defaultIsAlive, releaseRunLock, RunLockError } from "./run-lock.js";
import { assertRunId, generateRunId, isValidRunId } from "./run-id.js";
import { parseRunLog, RunLog, readRunLog, type RunEvent } from "./run-log.js";
import { RunState, runAutonomous, type RunnerDeps, type RunnerOptions } from "./runner.js";
import { buildRunSummary } from "./summary.js";
import { validateRunLog, type ValidationReport } from "./validate-log.js";
import {
    createRepairJobRunner,
    createSleep,
    DEMO_ROOT,
    newJobId,
    REPOSITORY_NAME,
    readFingerprintFiles,
    runBaselineTests
} from "./wiring.js";

export const USAGE = `Usage: npm run auto:<command> -- [options]

Commands:
  start      Run the autonomous repair agent for a fixed window (default 6 hours).
  status     Show whether a run is active, and its progress so far.
  summary    Write runs/<run-id>.summary.md and .json from the event log.
  validate   Check the event log. Exit 1 if the log is not intact.

Options:
  --hours <n>              Window length for start. Default 6.
  --cycle-seconds <n>      Poll interval between checks. Default 60.
  --heartbeat-seconds <n>  Heartbeat interval. Default 300.
  --max-model-per-hour <n> Model requests allowed per rolling hour. Default 20.
  --max-repairs <n>        Repair jobs allowed per run. Default 5.
  --resume <run-id>        Continue a run from its checkpoint after a crash or stop.
  --run <run-id>           Run to inspect. Default: the most recent run.
  --required-hours <n>     Window that validate and summary check for. Default 6.
  --max-gap-seconds <n>    Longest allowed gap between events. Default 180.
  --require-window         validate: exit 1 unless the run shows the required window.
  --runs-dir <path>        Folder for logs. Default: runs.
`;

export interface CliArgs {
    command: string | undefined;
    values: Map<string, string>;
    flags: Set<string>;
}

const VALUE_OPTIONS = new Set([
    "hours", "cycle-seconds", "heartbeat-seconds", "max-model-per-hour", "max-repairs",
    "resume", "run", "required-hours", "max-gap-seconds", "runs-dir"
]);

export function parseCliArgs(argv: readonly string[]): CliArgs {
    const [command, ...rest] = argv;
    const values = new Map<string, string>();
    const flags = new Set<string>();

    for (let i = 0; i < rest.length; i += 1) {
        const token = rest[i] ?? "";

        if (!token.startsWith("--")) {
            throw new Error(`Unexpected argument: ${token.slice(0, 40)}`);
        }

        const name = token.slice(2);

        if (VALUE_OPTIONS.has(name)) {
            const value = rest[i + 1];

            if (value === undefined || value.startsWith("--")) {
                throw new Error(`--${name} needs a value`);
            }

            values.set(name, value);
            i += 1;
        } else if (name === "require-window" || name === "help") {
            flags.add(name);
        } else {
            throw new Error(`Unknown option: --${name}`);
        }
    }

    return { command, values, flags };
}

function numberOption(args: CliArgs, name: string, fallback: number, min: number, max: number): number {
    const raw = args.values.get(name);

    if (raw === undefined) {

        return fallback;
    }

    const value = Number(raw);

    if (!Number.isFinite(value) || value < min || value > max) {
        throw new Error(`--${name} must be a number from ${min} to ${max}`);
    }

    return value;
}

// Run IDs sort by start time, so the newest log has the largest name.
function latestRunId(runsDir: string): string | null {

    if (!existsSync(runsDir)) {

        return null;
    }

    const ids = readdirSync(runsDir)
        .filter(name => name.endsWith(".jsonl"))
        .map(name => name.slice(0, -".jsonl".length))
        .filter(isValidRunId)
        .sort();

    return ids.length === 0 ? null : (ids[ids.length - 1] ?? null);
}

function resolveRunId(args: CliArgs, runsDir: string): string {
    const requested = args.values.get("run");

    if (requested !== undefined) {

        return assertRunId(requested);
    }

    const latest = latestRunId(runsDir);

    if (latest === null) {
        throw new Error(`No runs found in ${runsDir}`);
    }

    return latest;
}

function paths(runsDir: string, runId: string) {

    return {
        log: join(runsDir, `${runId}.jsonl`),
        checkpoint: join(runsDir, `${runId}.checkpoint.json`),
        summaryMd: join(runsDir, `${runId}.summary.md`),
        summaryJson: join(runsDir, `${runId}.summary.json`),
        lock: join(runsDir, ".lock")
    };
}

function maxSeqInFile(logPath: string): number {

    if (!existsSync(logPath)) {

        return 0;
    }

    return parseRunLog(readFileSync(logPath, "utf8")).events.reduce((max, event) => Math.max(max, event.seq), 0);
}

export function writeSummaryFiles(runsDir: string, runId: string, requiredHours: number, maxGapMs: number, heartbeatMs: number): ValidationReport {
    const p = paths(runsDir, runId);
    const parsed = readRunLog(p.log);
    const report = validateRunLog(readFileSync(p.log, "utf8"), { fileRunId: runId, requiredHours, maxGapMs, heartbeatMs });
    const summary = buildRunSummary(parsed.events, report);

    writeFileSync(p.summaryMd, summary.markdown, "utf8");
    writeFileSync(p.summaryJson, `${JSON.stringify(summary.json, null, 2)}\n`, "utf8");

    return report;
}

async function start(args: CliArgs, runsDir: string): Promise<number> {
    const hours = numberOption(args, "hours", 6, 0.01, 48);
    const cycleSeconds = numberOption(args, "cycle-seconds", 60, 5, 3600);
    const heartbeatSeconds = numberOption(args, "heartbeat-seconds", 300, 10, 3600);
    const maxModelPerHour = numberOption(args, "max-model-per-hour", 20, 1, 1000);
    const maxRepairs = numberOption(args, "max-repairs", 5, 0, 100);
    const retry = loadRetryConfig();

    mkdirSync(runsDir, { recursive: true });

    const lockPath = paths(runsDir, "x").lock;

    try {
        acquireRunLock(lockPath, process.pid);
    } catch (error) {
        if (error instanceof RunLockError) {
            console.error(error.message);

            return 1;
        }

        throw error;
    }

    const controller = new AbortController();
    let runId = "";
    let fresh = true;
    let log: RunLog | null = null;

    const onSignal = (signal: NodeJS.Signals): void => {
        if (controller.signal.aborted) {

            return;
        }

        log?.append("human_intervention", { kind: "stop_signal", signal });
        controller.abort();
        console.error(`Received ${signal}. Finishing the current step, then stopping.`);
    };

    process.on("SIGINT", onSignal);
    process.on("SIGTERM", onSignal);

    try {
        const resumeId = args.values.get("resume");

        let state: RunState;
        let startSeq = 0;

        if (resumeId === undefined) {
            runId = generateRunId(new Date(), randomBytes(4).toString("hex"));
            state = new RunState(runId, Date.now(), maxModelPerHour);
        } else {
            runId = assertRunId(resumeId);
            fresh = false;

            const p = paths(runsDir, runId);
            const checkpoint = readCheckpoint(p.checkpoint);

            if (checkpoint === null) {
                throw new CheckpointError(`No checkpoint for ${runId}. Start a new run instead.`);
            }

            startSeq = Math.max(checkpoint.lastSeq, maxSeqInFile(p.log));
            state = new RunState(runId, checkpoint.originalStartMs, maxModelPerHour, checkpoint);
        }

        const p = paths(runsDir, runId);
        log = new RunLog(p.log, runId, startSeq);

        const deps: RunnerDeps = {
            log,
            clock: Date.now,
            sleep: createSleep(),
            random: Math.random,
            runBaseline: runBaselineTests,
            fingerprintFiles: readFingerprintFiles,
            runRepairJob: createRepairJobRunner(retry, log, state, Date.now),
            newJobId,
            saveCheckpoint: checkpoint => writeCheckpoint(p.checkpoint, checkpoint)
        };

        const options: RunnerOptions = {
            durationMs: hours * 3_600_000,
            cycleMs: cycleSeconds * 1000,
            heartbeatMs: heartbeatSeconds * 1000,
            maxRepairsPerRun: maxRepairs,
            retry,
            repository: REPOSITORY_NAME
        };

        console.log(`Run ${runId} ${fresh ? "started" : "resumed"} at ${new Date().toISOString()} (window ${hours} h, repository ${DEMO_ROOT}).`);

        const end = await runAutonomous(options, deps, state, controller.signal, fresh);

        console.log(`Run ${runId} ended (${end.reason}) after ${end.cycles} cycles and ${end.repairsStarted} repair jobs.`);

        const requiredHours = numberOption(args, "required-hours", 6, 0.01, 48);
        const report = writeSummaryFiles(runsDir, runId, requiredHours, 180_000, heartbeatSeconds * 1000);

        console.log(`Summary written. Requirement met: ${report.meetsRequirement ? "yes" : "no"}.`);

        return 0;
    } finally {
        process.off("SIGINT", onSignal);
        process.off("SIGTERM", onSignal);
        releaseRunLock(lockPath, process.pid);
    }
}

function status(args: CliArgs, runsDir: string): number {
    const lockPath = paths(runsDir, "x").lock;
    const holder = existsSync(lockPath) ? JSON.parse(readFileSync(lockPath, "utf8")) as { pid: number } : null;
    const active = holder !== null && defaultIsAlive(holder.pid);

    console.log(`Process: ${active ? `running (pid ${holder?.pid})` : "not running"}`);

    const runId = resolveRunId(args, runsDir);
    const p = paths(runsDir, runId);
    const parsed = readRunLog(p.log);
    const report = validateRunLog(readFileSync(p.log, "utf8"), { fileRunId: runId, requiredHours: 0, heartbeatMs: 300_000 });
    const last: RunEvent | undefined = parsed.events[parsed.events.length - 1];
    const ageSeconds = last === undefined ? null : Math.round((Date.now() - Date.parse(last.ts)) / 1000);

    console.log(`Run: ${runId}`);
    console.log(`Events: ${parsed.events.length}`);
    console.log(`Last event: ${last?.type ?? "none"} at ${last?.ts ?? "n/a"} (${ageSeconds ?? "n/a"} s ago)`);
    console.log(`Ended: ${report.endReason ?? "no (still running or interrupted)"}`);
    console.log(`Wall clock: ${report.wallClockHours.toFixed(3)} h, active ${report.activeHours.toFixed(3)} h, idle ${report.idleHours.toFixed(3)} h`);
    console.log(`Cycles: ${report.metrics.cycles}, failures detected: ${report.metrics.failuresDetected}, repairs awaiting approval: ${report.metrics.repairsSuccessful}`);

    if (active && ageSeconds !== null && ageSeconds > 600) {
        console.log("Warning: no event for more than 10 minutes while the process is marked running.");
    }

    return 0;
}

function summary(args: CliArgs, runsDir: string): number {
    const runId = resolveRunId(args, runsDir);
    const requiredHours = numberOption(args, "required-hours", 6, 0.01, 48);
    const maxGapMs = numberOption(args, "max-gap-seconds", 180, 5, 86_400) * 1000;
    const heartbeatMs = 300_000;
    const report = writeSummaryFiles(runsDir, runId, requiredHours, maxGapMs, heartbeatMs);

    console.log(`Wrote ${paths(runsDir, runId).summaryMd}`);
    console.log(`Integrity: ${report.integrityOk ? "passed" : "failed"}. Requirement met: ${report.meetsRequirement ? "yes" : "no"}.`);

    return 0;
}

function validate(args: CliArgs, runsDir: string): number {
    const runId = resolveRunId(args, runsDir);
    const requiredHours = numberOption(args, "required-hours", 6, 0.01, 48);
    const maxGapMs = numberOption(args, "max-gap-seconds", 180, 5, 86_400) * 1000;
    const heartbeatMs = numberOption(args, "heartbeat-seconds", 300, 10, 3600) * 1000;
    const text = readFileSync(paths(runsDir, runId).log, "utf8");
    const report = validateRunLog(text, { fileRunId: runId, requiredHours, maxGapMs, heartbeatMs });

    for (const item of report.checks) {
        console.log(`${item.passed ? "PASS" : "FAIL"}  ${item.name}: ${item.detail}`);
    }

    console.log(`Log integrity: ${report.integrityOk ? "passed" : "FAILED"}`);
    console.log(`Requirement (${requiredHours} h unattended): ${report.meetsRequirement ? "met" : "not met"}`);

    if (!report.integrityOk) {
        return 1;
    }

    return args.flags.has("require-window") && !report.meetsRequirement ? 1 : 0;
}

export async function main(argv: readonly string[]): Promise<number> {
    let args: CliArgs;

    try {
        args = parseCliArgs(argv);
    } catch (error) {
        console.error(redact(error instanceof Error ? error.message : String(error)));
        console.error("Run with --help for usage.");

        return 2;
    }

    if (args.command === undefined || args.command === "--help" || args.flags.has("help")) {
        process.stdout.write(USAGE);

        return 0;
    }

    const runsDir = resolve(process.cwd(), args.values.get("runs-dir") ?? "runs");

    try {
        switch (args.command) {
            case "start":
                return await start(args, runsDir);
            case "status":
                return status(args, runsDir);
            case "summary":
                return summary(args, runsDir);
            case "validate":
                return validate(args, runsDir);
            default:
                console.error(`Unknown command: ${args.command}`);

                return 2;
        }
    } catch (error) {
        console.error(redact(error instanceof Error ? error.message : String(error)));

        return 1;
    }
}

const isEntry = process.argv[1] !== undefined && resolve(process.argv[1]).endsWith("cli.ts");

if (isEntry) {
    main(process.argv.slice(2)).then(code => {
        process.exitCode = code;
    }, (error: unknown) => {
        console.error(redact(error instanceof Error ? error.message : String(error)));
        process.exitCode = 1;
    });
}