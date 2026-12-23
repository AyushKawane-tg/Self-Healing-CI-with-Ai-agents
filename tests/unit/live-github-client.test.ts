import assert from "node:assert/strict";

import { generateKeyPairSync } from "node:crypto";

import { describe, it } from "node:test";

import {
    GitHubApiError,
    type Transport,
    type TransportRequest,
    type TransportResponse
} from "../../src/integrations/github/github-http.js";

import {
    LiveGitHubClient,
    createLiveGitHubClient
} from "../../src/integrations/github/live-github-client.js";

const PEM = generateKeyPairSync("rsa", { modulusLength: 2048 })

    .privateKey.export({ type: "pkcs8", format: "pem" }).toString();

const REPO = { fullName: "acme/widgets" };

const INSTALL_TOKEN = "ghs_synthetictoken1234567890";

let nowMs = Date.parse("2030-01-01T00:00:00Z");

function json(status: number, body: unknown, headers: Record<string, string> = {}): TransportResponse {

    return { status, headers, body: JSON.stringify(body) };
}

interface Fake {

    transport: Transport;

    calls: TransportRequest[];
}

// Answers the two auth calls, then hands every other request to `handler`.
function fake(handler: (request: TransportRequest) => TransportResponse): Fake {

    const calls: TransportRequest[] = [];

    const transport: Transport = async (request) => {

        calls.push(request);

        if (request.url.endsWith("/installation")) {

            return json(200, { id: 77 });
        }

        if (request.url.endsWith("/access_tokens")) {

            return json(201, { token: INSTALL_TOKEN, expires_at: new Date(nowMs + 3600_000).toISOString() });
        }

        return handler(request);
    };

    return { transport, calls };
}

function client(f: Fake): LiveGitHubClient {

    return createLiveGitHubClient(

        { GITHUB_APP_ID: "42", GITHUB_APP_PRIVATE_KEY: PEM },

        { transport: f.transport, clock: () => nowMs, apiUrl: "https://github.test" }
    );
}

describe("createLiveGitHubClient", () => {

    const noop: Transport = async () => json(200, {});

    it("throws without GITHUB_APP_ID or GITHUB_APP_PRIVATE_KEY", () => {

        assert.throws(() => createLiveGitHubClient({ GITHUB_APP_PRIVATE_KEY: PEM }, { transport: noop }), /GITHUB_APP_ID/);

        assert.throws(() => createLiveGitHubClient({ GITHUB_APP_ID: "1" }, { transport: noop }), /GITHUB_APP_PRIVATE_KEY/);

        assert.throws(() => createLiveGitHubClient({ GITHUB_APP_ID: " ", GITHUB_APP_PRIVATE_KEY: PEM }, { transport: noop }));
    });

    it("rejects a malformed key at construction without printing it", () => {

        assert.throws(

            () => createLiveGitHubClient({ GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY: "not-a-key-SECRET" }, { transport: noop }),

            (error: Error) => !error.message.includes("SECRET")
        );
    });

    it("has no merge or deploy method", () => {

        const names = [

            ...Object.getOwnPropertyNames(LiveGitHubClient.prototype),

            ...Object.getOwnPropertyNames(client(fake(() => json(200, {}))))
        ];

        assert.ok(names.includes("createPullRequest"));

        assert.deepEqual(names.filter((name) => /merge|deploy|delete|force/i.test(name)), []);
    });
});

