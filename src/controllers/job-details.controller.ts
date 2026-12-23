import {
    lstat,
    readFile,
    realpath
} from "node:fs/promises";

import {
    isAbsolute,
    join,
    relative,
    sep
} from "node:path";

import { ApiError } from "../api/middleware/error-handler.js";

import type {
    JobDiffDto,
    JobRetriesDto,
    JobRootCauseDto,
    JobUsageDto,
    JobValidationsDto
} from "../api/contract.js";

import type {
    DataStore,
    JobEntity,
    ReportEntity
} from "../repositories/repository.interfaces.js";

import { JobNotFoundError } from "../services/job-lifecycle.service.js";

import { hashBytes } from "../utils/hash.util.js";
import type { ReportModelUsage } from "../types/report.types.js";

// A report file larger than this is refused, so one request cannot load an unbounded file.
export const MAX_REPORT_FILE_BYTES = 5 * 1024 * 1024;

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {

    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {

    return typeof value === "string" ? value : "";
}

function numberOrNull(value: unknown): number | null {

    return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function strings(value: unknown): string[] {

    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

// Serves the parts of a job's stored report that the dashboard shows. The report body stays
// on disk under reportsRoot. Every read resolves the real path and refuses anything outside
// that root, anything that is not a regular file, and anything that is a link.
export class JobDetailsController {

    constructor(

        private readonly store: DataStore,

        private readonly reportsRoot: string
    ) {}

    async validations(jobId: string): Promise<JobValidationsDto> {

        await this.getJob(jobId);

        const summary = await this.store.validations.get(`${jobId}:final`);

        const report = await this.readReportJson(jobId);

        const checks = report !== null && Array.isArray(report.validationChecks)

            ? report.validationChecks.filter(isObject).map(check => ({

                name: text(check.name),

                passed: check.passed === true,

                details: text(check.details)
            }))

            : null;

        const gates = report !== null && Array.isArray(report.qualityGates)

            ? report.qualityGates.filter(isObject).map(gate => ({

                id: text(gate.id),

                status: gate.status as "passed" | "failed" | "skipped" | "blocked",

                reason: text(gate.reason)
            }))

            : null;

        return {

            jobId,

            status: summary?.status ?? null,

            failedChecks: summary?.failedChecks ?? [],

            checks,

            qualityGates: gates,

            reason: summary === null && checks === null

                ? "No validation result has been recorded for this job yet"

                : null
        };
    }

    async diff(jobId: string): Promise<JobDiffDto> {

        const job = await this.getJob(jobId);

        const entity = await this.requireReport(jobId);

        const bytes = await this.readReportFile(entity, "validated.patch");

        if (bytes === null) {

            throw new ApiError(404, "patch_not_found", "No validated patch exists for this job");
        }

        const sha256 = hashBytes(bytes);

        return {

            jobId,

            patch: bytes.toString("utf8"),

            sha256,

            approvable: job.state === "awaiting_human_approval" && job.validatedPatchSha256 === sha256
        };
    }

    async retries(jobId: string): Promise<JobRetriesDto> {

        await this.getJob(jobId);

        const report = await this.readReportJson(jobId);

        if (report !== null && Array.isArray(report.attempts)) {

            return {

                jobId,

                source: "report",

                attempts: report.attempts.filter(isObject).map(item => ({

                    attempt: numberOrNull(item.attempt) ?? 0,

                    status: text(item.status),

                    validationStatus: typeof item.validationStatus === "string" ? item.validationStatus : null,

                    failureReason: typeof item.failureReason === "string" ? item.failureReason : null,

                    durationMs: numberOrNull(item.durationMs) ?? 0
                }))
            };
        }

        const stored = await this.store.attempts.list({ where: { jobId }, limit: 100, offset: 0 });

        return {

            jobId,

            source: "store",

            attempts: stored.items.map(item => ({

                attempt: item.attempt,

                status: item.status,

                validationStatus: item.validationStatus,

                failureReason: item.failureReason,

                durationMs: item.durationMs
            }))
        };
    }

    async rootCause(jobId: string): Promise<JobRootCauseDto> {

        await this.getJob(jobId);

        const report = await this.readReportJson(jobId);

        if (report === null || !isObject(report.diagnosis)) {

            throw new ApiError(404, "diagnosis_not_found", "No diagnosis exists for this job yet");
        }

        const affected = isObject(report.affected) ? report.affected : {};

        return {

            jobId,

            category: text(report.diagnosis.category),

            summary: text(report.diagnosis.summary),

            rootCause: text(report.diagnosis.rootCause),

            riskLevel: text(report.diagnosis.riskLevel),

            confidence: numberOrNull(report.diagnosis.confidence) ?? 0,

            affectedFiles: strings(affected.files),

            affectedFunctions: strings(affected.functions)
        };
    }

    async usage(jobId: string): Promise<JobUsageDto> {

        await this.getJob(jobId);

        const report = await this.readReportJson(jobId);

        const usage = report !== null && isObject(report.modelUsage) ? report.modelUsage : null;

        if (usage === null) {

            return {

                jobId,

                inputTokens: null,

                outputTokens: null,

                totalTokens: null,

                reason: report !== null && typeof report.modelUsageReason === "string"

                    ? report.modelUsageReason

                    : "No usage has been recorded for this job"
            };
        }

        return {

            jobId,

            inputTokens: numberOrNull(usage.inputTokens),

            outputTokens: numberOrNull(usage.outputTokens),

            totalTokens: numberOrNull(usage.totalTokens),

            reason: null
        };
    }

    private async getJob(jobId: string): Promise<JobEntity> {

        const job = await this.store.jobs.get(jobId);

        if (job === null) {

            throw new JobNotFoundError(jobId);
        }

        return job;
    }

    private async requireReport(jobId: string): Promise<ReportEntity> {

        const report = await this.store.reports.get(jobId);

        if (report === null) {

            throw new ApiError(404, "report_not_found", "No report exists for this job yet");
        }

        return report;
    }

    // Token usage recorded in the newest reports. Reports without usage are skipped.
    async recentUsage(limit: number): Promise<ReportModelUsage[]> {
        const page = await this.store.reports.list({ limit, offset: 0 });
        const usages: ReportModelUsage[] = [];
        for (const entity of page.items) {
            const report = await this.readReportJson(entity.jobId).catch(() => null);
            const usage = report !== null && isObject(report.modelUsage) ? report.modelUsage : null;
            if (usage !== null) {
                usages.push({
                    inputTokens: typeof usage.inputTokens === "number" ? usage.inputTokens : null,
                    outputTokens: typeof usage.outputTokens === "number" ? usage.outputTokens : null,
                    totalTokens: typeof usage.totalTokens === "number" ? usage.totalTokens : null
                });
            }
        }
        return usages;
    }

    private async readReportJson(jobId: string): Promise<JsonObject | null> {

        const entity = await this.store.reports.get(jobId);

        if (entity === null) {

            return null;
        }

        const bytes = await this.readReportFile(entity, "report.json");

        if (bytes === null) {

            return null;
        }

        try {

            const parsed: unknown = JSON.parse(bytes.toString("utf8"));

            return isObject(parsed) ? parsed : null;
        } catch {

            return null;
        }
    }

    // Returns null when the file does not exist. Throws a 404 when the stored directory
    // is outside reportsRoot or the file is not a plain regular file.
    private async readReportFile(entity: ReportEntity, name: string): Promise<Buffer | null> {

        let root: string;

        let directory: string;

        try {

            root = await realpath(this.reportsRoot);

            directory = await realpath(entity.reportDir);
        } catch {

            return null;
        }

        const rel = relative(root, directory);

        if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {

            throw new ApiError(404, "report_not_found", "The stored report location is not available");
        }

        const target = join(directory, name);

        let metadata;

        try {

            metadata = await lstat(target);
        } catch {

            return null;
        }

        if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.nlink > 1 || metadata.size > MAX_REPORT_FILE_BYTES) {

            throw new ApiError(404, "report_not_found", "The stored report file is not available");
        }

        return readFile(target);
    }
}
