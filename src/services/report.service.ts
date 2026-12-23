import {
    mkdir,
    mkdtemp,
    readFile,
    rm,
    writeFile
} from "node:fs/promises";

import { tmpdir } from "node:os";

import {
    dirname,
    join,
    resolve
} from "node:path";

import type {
    Diagnosis
} from "../types/diagnosis.types.js";

import type {
    FailureContext
} from "../types/failure-context.types.js";

import type {
    PatchResult
} from "../types/patch.types.js";

import type {
    RepairProposal
} from "../types/repair.types.js";

import type {
    RepairReport,
    ReportModelUsage,
    ReportTestRun
} from "../types/report.types.js";

import type {
    AttemptRecord
} from "../types/retry.types.js";

import type {
    TestResult
} from "../types/test-result.types.js";

import type {
    ValidationResult
} from "../types/validation.types.js";

import type {
    Workspace
} from "../types/workspace.types.js";

import {
    resolveSafeFile,
    resolveSafePath
} from "../utils/path.util.js";

import {
    runBounded
} from "../utils/process.util.js";

import {
    summarizeAttempts
} from "../observability/metrics.js";

import {
    boundLog,
    redact
} from "../utils/redact.util.js";

export const DEFAULT_REPORTS_ROOT = resolve(
    process.cwd(),
    "reports"
);

const JOB_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

const GIT_TIMEOUT_MS = 15000;

const LOG_HEAD_CHARS = 4000;

const LOG_TAIL_CHARS = 2000;

const MODEL_USAGE_REASON =
    "The Omega diagnosis run reported no token usage and the Tirion CLI output has no usage source, so none is recorded.";

export interface UnifiedDiffResult {

    diff: string | null;

    error: string | null;
}

// Runs git diff --no-index on two temporary files. Exit code 1 means the
// files differ, which is the normal result here. The diff headers are rewritten
// to show the repository path.
export async function unifiedDiff(

    original: string,

    updated: string,

    path: string,

    gitCommand = "git"

): Promise<UnifiedDiffResult> {

    const root = await mkdtemp(

        join(tmpdir(), "cicd-diff-")
    );

    try {

        const originalPath = resolveSafePath(root, `a/${path}`);

        const updatedPath = resolveSafePath(root, `b/${path}`);

        await mkdir(dirname(originalPath), { recursive: true });

        await mkdir(dirname(updatedPath), { recursive: true });

        await writeFile(originalPath, original, "utf8");

        await writeFile(updatedPath, updated, "utf8");

        const run = await runBounded(

            gitCommand,

            [
                "diff",
                "--no-index",
                "--no-color",
                "--no-ext-diff",
                "--unified=3",
                "--src-prefix=a/",
                "--dst-prefix=b/",
                "--",
                `a/${path}`,
                `b/${path}`
            ],

            {
                cwd: root,

                timeoutMs: GIT_TIMEOUT_MS
            }
        );

        if (run.error !== null) {

            return {
                diff: null,
                error: `git unavailable: ${run.error}`
            };
        }

        if (run.timedOut) {

            return {
                diff: null,
                error: "git diff timed out"
            };
        }

        if (run.exitCode !== 0 && run.exitCode !== 1) {

            return {
                diff: null,
                error: `git diff exited with ${run.exitCode}: ${run.stderr.trim()}`
            };
        }

        const diff = run.stdout

            .split(`a/a/${path}`).join(`a/${path}`)

            .split(`b/b/${path}`).join(`b/${path}`);

        return {
            diff,
            error: null
        };

    } catch (error) {

        return {
            diff: null,
            error: error instanceof Error
                ? error.message
                : String(error)
        };

    } finally {

        await rm(root, {
            recursive: true,
            force: true
        });
    }
}

function summarizeRun(result: TestResult): ReportTestRun {

    return {

        status: result.status,

        totalTests: result.totalTests,

        passedTests: result.passedTests,

        failedTests: result.failedTests,

        skippedTests: result.skippedTests,

        cancelledTests: result.cancelledTests
    };
}

// Redacts every string in the report, including file contents inside the diff.
function redactStrings<T>(value: T): T {

    if (typeof value === "string") {

        return redact(value) as T;
    }

    if (Array.isArray(value)) {

        return value.map(item => redactStrings(item)) as T;
    }

    if (value !== null && typeof value === "object") {

        return Object.fromEntries(

            Object.entries(value).map(([key, item]) => [

                key,

                redactStrings(item)
            ])

        ) as T;
    }

    return value;
}

export interface BuildReportInput {

    jobId: string;

    repository: string;

    context: FailureContext;

    diagnosis: Diagnosis;

    attempts: AttemptRecord[];

    proposal: RepairProposal;

    patch: PatchResult;

    validation: ValidationResult;

    // The workspace that holds the validated files. It must still exist.
    workspace: Workspace;

