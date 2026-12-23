import { stripTrailingSlashes } from "../utils/text.util.js";
import {
    runBounded,
    type BoundedOptions,
    type BoundedResult
} from "../utils/process.util.js";

import {
    blocked,
    failed,
    minimalEnv,
    passed
} from "../validators/shared.js";

import type {
    ValidationOutcome
} from "../validators/types.js";

const SCANNER_TIMEOUT_MS = 300000;

const DEFAULT_POLL_INTERVAL_MS = 2000;

const DEFAULT_POLL_TIMEOUT_MS = 120000;

const HTTP_TIMEOUT_MS = 15000;

export type ProcessRunner = (

    command: string,

    args: readonly string[],

    options: BoundedOptions

) => Promise<BoundedResult>;

export interface HttpResponse {

    ok: boolean;

    status: number;

    json(): Promise<unknown>;
}

// Shaped like the subset of fetch that this service uses.
export type HttpClient = (

    url: string,

    init: { headers: Record<string, string> }

) => Promise<HttpResponse>;

export interface SonarDeps {

    runner: ProcessRunner;

    http: HttpClient;

    sleep: (ms: number) => Promise<void>;

    now: () => number;

    scannerCommand: string;

    pollIntervalMs: number;

    pollTimeoutMs: number;
}

export interface SonarRequest {

    hostUrl: string;

    token: string;

    projectKey: string;

    workspacePath: string;
}

// Real dependencies. Built only by the composition root, never by tests.
export function createDefaultSonarDeps(

    env: NodeJS.ProcessEnv = process.env

): SonarDeps {

    return {

        runner: runBounded,

        http: (url, init) => fetch(url, {

            headers: init.headers,

            signal: AbortSignal.timeout(HTTP_TIMEOUT_MS)
        }),

        sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),

        now: () => Date.now(),

        scannerCommand: env.SONAR_SCANNER_PATH?.trim() || "sonar-scanner",

        pollIntervalMs: DEFAULT_POLL_INTERVAL_MS,

        pollTimeoutMs: DEFAULT_POLL_TIMEOUT_MS
    };
}

function scrub(text: string, token: string): string {

    return token.length > 0

        ? text.split(token).join("[redacted]")

        : text;
}

function describeError(error: unknown, token: string): string {

    return scrub(

        error instanceof Error ? error.message : String(error),

        token
    );
}

function field(value: unknown, key: string): unknown {

    return typeof value === "object" && value !== null

        ? (value as Record<string, unknown>)[key]

        : undefined;
}

// The scanner prints the report-processing URL, which carries the task id.
export function parseCeTaskId(output: string): string | null {

    const match = output.match(/\/api\/ce\/task\?id=([A-Za-z0-9_-]+)/);

    return match?.[1] ?? null;
}

// Runs the scanner on the patched workspace, waits for the compute-engine
// task, and reads the quality gate for that analysis. The token travels in the
// child environment and an Authorization header, never in arguments or output.
export async function runSonarAnalysis(

    request: SonarRequest,

    deps: SonarDeps

): Promise<ValidationOutcome> {

    const { token } = request;

    const host = stripTrailingSlashes(request.hostUrl);

    const authorization = `Basic ${Buffer.from(`${token}:`).toString("base64")}`;

    const headers = { Authorization: authorization };

    const scan = await deps.runner(

        deps.scannerCommand,

        [
            `-Dsonar.host.url=${host}`,

            `-Dsonar.projectKey=${request.projectKey}`,

            "-Dsonar.sources=."
        ],

        {
            cwd: request.workspacePath,

            timeoutMs: SCANNER_TIMEOUT_MS,

            env: {

                ...minimalEnv(),

                SONAR_TOKEN: token
            }
        }
    );

    if (scan.timedOut) {

        return blocked(
            `Sonar scanner timed out after ${SCANNER_TIMEOUT_MS} ms`
        );
    }

    if (scan.error) {

        return blocked(
            `Sonar scanner could not run: ${scrub(scan.error, token)}`
        );
    }

    if (scan.exitCode !== 0) {

        return failed(`Sonar scanner exited with code ${scan.exitCode}`);
    }

    const taskId = parseCeTaskId(`${scan.stdout}\n${scan.stderr}`);

    if (!taskId) {

        return blocked("Sonar scanner output has no compute engine task id");
    }

    const deadline = deps.now() + deps.pollTimeoutMs;

    let analysisId: string | null = null;

    while (analysisId === null) {

        let response: HttpResponse;

        try {

            response = await deps.http(

                `${host}/api/ce/task?id=${encodeURIComponent(taskId)}`,

                { headers }
            );

        } catch (error) {

            return blocked(
                `SonarQube task request failed: ${describeError(error, token)}`
            );
        }

        if (!response.ok) {

            return blocked(
                `SonarQube task request returned HTTP ${response.status}`
            );
        }

        const task = field(await response.json(), "task");

        const status = field(task, "status");

        if (status === "SUCCESS") {

            const id = field(task, "analysisId");

            if (typeof id !== "string" || id.length === 0) {

                return blocked("SonarQube task has no analysis id");
            }

            analysisId = id;

            break;
        }

        if (status === "FAILED" || status === "CANCELED") {

            return failed(`SonarQube analysis task ${String(status).toLowerCase()}`);
        }

        if (status !== "PENDING" && status !== "IN_PROGRESS") {

            return blocked("SonarQube task returned an unknown status");
        }

        if (deps.now() + deps.pollIntervalMs > deadline) {

            return blocked(
                `SonarQube analysis not finished after ${deps.pollTimeoutMs} ms`
            );
        }

        await deps.sleep(deps.pollIntervalMs);
    }

    let gateResponse: HttpResponse;

    try {

        gateResponse = await deps.http(

            `${host}/api/qualitygates/project_status?analysisId=${encodeURIComponent(analysisId)}`,

            { headers }
        );

    } catch (error) {

        return blocked(
            `SonarQube quality gate request failed: ${describeError(error, token)}`
        );
    }

    if (!gateResponse.ok) {

        return blocked(
            `SonarQube quality gate request returned HTTP ${gateResponse.status}`
        );
    }

    const gateStatus = field(

        field(await gateResponse.json(), "projectStatus"),

        "status"
    );

    if (gateStatus === "OK") {

        return passed("SonarQube quality gate OK");
    }

    if (gateStatus === "WARN") {

        return passed("SonarQube quality gate WARN (no failing condition)");
    }

    if (gateStatus === "ERROR") {

        return failed("SonarQube quality gate ERROR");
    }

    return blocked("SonarQube quality gate returned no usable status");
}
