import assert from "node:assert/strict";

import { after, before, describe, it } from "node:test";

import { TokenBucketLimiter } from "../../../src/api/middleware/rate-limit.js";

import {
    KEYS,
    call,
    startHarness,
    type Harness
} from "./harness.js";

describe("token bucket limiter", () => {

    it("spends one token per request and refills over time", () => {

        let now = 0;

        const limiter = new TokenBucketLimiter({ capacity: 2, refillPerSecond: 1 }, () => now);

        assert.equal(limiter.take("key").allowed, true);

        assert.equal(limiter.take("key").allowed, true);

        const refused = limiter.take("key");

        assert.deepEqual(refused, { allowed: false, retryAfterSeconds: 1 });

        now += 1000;

        assert.equal(limiter.take("key").allowed, true);
    });

    it("keeps a separate bucket for each key", () => {

        const limiter = new TokenBucketLimiter({ capacity: 1, refillPerSecond: 1 }, () => 0);

        assert.equal(limiter.take("a").allowed, true);

        assert.equal(limiter.take("a").allowed, false);

        assert.equal(limiter.take("b").allowed, true);
    });
});

describe("API rate limiting", () => {

    let harness: Harness;

    before(async () => {

        harness = await startHarness({ rateCapacity: 2, rateRefillPerSecond: 1 });
    });

    after(async () => {

        await harness.close();
    });

    it("returns 429 with Retry-After once the key's bucket is empty", async () => {

        const statuses: number[] = [];

        let last = await call(harness, "GET", "/api/jobs", { key: KEYS.viewer });

        statuses.push(last.status);

        last = await call(harness, "GET", "/api/jobs", { key: KEYS.viewer });

        statuses.push(last.status);

        last = await call(harness, "GET", "/api/jobs", { key: KEYS.viewer });

        statuses.push(last.status);

        assert.deepEqual(statuses, [200, 200, 429]);

        const retryAfter = last.headers.get("retry-after");

        assert.match(retryAfter ?? "", /^\d+$/);

        assert.equal((last.json as { error: { code: string } }).error.code, "rate_limited");
    });

    it("does not charge unauthenticated requests against any key", async () => {

        const reply = await call(harness, "GET", "/api/jobs");

        assert.equal(reply.status, 401);

        // The approver key has its own bucket, so it still gets through.
        const other = await call(harness, "GET", "/api/jobs", { key: KEYS.approver });

        assert.equal(other.status, 200);
    });
});
