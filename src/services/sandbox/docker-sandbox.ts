import {
    fromBounded,
    refusal,
    type ExecutionSandbox,
    type ProcessRunner,
    type SandboxCommand,
    type SandboxRunResult
} from "./execution-sandbox.js";

export const DOCKER_PROBE_TIMEOUT_MS = 5000;

export interface DockerSandboxConfig {
    image: string;
    pidsLimit: number;
    // Docker --memory value, for example "512m".
    memory: string;
    // Docker --cpus value, for example "1".
    cpus: string;
    // Non-root uid:gid.
    user: string;
}

export const DEFAULT_DOCKER_CONFIG: DockerSandboxConfig = {
    image: "node:22-alpine",
    pidsLimit: 128,
    memory: "512m",
    cpus: "1",
    user: "10001:10001"
};

const IMAGE_PATTERN = /^[a-z0-9][a-z0-9._\-/:@]*$/;
const MEMORY_PATTERN = /^\d+[kmg]?$/i;
const CPUS_PATTERN = /^\d+(\.\d+)?$/;
const USER_PATTERN = /^(\d+):(\d+)$/;
// A host path may hold one drive-letter colon and no other mount syntax.
const MOUNT_PATH_PATTERN = /^(?:[A-Za-z]:)?[^:,\r\n\0]+$/;

export function validateDockerConfig(config: DockerSandboxConfig): string | null {
    if (!IMAGE_PATTERN.test(config.image)) {
        return "Docker image name is not valid";
    }
    if (!Number.isInteger(config.pidsLimit) || config.pidsLimit < 1) {
        return "pidsLimit must be a positive integer";
    }
    if (!MEMORY_PATTERN.test(config.memory)) {
        return "memory must look like 512m";
    }
    if (!CPUS_PATTERN.test(config.cpus)) {
        return "cpus must be a number";
    }
    const user = USER_PATTERN.exec(config.user);
    if (user === null || Number(user[1]) === 0) {
        return "user must be a non-root uid:gid";
    }
    return null;
}

// Builds the docker argument list from a fixed template. The caller passes the
// list to a process runner with no shell. Returns an error string when a path or
// the config could change the mount or option syntax.
export function buildDockerArgs(
    config: DockerSandboxConfig,
    command: SandboxCommand
): { args: string[] } | { error: string } {
    const configError = validateDockerConfig(config);
    if (configError !== null) {
        return { error: configError };
    }
    const mountPaths = [command.workspacePath, command.outputPath].filter(
        (value): value is string => value !== undefined
    );
    for (const path of mountPaths) {
        if (!MOUNT_PATH_PATTERN.test(path)) {
            return { error: "Mount path contains characters that change docker mount syntax" };
        }
    }
    const args = [
        "run",
        "--rm",
        "--network", "none",
        "--read-only",
        "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges",
        "--pids-limit", String(config.pidsLimit),
        "--memory", config.memory,
        "--cpus", config.cpus,
        "--user", config.user,
        "-v", `${command.workspacePath}:/workspace:ro`
    ];
    if (command.outputPath !== undefined) {
        args.push("-v", `${command.outputPath}:/output:rw`);
    }
    args.push("-w", "/workspace", config.image, command.command, ...command.args);
    return { args };
}

export interface DockerProbeResult {
    available: boolean;
    // Server version when available. Otherwise the reason, with no secrets.
    detail: string;
}

// Asks the docker server for its version with a 5 second limit. A missing CLI,
// a stopped daemon, and a timeout all report available: false.
export async function probeDocker(
    runner: ProcessRunner,
    cwd: string
): Promise<DockerProbeResult> {
    const result = await runner(
        "docker",
        ["version", "--format", "{{.Server.Version}}"],
        { cwd, timeoutMs: DOCKER_PROBE_TIMEOUT_MS }
    );
    if (result.error !== null) {
        return { available: false, detail: `docker could not start: ${result.error}` };
    }
    if (result.timedOut) {
        return { available: false, detail: "docker version timed out after 5 seconds" };
    }
    const version = result.stdout.trim();
    if (result.exitCode === 0 && version !== "") {
        return { available: true, detail: version };
    }
    const firstLine = result.stderr.trim().split(/\r?\n/)[0] ?? "";
    return { available: false, detail: firstLine || `docker exited with code ${result.exitCode}` };
}

export class DockerSandbox implements ExecutionSandbox {
    readonly kind = "docker" as const;

    constructor(
        private readonly runner: ProcessRunner,
        private readonly config: DockerSandboxConfig = DEFAULT_DOCKER_CONFIG
    ) {}

    async run(command: SandboxCommand): Promise<SandboxRunResult> {
        const built = buildDockerArgs(this.config, command);
        if ("error" in built) {
            return refusal(this.kind, `Docker execution refused: ${built.error}`);
        }
        const result = await this.runner("docker", built.args, {
            cwd: command.workspacePath,
            timeoutMs: command.timeoutMs
        });
        return fromBounded(this.kind, result);
    }
}
