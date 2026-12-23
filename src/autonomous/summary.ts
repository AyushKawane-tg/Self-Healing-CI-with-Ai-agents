import type { RunEvent } from "./run-log.js";
import type { ValidationReport } from "./validate-log.js";

// Event types that a reviewer needs to see to follow the run.
const TIMELINE_TYPES = [
    "run_start",
    "run_resume",
    "failure_detected",
    "repair_attempt",
    "retry_scheduled",
    "budget_exhausted",
    "validation",
    "file_modified",
    "human_intervention",
    "shutdown",
    "run_end"
];

export interface RunSummary {
    markdown: string;
    json: Record<string, unknown>;
}

function describeEvent(event: RunEvent): string {
    const d = event.data;
    const pick = (key: string): string => (d[key] === undefined || d[key] === null ? "" : String(d[key]));

    switch (event.type) {
        case "failure_detected":
            return `failure ${pick("fingerprint").slice(0, 12)} with ${pick("failedCount")} failing test(s)`;
        case "repair_attempt":
            return `repair attempt ${pick("attempt")}: ${pick("status")}`;
        case "retry_scheduled":
            return `retry after ${pick("delayMs")} ms: ${pick("reason")}`;
        case "budget_exhausted":
            return `budget reached: ${pick("kind")}`;
        case "validation":
            return `validation ${pick("status")} (tests before ${pick("passedBefore")} passed, after ${pick("passedAfter")} passed)`;
        case "file_modified":
            return `file modified: ${pick("path")}`;
        case "human_intervention":
            return `human intervention: ${pick("kind")}`;
        case "run_end":
            return `run ended: ${pick("reason")}`;
        default:
            return pick("reason") || event.type;
    }
}

export function buildRunSummary(events: readonly RunEvent[], report: ValidationReport): RunSummary {
    const m = report.metrics;
    const timeline = events.filter(event => TIMELINE_TYPES.includes(event.type));
    const verdict = report.meetsRequirement
        ? `The log is intact and shows ${report.wallClockHours.toFixed(2)} hours of wall-clock time with no gap longer than ${report.maxGapSeconds.toFixed(0)} s.`
        : "The log does not meet the requirement. See the checks below.";

    const lines: string[] = [
        `# Autonomous run ${m.runId}`,
        "",
        "Every figure below is computed from the event log in this folder. Nothing was entered by hand.",
        "",
        "## Verdict",
        "",
        verdict,
        "",
        `- Requirement met: ${report.meetsRequirement ? "yes" : "no"}`,
        `- Log integrity: ${report.integrityOk ? "passed" : "failed"}`,
        "",
        "## Timing (UTC)",
        "",
        "| Measure | Value |",
        "|---|---|",
        `| Started | ${m.startedAt ?? "n/a"} |`,
        `| Ended | ${m.endedAt ?? "n/a"} |`,
        `| Run end reason | ${m.endReason ?? "none recorded"} |`,
        `| Wall-clock duration | ${report.wallClockHours.toFixed(3)} h |`,
        `| Active processing | ${report.activeHours.toFixed(3)} h |`,
        `| Idle (not processing) | ${report.idleHours.toFixed(3)} h |`,
        `| Largest gap between events | ${report.maxGapSeconds.toFixed(0)} s |`,
        `| Segments (start and resume) | ${m.segments} |`,
        "",
        "## Activity",
        "",
        "| Measure | Count |",
        "|---|---|",
        `| Cycles | ${m.cycles} (idle: ${m.idleCycles}) |`,
        `| Failures detected | ${m.failuresDetected} |`,
        `| Agent decisions | ${m.agentDecisions} |`,
        `| Model requests | ${m.modelRequests} (${Object.entries(m.modelRequestsByKind).map(([k, v]) => `${k}: ${v}`).join(", ") || "none"}) |`,
        `| Tool calls | ${m.toolCalls} |`,
        `| Files modified | ${m.filesModified} |`,
        `| Repairs attempted | ${m.repairsAttempted} |`,
        `| Repairs awaiting approval | ${m.repairsSuccessful} |`,
        `| Repairs not usable | ${m.repairsUnsuccessful} |`,
        `| Test runs | ${m.testRuns} |`,
        `| Retry attempts | ${m.retryAttempts} |`,
        `| Budget limits reached | ${m.budgetExhausted} |`,
        `| Human interventions | ${m.humanInterventions} |`,
        "",
        "## Timeline",
        "",
        "| Time (UTC) | Seq | Event |",
        "|---|---|---|",
        ...timeline.map(event => `| ${event.ts} | ${event.seq} | ${describeEvent(event)} |`),
        "",
        "## Checks",
        "",
        "| Check | Result | Detail |",
        "|---|---|---|",
        ...report.checks.map(item => `| ${item.name} | ${item.passed ? "pass" : "fail"} | ${item.detail} |`),
        ""
    ];

    return {
        markdown: lines.join("\n"),
        json: {
            runId: m.runId,
            verdict: report.meetsRequirement ? "requirement_met" : "requirement_not_met",
            integrityOk: report.integrityOk,
            meetsRequirement: report.meetsRequirement,
            metrics: m,
            wallClockHours: report.wallClockHours,
            activeHours: report.activeHours,
            idleHours: report.idleHours,
            maxGapSeconds: report.maxGapSeconds,
            checks: report.checks,
            timeline: timeline.map(event => ({ ts: event.ts, seq: event.seq, type: event.type, text: describeEvent(event) }))
        }
    };
}