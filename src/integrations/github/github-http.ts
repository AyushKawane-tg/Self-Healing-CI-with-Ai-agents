import { redact } from "../../utils/redact.util.js";

// The client talks to GitHub only through a Transport. Tests pass a fake. Only the
// composition root may build the fetch transport, which is the one code path that can
// reach the network. Nothing in the unit tests calls it.

export const GITHUB_API_URL = "https://api.github.com";

export const GITHUB_API_VERSION = "2022-11-28";

export interface TransportRequest {

    method: "GET" | "POST";

    // Absolute URL.
    url: string;

    headers: Record<string, string>;

    body?: string;
}

export interface TransportResponse {

    status: number;

    // Header names are lowercase.
    headers: Record<string, string>;

    body: string;
}

export type Transport = (request: TransportRequest) => Promise<TransportResponse>;

export function createFetchTransport(timeoutMs = 30000): Transport {

    return async (request) => {

        const response = await fetch(request.url, {

            method: request.method,

            headers: request.headers,

            body: request.body,

            signal: AbortSignal.timeout(timeoutMs)
        });

        const headers: Record<string, string> = {};

        response.headers.forEach((value, name) => {

            headers[name.toLowerCase()] = value;
        });

        return {

            status: response.status,

            headers,

            body: await response.text()
        };
    };
}

export type GitHubErrorKind =
    | "unauthorized"
    | "forbidden"
    | "rate_limited"
    | "not_found"
    | "validation"
    | "server"
    | "unexpected";

export class GitHubApiError extends Error {

    readonly kind: GitHubErrorKind;

    readonly status: number;

    // Seconds to wait, when GitHub said so.
    readonly retryAfterSeconds: number | null;

    constructor(

        kind: GitHubErrorKind,

        status: number,

        message: string,

        retryAfterSeconds: number | null = null
    ) {

        super(message);

        this.name = "GitHubApiError";

        this.kind = kind;

        this.status = status;

        this.retryAfterSeconds = retryAfterSeconds;
    }
}

function apiMessage(body: string): string {

    try {

        const parsed: unknown = JSON.parse(body);

        if (typeof parsed === "object" && parsed !== null && "message" in parsed) {

            const message = (parsed as { message: unknown }).message;

            if (typeof message === "string") {

                return message.slice(0, 300);
            }
        }

    } catch {

        // Not JSON. Fall through.
    }

    return "";
}

// Maps a non-2xx response to a typed error. The message carries the status and
// GitHub's own message, passed through redact(). It never carries request headers.
export function mapGitHubError(

    response: TransportResponse,

    what: string

): GitHubApiError {

    const { status } = response;

    const remaining = response.headers["x-ratelimit-remaining"];

    const retryAfter = Number(response.headers["retry-after"]);

    const retrySeconds = Number.isFinite(retryAfter) ? retryAfter : null;

    let kind: GitHubErrorKind = "unexpected";

    if (status === 401) {

        kind = "unauthorized";

    } else if (status === 429 || (status === 403 && (remaining === "0" || retrySeconds !== null))) {

        kind = "rate_limited";

    } else if (status === 403) {

        kind = "forbidden";

    } else if (status === 404) {

        kind = "not_found";

    } else if (status === 422) {

        kind = "validation";

    } else if (status >= 500) {

        kind = "server";
    }

    const detail = redact(apiMessage(response.body));

    return new GitHubApiError(

        kind,

        status,

        `GitHub ${what} failed with ${status} (${kind})${detail === "" ? "" : `: ${detail}`}`,

        retrySeconds
    );
}
