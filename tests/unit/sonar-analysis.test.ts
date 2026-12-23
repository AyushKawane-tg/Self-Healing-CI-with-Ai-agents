import assert from "node:assert/strict";

import {
    describe,
    it
} from "node:test";

import {
    parseCeTaskId,
    type HttpResponse,
    type SonarDeps
} from "../../src/services/sonar-analysis.service.js";

import {
    createSonarQubeValidator
} from "../../src/validators/sonarqube.validator.js";

import type {
    BoundedResult
} from "../../src/utils/process.util.js";

import {
    buildValidatorContext
} from "./support/validator-context.js";

const HOST = "https://sonar.invalid";

const TOKEN = "planted-sonar-token-0002";

const ENV = {

    SONAR_HOST_URL: HOST,

    SONAR_TOKEN: TOKEN,

    SONAR_PROJECT_KEY: "demo"
};

function scanResult(overrides: Partial<BoundedResult> = {}): BoundedResult {

    return {

        exitCode: 0,

        signal: null,

        timedOut: false,

        stdout: `More about the report processing at ${HOST}/api/ce/task?id=AX123`,

        stderr: "",

        stdoutTruncated: false,

        stderrTruncated: false,

        error: null,

        durationMs: 1,

        ...overrides
    };
}

function json(body: unknown, ok = true, status = 200): HttpResponse {

    return { ok, status, json: async () => body };
}

interface Harness {

    deps: SonarDeps;

    runs: { command: string; args: readonly string[]; env?: NodeJS.ProcessEnv }[];

    urls: string[];

    headers: Record<string, string>[];
}

function harness(

    responses: (url: string, call: number) => HttpResponse | Error,

    scan: BoundedResult = scanResult()

): Harness {

    let clock = 0;

    const state: Harness = {

        runs: [],

        urls: [],

        headers: [],

        deps: {

            runner: async (command, args, options) => {

                state.runs.push({ command, args, env: options.env });

                return scan;
            },

            http: async (url, init) => {

                state.urls.push(url);

                state.headers.push(init.headers);

                const next = responses(url, state.urls.length);

                if (next instanceof Error) {

                    throw next;
                }

                return next;
            },

            sleep: async ms => {

                clock += ms;
            },

            now: () => clock,

            scannerCommand: "fake-scanner",

            pollIntervalMs: 1000,

            pollTimeoutMs: 3000
        }
    };

    return state;
}

function run(state: Harness, env: NodeJS.ProcessEnv = ENV) {

    return createSonarQubeValidator(true, state.deps).run(

        buildValidatorContext({

            workspacePath: "ws-path",

            appliedPaths: [],

            env
        })
    );
}

const taskDone = json({ task: { status: "SUCCESS", analysisId: "AN1" } });

describe("SonarQube analysis path", () => {

    it("invokes the scanner without the token in arguments and passes on gate OK", async () => {

        const state = harness(url => url.includes("/api/ce/task")

            ? taskDone

            : json({ projectStatus: { status: "OK" } }));

        const outcome = await run(state);

        assert.equal(outcome.status, "passed", outcome.reason);

        assert.equal(state.runs.length, 1);

        assert.equal(state.runs[0]?.command, "fake-scanner");

        assert.equal(

            state.runs[0]?.args.some(arg => arg.includes(TOKEN)),

            false
        );

        assert.ok(state.runs[0]?.args.includes("-Dsonar.projectKey=demo"));

        assert.equal(state.runs[0]?.env?.SONAR_TOKEN, TOKEN);

        assert.match(state.urls[1] ?? "", /project_status\?analysisId=AN1$/);

        assert.match(state.headers[0]?.Authorization ?? "", /^Basic /);

        assert.equal(JSON.stringify(outcome).includes(TOKEN), false);
    });

    it("fails on quality gate ERROR", async () => {

        const state = harness(url => url.includes("/api/ce/task")

            ? taskDone

            : json({ projectStatus: { status: "ERROR" } }));

        const outcome = await run(state);

        assert.equal(outcome.status, "failed");

        assert.match(outcome.reason, /ERROR/);
    });

    it("is blocked when polling times out", async () => {

        const state = harness(() => json({ task: { status: "IN_PROGRESS" } }));

        const outcome = await run(state);

        assert.equal(outcome.status, "blocked");

        assert.match(outcome.reason, /not finished after 3000 ms/);

        assert.ok(state.urls.length >= 2);
    });

    it("keeps polling while pending, then reads the gate", async () => {

        const state = harness((url, call) => {

            if (url.includes("/api/ce/task")) {

                return call < 3

                    ? json({ task: { status: "PENDING" } })

                    : taskDone;
            }

            return json({ projectStatus: { status: "OK" } });
        });

        assert.equal((await run(state)).status, "passed");
    });

    it("fails when the analysis task fails", async () => {

        const state = harness(() => json({ task: { status: "FAILED" } }));

        assert.equal((await run(state)).status, "failed");
    });

    it("is blocked when the scanner cannot run, without leaking the token", async () => {

        const state = harness(

            () => taskDone,

            scanResult({ error: `spawn ${TOKEN} ENOENT`, exitCode: null })
        );

        const outcome = await run(state);

        assert.equal(outcome.status, "blocked");

        assert.equal(outcome.reason.includes(TOKEN), false);
    });

    it("fails when the scanner exits non-zero", async () => {

        const state = harness(() => taskDone, scanResult({ exitCode: 3 }));

        assert.equal((await run(state)).status, "failed");
    });

    it("is blocked on an HTTP error and redacts the token from a thrown error", async () => {

        const httpError = harness(() => json({}, false, 401));

        assert.equal((await run(httpError)).status, "blocked");

        const thrown = harness(() => new Error(`connect failed for ${TOKEN}`));

        const outcome = await run(thrown);

        assert.equal(outcome.status, "blocked");

        assert.equal(outcome.reason.includes(TOKEN), false);
    });

    it("is blocked without a project key, before running the scanner", async () => {

        const state = harness(() => taskDone);

        const outcome = await run(state, {

            SONAR_HOST_URL: HOST,

            SONAR_TOKEN: TOKEN
        });

        assert.equal(outcome.status, "blocked");

        assert.equal(state.runs.length, 0);
    });

    it("is blocked without host and token, before running the scanner", async () => {

        const state = harness(() => taskDone);

        const outcome = await run(state, {});

        assert.equal(outcome.reason, "SonarQube not configured");

        assert.equal(state.runs.length, 0);

        assert.equal(state.urls.length, 0);
    });

    it("parses the task id from scanner output", () => {

        assert.equal(parseCeTaskId("x /api/ce/task?id=AB-1_c y"), "AB-1_c");

        assert.equal(parseCeTaskId("nothing"), null);
    });
});
