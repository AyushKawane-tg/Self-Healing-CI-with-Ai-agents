import { createAppJwt } from "./github-app-auth.js";

import {
    GITHUB_API_URL,
    GITHUB_API_VERSION,
    GitHubApiError,
    mapGitHubError,
    type Transport,
    type TransportRequest,
    type TransportResponse
} from "./github-http.js";

import {
    buildInstallationTokenRequest,
    type CreatePullRequestInput,
    type CreateStatusInput,
    type GitHubJobSummary,
    type GitHubPort,
    type PullRequestRef,
    type RepositoryRef
} from "./github.port.js";

import { REPAIR_BRANCH_PREFIX } from "./workflow-run-parser.js";

import { boundLog, redact } from "../../utils/redact.util.js";

// Live GitHub client. It has no merge, deploy, or branch deletion method. It never touches
// the network itself: every call goes through the injected Transport.

// GitHub owners are letters, digits and hyphens. A name of "." or ".." would traverse the URL path.
const REPOSITORY_PATTERN = /^[A-Za-z0-9-]{1,39}\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;

const PER_PAGE = 100;

const MAX_PAGES = 10;

const TOKEN_REFRESH_MARGIN_MS = 60000;

const MAX_LOG_HEAD_CHARS = 20000;

const MAX_LOG_TAIL_CHARS = 60000;

const MAX_BODY_CHARS = 60000;

export interface LiveGitHubClientOptions {

    appId: string;

    privateKey: string;

    transport: Transport;

    clock?: () => number;

    apiUrl?: string;
}

export interface GitHubStepSummary {

    number: number;

    name: string;

    status: string;

    conclusion: string | null;
}

export interface GitHubJobWithSteps extends GitHubJobSummary {

    steps: GitHubStepSummary[];
}

export interface CreateCheckRunInput {

    headSha: string;

    name: string;

    conclusion: "success" | "failure" | "neutral";

    title: string;

    summary: string;
}

interface CachedToken {

    token: string;

    expiresAtMs: number;
}

function record(value: unknown): Record<string, unknown> {

    return typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
}

function str(value: unknown, fallback = ""): string {

    return typeof value === "string" ? value : fallback;
}