    durationMs: number;

    modelUsage?: ReportModelUsage | null;

    gitCommand?: string;
}

export async function buildReport(

    input: BuildReportInput

): Promise<RepairReport> {

    const {

        context,

        diagnosis,

        proposal,

        patch,

        validation,

        workspace
    } = input;

    if (
        validation.after === null ||
        validation.comparison === null
    ) {
        throw new Error(
            "A validated report needs after-run metrics"
        );
    }

    const diffs: string[] = [];

    let diffError: string | null = null;

    for (const change of proposal.changes) {

        const original = context.sourceFiles.find(

            file => file.path === change.path
        );

        if (!original) {

            throw new Error(
                `No baseline source for ${change.path}`
            );
        }

        const updated = await readFile(

            await resolveSafeFile(
                workspace.workspacePath,
                change.path
            ),

            "utf8"
        );

        const result = await unifiedDiff(

            original.content,

            updated,

            change.path,

            input.gitCommand
        );

        if (result.diff === null) {

            diffError = diffError ??

                (result.error ?? "unknown diff error");

        } else {

            diffs.push(result.diff);
        }
    }

    const unified = diffError === null

        ? diffs.join("")

        : null;

    const report: RepairReport = {

        schemaVersion: 1,

        jobId: input.jobId,

        repository: input.repository,

        generatedAt: new Date().toISOString(),

        finalStatus: unified === null
            ? "validated_diff_unavailable"
            : "validated",

        requiresHumanApproval: true,

        failure: {

            failureId: context.failureId,

            category: context.category,

            failedTests: context.failedTests
        },

        logs: {

            stdout: boundLog(

                redact(context.logs.stdout),

                LOG_HEAD_CHARS,

                LOG_TAIL_CHARS
            ),

            stderr: boundLog(

                redact(context.logs.stderr),

                LOG_HEAD_CHARS,

                LOG_TAIL_CHARS
            )
        },

        diagnosis: {

            category: diagnosis.category,

            summary: diagnosis.summary,

            rootCause: diagnosis.rootCause,

            riskLevel: diagnosis.riskLevel,

            confidence: diagnosis.confidence
        },

        affected: {

            files: diagnosis.affectedFiles,

            functions: diagnosis.affectedFunctions
        },

        proposal: {

            repairId: proposal.repairId,

            summary: proposal.summary,

            changes: patch.appliedChanges.map(applied => ({

                path: applied.path,

                originalHash: applied.originalHash,

                updatedHash: applied.updatedHash,

                explanation: proposal.changes.find(

                    change => change.path === applied.path
                )?.explanation ?? ""
            }))
        },

        diff: {

            unified,

            error: diffError
        },

        attempts: input.attempts,

        metrics: summarizeAttempts(

            input.attempts,

            input.durationMs
        ),

        testMetrics: {

            before: summarizeRun(validation.before),

            after: summarizeRun(validation.after),

            comparison: validation.comparison
        },

        validationChecks: validation.checks,

        durationMs: input.durationMs,

        modelUsage: input.modelUsage ?? null,

        modelUsageReason: input.modelUsage ? null : MODEL_USAGE_REASON,

        qualityGates: null
    };

    return redactStrings(report);
}

function cell(text: string): string {

    return text
        .replace(/\|/g, "\\|")
        .replace(/\r?\n/g, " ");
}

