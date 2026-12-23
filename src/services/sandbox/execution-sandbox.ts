import type { BoundedOptions, BoundedResult } from "../../utils/process.util.js";
import type { AllowlistDecision } from "../execution-allowlist.js";

// Runs a process and returns its bounded result. runBounded is the production
// implementation. Tests inject a fake so no process starts.
export type ProcessRunner = (
    command: string,
    args: readonly string[],
    options: BoundedOptions
) => Promise<BoundedResult>;

export interface SandboxCommand {
    // Executable and arguments, run without a shell.
    command: string;
    args: readonly string[];
    // Absolute path of the workspace that holds the repaired files.
    workspacePath: string;
    // Absolute path of a writable output directory. Docker mounts it at /output.
    outputPath?: string;
    timeoutMs: number;
}

export type SandboxKind = "host-allowlist" | "docker";

export interface SandboxRunResult {
    // True only when the command ran. A refusal never ran anything.
    executed: boolean;
    sandbox: SandboxKind;
    refusal: string | null;
    exitCode: number | null;
    timedOut: boolean;
    stdout: string;
    stderr: string;
}

export interface ExecutionSandbox {
    readonly kind: SandboxKind;
    run(command: SandboxCommand): Promise<SandboxRunResult>;
}

export function refusal(sandbox: SandboxKind, reason: string): SandboxRunResult {
    return {
        executed: false,
        sandbox,
        refusal: reason,
        exitCode: null,
        timedOut: false,
        stdout: "",
        stderr: ""
    };
}

export function fromBounded(sandbox: SandboxKind, result: BoundedResult): SandboxRunResult {
    return {
        // A spawn error means the process never started.
        executed: result.error === null,
        sandbox,
        refusal: result.error === null ? null : `Process could not start: ${result.error}`,
        exitCode: result.exitCode,
        timedOut: result.timedOut,
        stdout: result.stdout,
        stderr: result.stderr
    };
}

export interface SandboxPolicy {
    // Outcome of the host allowlist gate for this repair.
    allowlist: AllowlistDecision;
}

export interface SandboxDeps {
    runner: ProcessRunner;
    // Null when Docker is not available (probe failed or never ran).
    docker: ExecutionSandbox | null;
    // Executables the host sandbox may start.
    hostExecutables?: readonly string[];
}

export type SandboxSelection =
    | { ok: true; sandbox: ExecutionSandbox }
    | { ok: false; reason: string };
