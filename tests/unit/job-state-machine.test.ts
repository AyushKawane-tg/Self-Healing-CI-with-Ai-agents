import assert from "node:assert/strict";

import { describe, it } from "node:test";

import {
    ACTIVE_STATES,
    IllegalTransitionError,
    JOB_STATES,
    RETRYABLE_STATES,
    TERMINAL_STATES,
    assertTransition,
    canTransition,
    isJobState,
    isTerminalState,
    nextStates,
    type JobState
} from "../../src/domain/job-state-machine.js";

describe("job state machine", () => {

    it("defines the thirteen states from the plan", () => {

        assert.equal(JOB_STATES.length, 13);

        for (const state of [

            "queued", "running", "diagnosing", "repairing", "validating",

            "awaiting_human_approval", "approved", "rejected", "escalated",

            "manual_review_required", "failed", "cancelled", "dead_letter"
        ]) {

            assert.equal(isJobState(state), true, state);
        }

        assert.equal(isJobState("deleted"), false);
    });

    it("follows the normal path from queued to approval", () => {

        assert.equal(assertTransition("queued", "running"), "running");

        assert.equal(assertTransition("running", "validating"), "validating");

        assert.equal(assertTransition("validating", "awaiting_human_approval"), "awaiting_human_approval");

        assert.equal(assertTransition("awaiting_human_approval", "approved"), "approved");
    });

    it("throws on an illegal transition and names both states", () => {

        assert.throws(

            () => assertTransition("approved", "running"),

            (error: unknown) =>

                error instanceof IllegalTransitionError &&

                error.from === "approved" &&

                error.to === "running"
        );

        assert.throws(() => assertTransition("queued", "approved"), IllegalTransitionError);

        assert.throws(() => assertTransition("cancelled", "queued"), IllegalTransitionError);
    });

    it("treats approved, rejected, cancelled, and manual_review_required as terminal", () => {

        assert.deepEqual([...TERMINAL_STATES].sort(), ["approved", "cancelled", "manual_review_required", "rejected"]);

        for (const state of TERMINAL_STATES) {

            assert.equal(isTerminalState(state), true);

            assert.deepEqual(nextStates(state), [], `${state} must have no exits`);
        }
    });

    it("lets an operator re-queue retryable states only", () => {

        for (const state of RETRYABLE_STATES) {

            assert.equal(canTransition(state, "queued"), true, `${state} -> queued`);
        }

        assert.equal(canTransition("manual_review_required", "queued"), false);
    });

    it("allows an active job to return to queued when its worker stops", () => {

        for (const state of ACTIVE_STATES) {

            assert.equal(canTransition(state, "queued"), true, `${state} -> queued`);
        }
    });

    it("has no transition from a state to itself", () => {

        for (const state of JOB_STATES as readonly JobState[]) {

            assert.equal(canTransition(state, state), false, state);
        }
    });
});