describe("LiveGitHubClient requests", () => {

    it("exchanges an installation token limited to one repository and caches it", async () => {

        const f = fake(() => json(200, { jobs: [], total_count: 0 }));

        const c = client(f);

        await c.listJobs(REPO, 9);

        await c.listJobs(REPO, 9);

        const lookup = f.calls[0];

        const exchange = f.calls[1];

        assert.equal(lookup?.url, "https://github.test/repos/acme/widgets/installation");

        assert.match(lookup?.headers.authorization ?? "", /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);

        assert.equal(exchange?.method, "POST");

        assert.equal(exchange?.url, "https://github.test/app/installations/77/access_tokens");

        const body = JSON.parse(exchange?.body ?? "{}") as { repositories: string[]; permissions: Record<string, string> };

        assert.deepEqual(body.repositories, ["widgets"]);

        assert.equal(body.permissions.contents, "write");

        assert.equal(f.calls.filter((call) => call.url.endsWith("/access_tokens")).length, 1);
    });

    it("refreshes a token that is about to expire", async () => {

        const f = fake(() => json(200, { jobs: [], total_count: 0 }));

        const c = client(f);

        await c.listJobs(REPO, 9);

        nowMs += 3600_000 - 30_000;

        await c.listJobs(REPO, 9);

        assert.equal(f.calls.filter((call) => call.url.endsWith("/access_tokens")).length, 2);
    });

    it("lists failed jobs with failed steps, following pages", async () => {

        const job = (id: number, conclusion: string) => ({

            id,

            name: `job-${id}`,

            status: "completed",

            conclusion,

            steps: [

                { number: 1, name: "setup", status: "completed", conclusion: "success" },

                { number: 2, name: "test", status: "completed", conclusion }
            ]
        });

        const page1 = Array.from({ length: 100 }, (_, i) => job(i + 1, "success"));

        const f = fake((request) => {

            const url = new URL(request.url);

            return url.searchParams.get("page") === "1"

                ? json(200, { total_count: 101, jobs: page1 })

                : json(200, { total_count: 101, jobs: [job(101, "failure")] });
        });

        const failed = await client(f).listFailedJobs(REPO, 5);

        assert.equal(failed.length, 1);

        assert.equal(failed[0]?.id, 101);

        assert.deepEqual(failed[0]?.steps.map((step) => step.name), ["test"]);

        const jobCalls = f.calls.filter((call) => call.url.includes("/actions/runs/5/jobs"));

        assert.equal(jobCalls.length, 2);

        assert.equal(jobCalls[0]?.headers.authorization, `Bearer ${INSTALL_TOKEN}`);

        assert.equal(jobCalls[0]?.headers["x-github-api-version"], "2022-11-28");
    });

    it("downloads job logs, redacted", async () => {

        const f = fake(() => ({ status: 200, headers: {}, body: `line\nBearer ${INSTALL_TOKEN}\nend` }));

        const log = await client(f).downloadJobLogs(REPO, 12);

        assert.ok(log.includes("line"));

        assert.ok(!log.includes(INSTALL_TOKEN));

        assert.equal(f.calls.at(-1)?.url, "https://github.test/repos/acme/widgets/actions/jobs/12/logs");
    });

    it("creates a pull request only from a repair branch", async () => {

        const f = fake((request) => json(201, { number: 8, html_url: "https://github.test/pr/8", echo: request.url }));

        const c = client(f);

        const ref = await c.createPullRequest(REPO, {

            title: "fix",

            head: "agentic-cicd/repair/job1",

            base: "main",

            body: "report"
        });

        assert.deepEqual(ref, { number: 8, htmlUrl: "https://github.test/pr/8" });

        const sent = JSON.parse(f.calls.at(-1)?.body ?? "{}") as Record<string, unknown>;

        assert.equal(sent.head, "agentic-cicd/repair/job1");

        await assert.rejects(c.createPullRequest(REPO, { title: "x", head: "main", base: "main", body: "" }), /must start with/);
    });

    it("posts check runs, statuses and comments", async () => {

        const f = fake(() => json(201, {}));

        const c = client(f);

        await c.createStatus(REPO, { headSha: "a".repeat(40), context: "agentic-cicd", state: "success", description: "ok" });

        await c.commentOnPR(REPO, 8, "report body");

        const check = f.calls.find((call) => call.url.endsWith("/check-runs"));

        const comment = f.calls.find((call) => call.url.endsWith("/issues/8/comments"));

        assert.ok(check && comment);

        const checkBody = JSON.parse(check.body ?? "{}") as Record<string, unknown>;

        assert.equal(checkBody.conclusion, "success");

        assert.equal(checkBody.head_sha, "a".repeat(40));

        assert.equal((JSON.parse(comment.body ?? "{}") as Record<string, unknown>).body, "report body");
    });

    it("rejects malformed repository names and ids before any request", async () => {

        const f = fake(() => json(200, {}));

        const c = client(f);

        await assert.rejects(c.listJobs({ fullName: "../etc" }, 1), /owner\/name/);

        await assert.rejects(c.listJobs({ fullName: "acme/.." }, 1), /owner\/name/);

        await assert.rejects(c.listJobs(REPO, -1), /positive/);

        assert.equal(f.calls.length, 0);
    });
});

describe("LiveGitHubClient error mapping", () => {

    const cases: Array<[number, Record<string, string>, string]> = [

        [401, {}, "unauthorized"],

        [403, {}, "forbidden"],

        [403, { "x-ratelimit-remaining": "0" }, "rate_limited"],

        [429, { "retry-after": "30" }, "rate_limited"],

        [404, {}, "not_found"],

        [422, {}, "validation"],

        [502, {}, "server"]
    ];

    for (const [status, headers, kind] of cases) {

        it(`maps ${status} ${JSON.stringify(headers)} to ${kind}`, async () => {

            const f = fake(() => json(status, { message: `Bearer ${INSTALL_TOKEN} denied` }, headers));

            await assert.rejects(

                client(f).getJobLogs(REPO, 3),

                (error: unknown) => {

                    assert.ok(error instanceof GitHubApiError);

                    assert.equal(error.kind, kind);

                    assert.equal(error.status, status);

                    // Tokens must not leak through GitHub's own message.
                    assert.ok(!error.message.includes(INSTALL_TOKEN));

                    return true;
                }
            );
        });
    }

    it("carries retry-after seconds", async () => {

        const f = fake(() => json(429, {}, { "retry-after": "12" }));

        await assert.rejects(

            client(f).listJobs(REPO, 1),

            (error: unknown) => error instanceof GitHubApiError && error.retryAfterSeconds === 12
        );
    });

    it("fails closed when the token exchange response has no token", async () => {

        const transport: Transport = async (request) =>

            request.url.endsWith("/installation") ? json(200, { id: 1 }) : json(201, {});

        await assert.rejects(client({ transport, calls: [] }).listJobs(REPO, 1), /no usable token/);
    });
});
