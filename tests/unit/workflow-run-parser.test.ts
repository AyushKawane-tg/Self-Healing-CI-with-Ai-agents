import assert from "node:assert/strict";

import { readFile } from "node:fs/promises";

import { describe, it } from "node:test";

import {
    parseWorkflowRunEvent
} from "../../src/integrations/github/workflow-run-parser.js";

const FAILURE_FIXTURE = new URL("./fixtures/github-workflow-run-failure.json", import.meta.url);

const REPAIR_FIXTURE = new URL("./fixtures/github-workflow-run-repair-branch.json", import.meta.url);

const BOT = "agentic-cicd[bot]";

async function load(url: URL): Promise<Record<string, unknown>> {

    return JSON.parse(await readFile(url, "utf8")) as Record<string, unknown>;
}

// Returns a copy of a fixture with one workflow_run field replaced.
function withRun(
    fixture: Record<string, unknown>,
    changes: Record<string, unknown>
): Record<string, unknown> {

    return {

        ...fixture,

        workflow_run: {

            ...(fixture.workflow_run as Record<string, unknown>),

            ...changes
        }
    };
}

describe("parseWorkflowRunEvent", () => {

    it("extracts repository, head SHA, run ID, and head branch from a failed run", async () => {

        const result = parseWorkflowRunEvent(await load(FAILURE_FIXTURE), { appBotLogin: BOT });

        assert.deepEqual(result, {

            relevant: true,

            failure: {

                repository: "synthetic-org/calculator-demo",

                headSha: "4b825dc642cb6eb9a060e54bf8d69288fbee4904",

                runId: 900000001,

                headBranch: "main",

                workflowName: "CI",

                actorLogin: "synthetic-developer",

                updatedAt: "2026-01-15T11:30:00Z"
            }
        });
    });

    it("ignores runs on a repair branch", async () => {

        const result = parseWorkflowRunEvent(await load(REPAIR_FIXTURE), { appBotLogin: BOT });

        assert.equal(result.relevant, false);

        assert.match(result.relevant ? "" : result.reason, /repair branch/);
    });

    it("ignores runs started by the app bot", async () => {

        const fixture = withRun(await load(FAILURE_FIXTURE), {

            actor: { login: BOT }
        });

        const result = parseWorkflowRunEvent(fixture, { appBotLogin: BOT });

        assert.equal(result.relevant, false);

        assert.match(result.relevant ? "" : result.reason, /app bot/);
    });

    it("ignores runs that are not completed or did not fail", async () => {

        const fixture = await load(FAILURE_FIXTURE);

        const inProgress = { ...fixture, action: "requested" };

        const succeeded = withRun(fixture, { conclusion: "success" });

        assert.equal(parseWorkflowRunEvent(inProgress, { appBotLogin: BOT }).relevant, false);

        assert.equal(parseWorkflowRunEvent(succeeded, { appBotLogin: BOT }).relevant, false);
    });

    it("rejects a payload that does not have the workflow_run shape", () => {

        const result = parseWorkflowRunEvent({ action: "completed" }, { appBotLogin: BOT });

        assert.equal(result.relevant, false);
    });

    it("rejects a head SHA that is not a full 40 character hex digest", async () => {

        const fixture = withRun(await load(FAILURE_FIXTURE), { head_sha: "main" });

        assert.equal(parseWorkflowRunEvent(fixture, { appBotLogin: BOT }).relevant, false);
    });

    it("skips the bot check when no app bot login is configured", async () => {

        const fixture = withRun(await load(FAILURE_FIXTURE), {

            actor: { login: BOT }
        });

        assert.equal(parseWorkflowRunEvent(fixture, { appBotLogin: null }).relevant, true);
    });
});
