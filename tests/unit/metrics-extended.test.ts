import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
    estimateCostUsd,
    parseModelPricing,
    percentile
} from "../../src/observability/metrics.js";
import {
    MetricsController,
    NO_USAGE_REASON,
    WORKER_HEALTH_REASON
} from "../../src/controllers/metrics.controller.js";
import { toReportUsage } from "../../src/services/diagnosis.service.js";
import { seedJob, startHarness, type Harness } from "./api/harness.js";

describe("percentile", () => {
    it("uses nearest rank and returns null for an empty sample", () => {
        assert.equal(percentile([], 50), null);
        assert.equal(percentile([5], 95), 5);
        assert.equal(percentile([40, 10, 30, 20], 50), 20);
        assert.equal(percentile([10, 20, 30, 40], 95), 40);
        const hundred = Array.from({ length: 100 }, (_, index) => index + 1);
        assert.equal(percentile(hundred, 95), 95);
    });
});

describe("model pricing and cost", () => {
    const pricing = parseModelPricing('{"inputPer1MTokens":1,"outputPer1MTokens":4}');

    it("parses valid pricing and rejects absent or invalid values", () => {
        assert.deepEqual(pricing, { inputPer1MTokens: 1, outputPer1MTokens: 4 });
        assert.equal(parseModelPricing(undefined), null);
        assert.equal(parseModelPricing(""), null);
        assert.equal(parseModelPricing("not json"), null);
        assert.equal(parseModelPricing('{"inputPer1MTokens":-1,"outputPer1MTokens":4}'), null);
        assert.equal(parseModelPricing('{"inputPer1MTokens":1}'), null);
    });

    it("computes cost and returns null without pricing or counts", () => {
        assert.equal(estimateCostUsd({ inputTokens: 1_000_000, outputTokens: 500_000 }, pricing), 3);
        assert.equal(estimateCostUsd({ inputTokens: 1000, outputTokens: 1000 }, null), null);
        assert.equal(estimateCostUsd({ inputTokens: null, outputTokens: 10 }, pricing), null);
    });
});

describe("toReportUsage", () => {
    it("maps SDK usage and returns null when the provider reported none", () => {
        assert.equal(toReportUsage(undefined), null);
        assert.deepEqual(
            toReportUsage({ inputTokens: 10, outputTokens: 5, reasoningTokens: 3, totalTokens: 18 }),
            { inputTokens: 10, outputTokens: 5, totalTokens: 18 }
        );
        assert.deepEqual(toReportUsage({ inputTokens: 10 }), { inputTokens: 10, outputTokens: null, totalTokens: null });
    });
});

describe("MetricsController extended summary", () => {
    let harness: Harness;

    before(async () => {
        harness = await startHarness();
        const job = await seedJob(harness.store, { state: "queued" });
        const rows: [number, string, number][] = [
            [1, "validation_rejected", 100],
            [2, "validated", 300],
            [3, "validation_rejected", 200],
            [4, "validated", 400]
        ];
        for (const [attempt, status, durationMs] of rows) {
            await harness.store.attempts.insert({
                id: `${job.id}:${randomUUID()}`,
                jobId: job.id,
                attempt,
                status,
                validationStatus: null,
                failureReason: null,
                durationMs,
                createdAt: new Date().toISOString()
            });
        }
    });

    after(async () => {
        await harness.close();
    });

    it("reports rates, percentiles and null worker health with its reason", async () => {
        const controller = new MetricsController(harness.store, harness.queue, () => 0, null, undefined);
        const summary = await controller.summary();
        assert.equal(summary.retryRate, 0.75);
        assert.equal(summary.validationFailureRate, 0.5);
        assert.equal(summary.latencyP50Ms, 200);
        assert.equal(summary.latencyP95Ms, 400);
        assert.equal(summary.workerHealth.heartbeatAgeMs, null);
        assert.equal(summary.workerHealth.reason, WORKER_HEALTH_REASON);
        assert.equal(summary.tokenUsage.totalTokens, null);
        assert.equal(summary.tokenUsage.reason, NO_USAGE_REASON);
        assert.equal(summary.estimatedCostUsd, null);
    });

    it("sums token usage and prices it only when MODEL_PRICING_JSON is set", async () => {
        const usages = async () => [
            { inputTokens: 1_000_000, outputTokens: 100_000, totalTokens: 1_100_000 },
            { inputTokens: 1_000_000, outputTokens: 400_000, totalTokens: 1_400_000 }
        ];
        const priced = await new MetricsController(
            harness.store, harness.queue, () => 0, usages,
            '{"inputPer1MTokens":1,"outputPer1MTokens":2}'
        ).summary();
        assert.equal(priced.tokenUsage.inputTokens, 2_000_000);
        assert.equal(priced.tokenUsage.outputTokens, 500_000);
        assert.equal(priced.tokenUsage.sampleSize, 2);
        assert.equal(priced.tokenUsage.reason, null);
        assert.equal(priced.estimatedCostUsd, 3);
        const unpriced = await new MetricsController(harness.store, harness.queue, () => 0, usages, undefined).summary();
        assert.equal(unpriced.estimatedCostUsd, null);
    });
});