// Picks a fence longer than any backtick run in the text.
function fence(text: string, language: string): string[] {

    const longest = Math.max(

        2,

        ...(text.match(/`+/g) ?? []).map(run => run.length)
    );

    const marker = "`".repeat(longest + 1);

    return [`${marker}${language}`, text, marker];
}

export function renderMarkdown(report: RepairReport): string {

    const lines: string[] = [];

    lines.push(

        `# Repair report: ${report.jobId}`,

        "",

        `- Repository: ${report.repository}`,

        `- Final status: ${report.finalStatus}`,

        `- Requires human approval: ${report.requiresHumanApproval ? "yes" : "no"}`,

        `- Generated at: ${report.generatedAt}`,

        `- Duration: ${report.durationMs} ms`,

        ""
    );

    lines.push(

        "## Failure",

        "",

        `- Failure ID: ${report.failure.failureId}`,

        `- Category: ${report.failure.category}`,

        ""
    );

    if (report.failure.failedTests.length === 0) {

        lines.push("No failed tests were recorded.", "");

    } else {

        for (const test of report.failure.failedTests) {

            const location = test.file === null

                ? ""

                : ` (${test.file}${test.line === null ? "" : `:${test.line}`})`;

            lines.push(`- ${test.name}${location}`);
        }

        lines.push("");
    }

    lines.push(

        "## Diagnosis",

        "",

        `- Category: ${report.diagnosis.category}`,

        `- Risk: ${report.diagnosis.riskLevel}`,

        `- Confidence: ${report.diagnosis.confidence}`,

        "",

        `Summary: ${report.diagnosis.summary}`,

        "",

        `Root cause: ${report.diagnosis.rootCause}`,

        "",

        "## Affected files and functions",

        ""
    );

    for (const file of report.affected.files) {

        lines.push(`- File: ${file}`);
    }

    for (const fn of report.affected.functions) {

        lines.push(`- Function: ${fn}`);
    }

    lines.push(

        "",

        "## Proposed changes",

        "",

        `${report.proposal.summary}`,

        "",

        "| Path | Original hash | Updated hash | Explanation |",

        "| --- | --- | --- | --- |"
    );

    for (const change of report.proposal.changes) {

        lines.push(

            `| ${cell(change.path)} | ${change.originalHash} | ${change.updatedHash} | ${cell(change.explanation)} |`
        );
    }

    lines.push("", "## Unified diff", "");

    if (report.diff.unified === null) {

        lines.push(

            `Unavailable: ${report.diff.error ?? "unknown error"}`
        );

    } else if (report.diff.unified.trim() === "") {

        lines.push("No differences.");

    } else {

        lines.push(...fence(report.diff.unified, "diff"));
    }

    lines.push(

        "",

        "## Attempt history",

        "",

        "| # | Status | Repair ID | Validation | Duration (ms) | Reason |",

        "| --- | --- | --- | --- | --- | --- |"
    );

    for (const attempt of report.attempts) {

        lines.push(

            `| ${attempt.attempt} | ${attempt.status} | ${attempt.repairId ?? "-"} | ${attempt.validationStatus ?? "-"} | ${attempt.durationMs} | ${cell(attempt.failureReason ?? "-")} |`
        );
    }

    const runs = [

        ["Before", report.testMetrics.before],

        ["After", report.testMetrics.after]
    ] as const;

    lines.push(

        "",

        "## Test metrics",

        "",

        "| Run | Status | Total | Passed | Failed | Skipped | Cancelled |",

        "| --- | --- | --- | --- | --- | --- | --- |"
    );

    for (const [label, run] of runs) {

        lines.push(

            `| ${label} | ${run.status} | ${run.totalTests ?? "-"} | ${run.passedTests ?? "-"} | ${run.failedTests ?? "-"} | ${run.skippedTests ?? "-"} | ${run.cancelledTests ?? "-"} |`
        );
    }

    lines.push(

        "",

        `Pass rate: ${report.testMetrics.comparison.passRateBefore}% to ${report.testMetrics.comparison.passRateAfter}% (${report.testMetrics.comparison.improvementPercentagePoints} points)`,

        "",

        "## Validation checks",

        ""
    );

    for (const check of report.validationChecks) {

        lines.push(

            `- [${check.passed ? "x" : " "}] ${check.name}: ${check.details}`
        );
    }

    lines.push("", "## Model usage", "");

    if (report.modelUsage === null) {

        lines.push(

            `Not recorded. ${report.modelUsageReason ?? ""}`.trim()
        );

    } else {

        lines.push(

            `- Input tokens: ${report.modelUsage.inputTokens ?? "-"}`,

            `- Output tokens: ${report.modelUsage.outputTokens ?? "-"}`,

            `- Total tokens: ${report.modelUsage.totalTokens ?? "-"}`
        );
    }

    lines.push("", "## Quality gates", "");

    if (report.qualityGates === null) {

        lines.push("Not run.");

    } else {

        for (const gate of report.qualityGates) {

            lines.push(`- ${gate.id}: ${gate.status} (${gate.reason})`);
        }
    }

    lines.push(

        "",

        "## Logs",

        "",

        "### stdout",

        ...fence(report.logs.stdout, "text"),

        "",

        "### stderr",

        ...fence(report.logs.stderr, "text"),

        ""
    );

    return lines.join("\n");
}

// Writes report.json, report.md, and validated.patch under reports/<jobId>/.
// Returns the directory. Text is redacted again before it is written.
export async function persistReport(

    jobId: string,

    report: RepairReport,

    patchText: string,

    reportsRoot: string = DEFAULT_REPORTS_ROOT

): Promise<string> {

    if (!JOB_ID_PATTERN.test(jobId)) {

        throw new Error(`Invalid job ID: ${jobId}`);
    }

    const directory = join(reportsRoot, jobId);

    await mkdir(directory, { recursive: true });

    await writeFile(

        join(directory, "report.json"),

        redact(JSON.stringify(report, null, 2)) + "\n",

        "utf8"
    );

    await writeFile(

        join(directory, "report.md"),

        redact(renderMarkdown(report)),

        "utf8"
    );

    await writeFile(

        join(directory, "validated.patch"),

        redact(patchText),

        "utf8"
    );

    return directory;
}
