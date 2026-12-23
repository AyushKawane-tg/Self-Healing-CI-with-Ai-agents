import { compareCodeUnits } from "../../utils/text.util.js";
// Port for the GitHub operations the repair pipeline needs. No live client exists
// yet. A live adapter needs a GitHub App (app ID, private key, installation), which
// is BLOCKED until that App is created. Tests use fakes or only build requests.

export type GitHubPermissionName =
    | "contents"
    | "pull_requests"
    | "checks"
    | "actions"
    | "metadata";

export type GitHubPermissionLevel = "read" | "write";

export type GitHubPermissionSet = Partial<Record<GitHubPermissionName, GitHubPermissionLevel>>;

export interface RepositoryRef {

    // Full name, for example "owner/name".
    fullName: string;
}

export interface GitHubJobSummary {

    id: number;

    name: string;

    status: string;

    conclusion: string | null;
}

export interface CreatePullRequestInput {

    title: string;

    head: string;

    base: string;

    body: string;
}

export interface PullRequestRef {

    number: number;

    htmlUrl: string;
}

export interface CreateStatusInput {

    headSha: string;

    // Shown as the check name.
    context: string;

    state: "pending" | "success" | "failure";

    description: string;
}

export interface GitHubPort {

    listJobs(repository: RepositoryRef, runId: number): Promise<GitHubJobSummary[]>;

    getJobLogs(repository: RepositoryRef, jobId: number): Promise<string>;

    createPullRequest(repository: RepositoryRef, input: CreatePullRequestInput): Promise<PullRequestRef>;

    // Creates a check run on the commit. Check runs need the checks permission.
    createStatus(repository: RepositoryRef, input: CreateStatusInput): Promise<void>;
}

// The smallest set the port needs. contents write covers pushing repair branches.
// pull_requests write covers opening PRs. checks write covers status reporting.
// actions read covers listing jobs and fetching logs. GitHub cannot scope write
// access to branch name prefixes. The token can write to any branch the App can see, so
// protected branches must also carry branch protection rules in each repository.
export const MINIMUM_GITHUB_PERMISSIONS: Readonly<GitHubPermissionSet> = Object.freeze({

    contents: "write",

    pull_requests: "write",

    checks: "write",

    actions: "read",

    metadata: "read"
});

const REPOSITORY_NAME_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

export interface InstallationTokenRequest {

    // Repository names without the owner. GitHub's token endpoint takes these.
    repositories: string[];

    permissions: GitHubPermissionSet;
}

// Builds the body for POST /app/installations/{id}/access_tokens. Fails closed on an
// empty or invalid repository list, so a token is never requested for every repository.
export function buildInstallationTokenRequest(

    repositoryNames: readonly string[]

): InstallationTokenRequest {

    if (repositoryNames.length === 0) {

        throw new Error("At least one repository is required. An empty list would not limit the token.");
    }

    for (const name of repositoryNames) {

        if (!REPOSITORY_NAME_PATTERN.test(name)) {

            throw new Error("Repository names must be 1 to 100 letters, digits, '.', '-' or '_'");
        }
    }

    return {

        repositories: [...new Set(repositoryNames)].sort(compareCodeUnits),

        permissions: { ...MINIMUM_GITHUB_PERMISSIONS }
    };
}