function num(value: unknown): number {

    return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function splitRepository(repository: RepositoryRef): { owner: string; name: string } {

    if (!REPOSITORY_PATTERN.test(repository.fullName)) {

        throw new Error("repository must be in owner/name form");
    }

    const [owner = "", name = ""] = repository.fullName.split("/");

    return { owner, name };
}

function parseJson(response: TransportResponse, what: string): Record<string, unknown> {

    try {

        return record(JSON.parse(response.body));

    } catch {

        throw new GitHubApiError("unexpected", response.status, `GitHub ${what} returned a body that is not JSON`);
    }
}

export class LiveGitHubClient implements GitHubPort {

    private readonly tokens = new Map<string, CachedToken>();

    private readonly clock: () => number;

    private readonly apiUrl: string;

    constructor(private readonly options: LiveGitHubClientOptions) {

        this.clock = options.clock ?? Date.now;

        this.apiUrl = options.apiUrl ?? GITHUB_API_URL;
    }

    private async send(

        request: Omit<TransportRequest, "url" | "headers"> & { path: string },

        bearer: string,

        what: string,

        accept = "application/vnd.github+json"
    ): Promise<TransportResponse> {

        const response = await this.options.transport({

            method: request.method,

            url: `${this.apiUrl}${request.path}`,

            headers: {

                accept,

                authorization: `Bearer ${bearer}`,

                "x-github-api-version": GITHUB_API_VERSION,

                "user-agent": "agentic-cicd",

                ...(request.body === undefined ? {} : { "content-type": "application/json" })
            },

            ...(request.body === undefined ? {} : { body: request.body })
        });

        if (response.status < 200 || response.status >= 300) {

            throw mapGitHubError(response, what);
        }

        return response;
    }

    private appJwt(): string {

        return createAppJwt({

            appId: this.options.appId,

            privateKey: this.options.privateKey,

            nowMs: this.clock()
        });
    }

    // Returns an installation token limited to this repository and the minimum permissions.
    // Tokens are cached until one minute before they expire.
    async getInstallationToken(repository: RepositoryRef): Promise<string> {

        const { owner, name } = splitRepository(repository);

        const cached = this.tokens.get(repository.fullName);

        if (cached !== undefined && cached.expiresAtMs - TOKEN_REFRESH_MARGIN_MS > this.clock()) {

            return cached.token;
        }

        const jwt = this.appJwt();

        const installation = parseJson(

            await this.send({ method: "GET", path: `/repos/${owner}/${name}/installation` }, jwt, "installation lookup"),

            "installation lookup"
        );

        const installationId = num(installation.id);

        if (installationId <= 0) {

            throw new GitHubApiError("unexpected", 200, "GitHub installation lookup returned no installation ID");
        }

        const created = parseJson(

            await this.send(

                {
                    method: "POST",

                    path: `/app/installations/${installationId}/access_tokens`,

                    body: JSON.stringify(buildInstallationTokenRequest([name]))
                },

                jwt,

                "installation token exchange"
            ),

            "installation token exchange"
        );

        const token = str(created.token);

        const expiresAtMs = Date.parse(str(created.expires_at));

        if (token === "" || Number.isNaN(expiresAtMs)) {

            throw new GitHubApiError("unexpected", 200, "GitHub token exchange returned no usable token");
        }

        this.tokens.set(repository.fullName, { token, expiresAtMs });

        return token;
    }

    private async paged(

        repository: RepositoryRef,

        path: string,

        key: string,

        what: string
    ): Promise<Record<string, unknown>[]> {

        const token = await this.getInstallationToken(repository);

        const items: Record<string, unknown>[] = [];

        for (let page = 1; page <= MAX_PAGES; page += 1) {

            const body = parseJson(

                await this.send({ method: "GET", path: `${path}?per_page=${PER_PAGE}&page=${page}` }, token, what),

                what
            );

            const list = Array.isArray(body[key]) ? (body[key] as unknown[]).map(record) : [];

            items.push(...list);

            if (list.length < PER_PAGE || items.length >= num(body.total_count)) {

                break;
            }
        }

        return items;
    }

    async listJobsWithSteps(repository: RepositoryRef, runId: number): Promise<GitHubJobWithSteps[]> {

        const { owner, name } = splitRepository(repository);

        if (!Number.isSafeInteger(runId) || runId <= 0) {

            throw new Error("runId must be a positive integer");
        }

        const jobs = await this.paged(repository, `/repos/${owner}/${name}/actions/runs/${runId}/jobs`, "jobs", "job listing");

        return jobs.map((job) => ({

            id: num(job.id),

            name: str(job.name),

            status: str(job.status),

            conclusion: typeof job.conclusion === "string" ? job.conclusion : null,

            steps: (Array.isArray(job.steps) ? job.steps.map(record) : []).map((step) => ({

                number: num(step.number),

                name: str(step.name),

                status: str(step.status),

                conclusion: typeof step.conclusion === "string" ? step.conclusion : null
            }))
        }));
    }

    async listJobs(repository: RepositoryRef, runId: number): Promise<GitHubJobSummary[]> {

        const jobs = await this.listJobsWithSteps(repository, runId);

        return jobs.map(({ id, name, status, conclusion }) => ({ id, name, status, conclusion }));
    }

    // Jobs that failed, each with its failed steps only.
    async listFailedJobs(repository: RepositoryRef, runId: number): Promise<GitHubJobWithSteps[]> {

        const jobs = await this.listJobsWithSteps(repository, runId);

        return jobs

            .filter((job) => job.conclusion === "failure")

            .map((job) => ({ ...job, steps: job.steps.filter((step) => step.conclusion === "failure") }));
    }

    // Returns the job log, redacted and bounded. GitHub answers with a redirect to the log
    // file, which the default fetch transport follows.
    async downloadJobLogs(repository: RepositoryRef, jobId: number): Promise<string> {

        const { owner, name } = splitRepository(repository);

        if (!Number.isSafeInteger(jobId) || jobId <= 0) {

            throw new Error("jobId must be a positive integer");
        }

        const token = await this.getInstallationToken(repository);

        const response = await this.send(

            { method: "GET", path: `/repos/${owner}/${name}/actions/jobs/${jobId}/logs` },

            token,

            "job log download",

            "application/vnd.github+json"
        );

        return boundLog(redact(response.body), MAX_LOG_HEAD_CHARS, MAX_LOG_TAIL_CHARS);
    }

    getJobLogs(repository: RepositoryRef, jobId: number): Promise<string> {

        return this.downloadJobLogs(repository, jobId);
    }

    async createPullRequest(repository: RepositoryRef, input: CreatePullRequestInput): Promise<PullRequestRef> {

        const { owner, name } = splitRepository(repository);

        if (!input.head.startsWith(REPAIR_BRANCH_PREFIX)) {

            throw new Error(`pull request head must start with ${REPAIR_BRANCH_PREFIX}`);
        }

        const token = await this.getInstallationToken(repository);

        const created = parseJson(

            await this.send(

                {
                    method: "POST",

                    path: `/repos/${owner}/${name}/pulls`,

                    body: JSON.stringify({

                        title: input.title.slice(0, 256),

                        head: input.head,

                        base: input.base,

                        body: redact(input.body).slice(0, MAX_BODY_CHARS),

                        maintainer_can_modify: false,

                        draft: false
                    })
                },

                token,

                "pull request creation"
            ),

            "pull request creation"
        );

        const number = num(created.number);

        if (number <= 0) {

            throw new GitHubApiError("unexpected", 201, "GitHub pull request creation returned no number");
        }

        return { number, htmlUrl: str(created.html_url) };
    }

    async createCheckRun(repository: RepositoryRef, input: CreateCheckRunInput): Promise<void> {

        const { owner, name } = splitRepository(repository);

        const token = await this.getInstallationToken(repository);

        await this.send(

            {
                method: "POST",

                path: `/repos/${owner}/${name}/check-runs`,

                body: JSON.stringify({

                    name: input.name,

                    head_sha: input.headSha,

                    status: "completed",

                    conclusion: input.conclusion,

                    output: {

                        title: input.title.slice(0, 256),

                        summary: redact(input.summary).slice(0, MAX_BODY_CHARS)
                    }
                })
            },

            token,

            "check run creation"
        );
    }

    async createStatus(repository: RepositoryRef, input: CreateStatusInput): Promise<void> {

        // A pending state has no completed check run, so it is reported as neutral.
        const conclusion = input.state === "success" ? "success" : input.state === "failure" ? "failure" : "neutral";

        await this.createCheckRun(repository, {

            headSha: input.headSha,

            name: input.context,

            conclusion,

            title: input.context,

            summary: input.description
        });
    }

    async commentOnPR(repository: RepositoryRef, pullNumber: number, body: string): Promise<void> {

        const { owner, name } = splitRepository(repository);

        if (!Number.isSafeInteger(pullNumber) || pullNumber <= 0) {

            throw new Error("pullNumber must be a positive integer");
        }

        const token = await this.getInstallationToken(repository);

        await this.send(

            {
                method: "POST",

                path: `/repos/${owner}/${name}/issues/${pullNumber}/comments`,

                body: JSON.stringify({ body: redact(body).slice(0, MAX_BODY_CHARS) })
            },

            token,

            "pull request comment"
        );
    }
}

export interface LiveGitHubEnv {

    GITHUB_APP_ID?: string | undefined;

    GITHUB_APP_PRIVATE_KEY?: string | undefined;
}

// Fails closed. Throws, naming the variables only, when app credentials are missing.
export function createLiveGitHubClient(

    env: LiveGitHubEnv,

    deps: { transport: Transport; clock?: () => number; apiUrl?: string }

): LiveGitHubClient {

    const appId = env.GITHUB_APP_ID?.trim() ?? "";

    const privateKey = env.GITHUB_APP_PRIVATE_KEY?.trim() ?? "";

    if (appId === "" || privateKey === "") {

        throw new Error("GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY are required for the live GitHub client");
    }

    // Validate the pair now so a bad key fails at startup, not on the first repair.
    createAppJwt({ appId, privateKey, nowMs: (deps.clock ?? Date.now)() });

    return new LiveGitHubClient({ appId, privateKey, ...deps });
}
