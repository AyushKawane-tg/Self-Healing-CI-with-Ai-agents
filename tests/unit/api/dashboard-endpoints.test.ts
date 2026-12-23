import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import {
    KEYS,
    call,
    seedJob,
    startHarness,
    type Harness
} from "./harness.js";

const PATCH = "diff --git a/src/a.js b/src/a.js\n--- a/src/a.js\n+++ b/src/a.js\n@@ -1 +1 @@\n-x\n+y\n";

const PATCH_SHA = createHash("sha256").update(PATCH).digest("hex");

const REPORT = {
    diagnosis: { category: "logical_bug", summary: "s", rootCause: "rc", riskLevel: "low", confidence: 0.9 },
    affected: { files: ["src/a.js"], functions: ["add"] },
    attempts: [{ attempt: 1, status: "validated", validationStatus: "passed", failureReason: null, durationMs: 5 }],
    validationChecks: [{ name: "Patch status", passed: true, details: "ok" }],
    qualityGates: [{ id: "secret-scan", status: "passed", reason: "clean" }],
    modelUsage: null,
    modelUsageReason: "not returned"
};

describe("dashboard endpoints", () => {
    let harness: Harness;
    let root: string;
    let outside: string;

    before(async () => {
        root = mkdtempSync(join(tmpdir(), "cicd-reports-"));
        outside = mkdtempSync(join(tmpdir(), "cicd-outside-"));
        harness = await startHarness({ reportsRoot: root });
    });

    after(async () => {
        await harness.close();
        rmSync(root, { recursive: true, force: true });
        rmSync(outside, { recursive: true, force: true });
    });

    async function seedReport(dir: string, state = "awaiting_human_approval", hash: string | null = PATCH_SHA) {
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "report.json"), JSON.stringify(REPORT));
        writeFileSync(join(dir, "validated.patch"), PATCH);
        const job = await seedJob(harness.store, { state: state as never, validatedPatchSha256: hash });
        await harness.store.reports.insert({
            id: job.id,
            jobId: job.id,
            finalStatus: "validated",
            reportDir: dir,
            validatedPatchSha256: hash,
            createdAt: new Date().toISOString()
        });
        return job;
    }

    const paths = (id: string) => [
        "/api/queue/status",
        "/api/audit",
        `/api/jobs/${id}/validations`,
        `/api/jobs/${id}/diff`,
        `/api/jobs/${id}/retries`,
        `/api/jobs/${id}/root-cause`,
        `/api/jobs/${id}/usage`
    ];

    it("returns 401 without a key on every new endpoint", async () => {
        for (const path of paths("abc")) {
            assert.equal((await call(harness, "GET", path)).status, 401, path);
        }
    });

    it("serves every new endpoint to the lowest role (viewer)", async () => {
        const job = await seedReport(join(root, "job-rbac"));
        for (const path of paths(job.id)) {
            assert.equal((await call(harness, "GET", path, { key: KEYS.viewer })).status, 200, path);
        }
    });

    it("returns 400 for invalid input", async () => {
        assert.equal((await call(harness, "GET", "/api/audit?limit=0", { key: KEYS.viewer })).status, 400);
        assert.equal((await call(harness, "GET", "/api/audit?limit=1000", { key: KEYS.viewer })).status, 400);
        assert.equal((await call(harness, "GET", "/api/audit?jobId=bad%20id!", { key: KEYS.viewer })).status, 400);
        assert.equal((await call(harness, "GET", "/api/jobs/bad.id/diff", { key: KEYS.viewer })).status, 400);
    });

    it("returns 404 for an unknown job", async () => {
        assert.equal((await call(harness, "GET", "/api/jobs/missing/diff", { key: KEYS.viewer })).status, 404);
        assert.equal((await call(harness, "GET", "/api/jobs/missing/retries", { key: KEYS.viewer })).status, 404);
    });

    it("queue status reports depth and an unknown worker count with a reason", async () => {
        const reply = await call(harness, "GET", "/api/queue/status", { key: KEYS.viewer });
        const body = reply.json as { depth: { waiting: number }; workers: number | null; workersReason: string };
        assert.equal(typeof body.depth.waiting, "number");
        assert.equal(body.workers, null);
        assert.match(body.workersReason, /worker/);
    });

    it("audit is paged and filters by jobId", async () => {
        const job = await seedJob(harness.store);
        for (const jobId of [job.id, "other-job"]) {
            await harness.store.auditLogs.insert({
                id: `audit-${jobId}-${Math.random()}`,
                actor: "a",
                action: "job.retry",
                jobId,
                detail: "d",
                at: new Date().toISOString()
            });
        }
        const filtered = (await call(harness, "GET", `/api/audit?jobId=${job.id}`, { key: KEYS.viewer })).json as {
            items: { jobId: string }[];
            total: number;
            limit: number;
        };
        assert.equal(filtered.total, 1);
        assert.equal(filtered.items[0]?.jobId, job.id);
        assert.equal(filtered.limit, 20);
    });

    it("diff returns the patch with a hash that matches the job's validated hash", async () => {
        const job = await seedReport(join(root, "job-diff"));
        const body = (await call(harness, "GET", `/api/jobs/${job.id}/diff`, { key: KEYS.viewer })).json as {
            patch: string;
            sha256: string;
            approvable: boolean;
        };
        assert.equal(body.patch, PATCH);
        assert.equal(body.sha256, PATCH_SHA);
        assert.equal(body.approvable, true);
    });

    it("diff is not approvable when the stored hash differs", async () => {
        const job = await seedReport(join(root, "job-mismatch"), "awaiting_human_approval", "0".repeat(64));
        const body = (await call(harness, "GET", `/api/jobs/${job.id}/diff`, { key: KEYS.viewer })).json as {
            approvable: boolean;
        };
        assert.equal(body.approvable, false);
    });

    it("diff refuses a report directory outside the reports root", async () => {
        const job = await seedReport(outside);
        const reply = await call(harness, "GET", `/api/jobs/${job.id}/diff`, { key: KEYS.viewer });
        assert.equal(reply.status, 404);
        assert.ok(!reply.text.includes("validated.patch"));
    });

    it("diff refuses a patch file that is a link", async (t) => {
        const dir = join(root, "job-link");
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(outside, "secret.patch"), "secret");
        try {
            symlinkSync(join(outside, "secret.patch"), join(dir, "validated.patch"));
        } catch {
            t.skip("creating a file symlink needs Windows Developer Mode or elevated rights");
            return;
        }
        writeFileSync(join(dir, "report.json"), "{}");
        const job = await seedJob(harness.store);
        await harness.store.reports.insert({
            id: job.id, jobId: job.id, finalStatus: "validated", reportDir: dir,
            validatedPatchSha256: null, createdAt: new Date().toISOString()
        });
        const reply = await call(harness, "GET", `/api/jobs/${job.id}/diff`, { key: KEYS.viewer });
        assert.equal(reply.status, 404);
        assert.ok(!reply.text.includes("secret"));
    });

    it("diff returns 404 when the job has no report", async () => {
        const job = await seedJob(harness.store);
        assert.equal((await call(harness, "GET", `/api/jobs/${job.id}/diff`, { key: KEYS.viewer })).status, 404);
    });

    it("validations, retries, root cause and usage read the report", async () => {
        const job = await seedReport(join(root, "job-body"));
        const get = async (suffix: string) => (await call(harness, "GET", `/api/jobs/${job.id}/${suffix}`, { key: KEYS.viewer })).json as Record<string, unknown>;

        const validations = await get("validations");
        assert.deepEqual(validations.checks, [{ name: "Patch status", passed: true, details: "ok" }]);
        assert.deepEqual(validations.qualityGates, [{ id: "secret-scan", status: "passed", reason: "clean" }]);

        const retries = await get("retries");
        assert.equal(retries.source, "report");
        assert.equal((retries.attempts as unknown[]).length, 1);

        const cause = await get("root-cause");
        assert.equal(cause.rootCause, "rc");
        assert.deepEqual(cause.affectedFiles, ["src/a.js"]);

        const usage = await get("usage");
        assert.equal(usage.totalTokens, null);
        assert.equal(usage.reason, "not returned");
    });

    it("retries fall back to stored attempts and root cause is 404 without a report", async () => {
        const job = await seedJob(harness.store);
        await harness.store.attempts.insert({
            id: `${job.id}:1`, jobId: job.id, attempt: 1, status: "validated", validationStatus: "passed",
            failureReason: null, durationMs: 7, createdAt: new Date().toISOString()
        });
        const retries = (await call(harness, "GET", `/api/jobs/${job.id}/retries`, { key: KEYS.viewer })).json as {
            source: string;
            attempts: { durationMs: number }[];
        };
        assert.equal(retries.source, "store");
        assert.equal(retries.attempts[0]?.durationMs, 7);
        assert.equal((await call(harness, "GET", `/api/jobs/${job.id}/root-cause`, { key: KEYS.viewer })).status, 404);
        const usage = (await call(harness, "GET", `/api/jobs/${job.id}/usage`, { key: KEYS.viewer })).json as { reason: string };
        assert.ok(usage.reason.length > 0);
    });
});
