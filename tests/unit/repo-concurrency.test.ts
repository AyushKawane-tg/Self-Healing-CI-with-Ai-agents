import assert from "node:assert/strict";

import { describe, it } from "node:test";

import { RepoConcurrency } from "../../src/domain/repo-concurrency.js";

const REPO = "synthetic-org/calculator-demo";

describe("RepoConcurrency", () => {

    it("refuses a second job on the same repository once the limit is reached", () => {

        const limiter = new RepoConcurrency(1);

        const first = limiter.tryAcquire(REPO, "agentic-cicd/repair/job-1");

        assert.equal(first.acquired, true);

        const second = limiter.tryAcquire(REPO, "agentic-cicd/repair/job-2");

        assert.deepEqual(second, { acquired: false, reason: "repository_at_capacity" });
    });

    it("allows the next job after the lease is released", () => {

        const limiter = new RepoConcurrency(1);

        const first = limiter.tryAcquire(REPO, "agentic-cicd/repair/job-1");

        assert.equal(first.acquired, true);

        if (first.acquired) {

            first.lease.release();
        }

        assert.equal(limiter.tryAcquire(REPO, "agentic-cicd/repair/job-2").acquired, true);
    });

    it("locks a branch so a second workspace cannot be created for it", () => {

        const limiter = new RepoConcurrency(2);

        const branch = "agentic-cicd/repair/job-same";

        assert.equal(limiter.tryAcquire(REPO, branch).acquired, true);

        assert.deepEqual(limiter.tryAcquire(REPO, branch), { acquired: false, reason: "branch_locked" });
    });

    it("counts repositories separately", () => {

        const limiter = new RepoConcurrency(1);

        assert.equal(limiter.tryAcquire(REPO, "agentic-cicd/repair/a").acquired, true);

        assert.equal(limiter.tryAcquire("synthetic-org/other", "agentic-cicd/repair/b").acquired, true);
    });

    it("releases only once, so a second release cannot free another holder's slot", () => {

        const limiter = new RepoConcurrency(1);

        const first = limiter.tryAcquire(REPO, "agentic-cicd/repair/a");

        assert.equal(first.acquired, true);

        if (!first.acquired) {

            return;
        }

        first.lease.release();

        const second = limiter.tryAcquire(REPO, "agentic-cicd/repair/b");

        assert.equal(second.acquired, true);

        // The first lease is already released, so this call must not free the second holder.
        first.lease.release();

        assert.equal(limiter.activeCount(REPO), 1);

        assert.deepEqual(limiter.tryAcquire(REPO, "agentic-cicd/repair/c"), {

            acquired: false,

            reason: "repository_at_capacity"
        });
    });

    it("rejects a limit below one", () => {

        assert.throws(() => new RepoConcurrency(0), RangeError);
    });
});
