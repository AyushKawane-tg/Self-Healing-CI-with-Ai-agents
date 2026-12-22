import { spawn } from "node:child_process";

export const DEFAULT_MAX_OUTPUT_BYTES = 1024 * 1024;

const KILL_GRACE_MS = 1000;

export interface BoundedOptions {

    cwd: string;

    timeoutMs: number;

    maxOutputBytes?: number;

    env?: NodeJS.ProcessEnv;
}

export interface BoundedResult {

    exitCode: number | null;

    signal: NodeJS.Signals | null;

    timedOut: boolean;

    stdout: string;

    stderr: string;

    stdoutTruncated: boolean;

    stderrTruncated: boolean;

    error: string | null;

    durationMs: number;
}

interface Capture {

    chunks: Buffer[];

    bytes: number;

    truncated: boolean;
}

function createCapture(): Capture {

    return {
        chunks: [],
        bytes: 0,
        truncated: false
    };
}

function appendCapped(

    capture: Capture,

    chunk: Buffer,

    limit: number

): void {

    const room = limit - capture.bytes;

    if (chunk.length <= room) {

        capture.chunks.push(chunk);

        capture.bytes += chunk.length;

        return;
    }

    if (room > 0) {

        capture.chunks.push(chunk.subarray(0, room));

        capture.bytes += room;
    }

    // Keep reading the stream after the cap so the child never blocks
    // on a full pipe. The extra bytes are discarded.
    capture.truncated = true;
}

function captureText(capture: Capture): string {

    return Buffer.concat(capture.chunks).toString("utf8");
}

function killProcessTree(pid: number): Promise<void> {

    if (process.platform === "win32") {

        return new Promise((resolveKill) => {

            const killer = spawn(
                "taskkill",
                ["/T", "/F", "/PID", String(pid)],
                {
                    shell: false,
                    windowsHide: true,
                    stdio: "ignore"
                }
            );

            killer.on("error", () => resolveKill());

            killer.on("close", () => resolveKill());
        });
    }

    try {

        // The child was spawned detached, so its pid is a process group id.
        process.kill(-pid, "SIGKILL");

    } catch {

        // The group has already exited.
    }

    return Promise.resolve();
}

export function runBounded(

    command: string,

    args: readonly string[],

    options: BoundedOptions

): Promise<BoundedResult> {

    return new Promise((resolveResult) => {

        const startTime = Date.now();

        const limit = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;

        const stdout = createCapture();

        const stderr = createCapture();

        let timedOut = false;

        let spawnError: string | null = null;

        let settled = false;

        let graceTimer: NodeJS.Timeout | null = null;

        const finish = (

            exitCode: number | null,

            signal: NodeJS.Signals | null

        ): void => {

            if (settled) {

                return;
            }

            settled = true;

            clearTimeout(timer);

            if (graceTimer) {

                clearTimeout(graceTimer);
            }

            resolveResult({

                exitCode,

                signal,

                timedOut,

                stdout: captureText(stdout),

                stderr: captureText(stderr),

                stdoutTruncated: stdout.truncated,

                stderrTruncated: stderr.truncated,

                error: spawnError,

                durationMs: Date.now() - startTime
            });
        };

        const child = spawn(command, [...args], {

            cwd: options.cwd,

            env: options.env ?? process.env,

            shell: false,

            windowsHide: true,

            detached: process.platform !== "win32",

            stdio: ["ignore", "pipe", "pipe"]
        });

        const timer = setTimeout(() => {

            timedOut = true;

            const pid = child.pid;

            const killed = pid === undefined

                ? Promise.resolve()

                : killProcessTree(pid);

            // If the pipes stay open after the tree kill, resolve anyway
            // so the caller is never stuck waiting.
            void killed.then(() => {

                if (!settled) {

                    graceTimer = setTimeout(

                        () => finish(null, null),

                        KILL_GRACE_MS
                    );
                }
            });

        }, options.timeoutMs);

        child.stdout.on("data", (chunk: Buffer) => {

            appendCapped(stdout, chunk, limit);
        });

        child.stderr.on("data", (chunk: Buffer) => {

            appendCapped(stderr, chunk, limit);
        });

        child.on("error", (error) => {

            spawnError = error.message;

            // A spawn failure has no pid and may never emit "close".
            if (child.pid === undefined) {

                finish(null, null);
            }
        });

        child.on("close", (exitCode, signal) => {

            finish(exitCode, signal);
        });
    });
}
