import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
    buildDockerArgs,
    DEFAULT_DOCKER_CONFIG,
    DockerSandbox,
    DOCKER_PROBE_TIMEOUT_MS,
    probeDocker,
    validateDockerConfig
} from "../../src/services/sandbox/docker-sandbox.js";
import {
    HostAllowlistSandbox
} from "../../src/services/sandbox/host-allowlist-sandbox.js";
import {
    selectSandbox
} from "../../src/services/sandbox/select-sandbox.js";
import type {
    ProcessRunner,
    SandboxCommand
} from "../../src/services/sandbox/execution-sandbox.js";
import type { BoundedResult } from "../../src/utils/process.util.js";

const COMMAND: SandboxCommand = {
    command: "node",
    args: ["--test"],
    workspacePath: "/tmp/ws-1",
    outputPath: "/tmp/out-1",
    timeoutMs: 1000
};

function bounded(overrides: Partial<BoundedResult> = {}): BoundedResult {
    return {
        exitCode: 0,
        signal: null,
        timedOut: false,
        stdout: "",
        stderr: "",
        stdoutTruncated: false,
        stderrTruncated: false,
        error: null,
        durationMs: 1,
        ...overrides
    };
}

interface RunnerCall {
    command: string;
    args: readonly string[];
    timeoutMs: number;
}

function fakeRunner(result: BoundedResult = bounded()): { runner: ProcessRunner; calls: RunnerCall[] } {
    const calls: RunnerCall[] = [];
    return {
        calls,
        runner: (command, args, options) => {
            calls.push({ command, args, timeoutMs: options.timeoutMs });
            return Promise.resolve(result);
        }
    };
}

const ALLOWED = { allowed: true, reason: "pinned correction" };
const DENIED = { allowed: false, reason: "unauthorized changed file: package.json" };

describe("buildDockerArgs", () => {
    it("contains every isolation flag with a read-only workspace mount", () => {
        const built = buildDockerArgs(DEFAULT_DOCKER_CONFIG, COMMAND);
        assert.ok("args" in built);
        const args = built.args;
        const pair = (flag: string): string | undefined => args[args.indexOf(flag) + 1];
        assert.equal(args[0], "run");
        assert.ok(args.includes("--rm"));
        assert.equal(pair("--network"), "none");
        assert.ok(args.includes("--read-only"));
        assert.equal(pair("--cap-drop"), "ALL");
        assert.equal(pair("--security-opt"), "no-new-privileges");
        assert.equal(pair("--pids-limit"), "128");
        assert.equal(pair("--memory"), "512m");
        assert.equal(pair("--cpus"), "1");
        assert.equal(pair("--user"), "10001:10001");
        assert.ok(args.includes("/tmp/ws-1:/workspace:ro"));
        assert.ok(args.includes("/tmp/out-1:/output:rw"));
        assert.equal(pair("-w"), "/workspace");
        // The image comes right before the command and its arguments.
        assert.equal(args[args.length - 3], "node:22-alpine");
        assert.equal(args[args.length - 2], "node");
        assert.equal(args[args.length - 1], "--test");
    });

    it("omits the output mount when no output path is given", () => {
        const built = buildDockerArgs(DEFAULT_DOCKER_CONFIG, { ...COMMAND, outputPath: undefined });
        assert.ok("args" in built);
        assert.equal(built.args.some(arg => arg.endsWith(":/output:rw")), false);
    });

    it("refuses root users, bad images and mount-syntax paths", () => {
        assert.match(validateDockerConfig({ ...DEFAULT_DOCKER_CONFIG, user: "0:0" }) ?? "", /non-root/);
        assert.match(validateDockerConfig({ ...DEFAULT_DOCKER_CONFIG, user: "root" }) ?? "", /non-root/);
        assert.match(validateDockerConfig({ ...DEFAULT_DOCKER_CONFIG, image: "x --privileged" }) ?? "", /image/);
        assert.match(validateDockerConfig({ ...DEFAULT_DOCKER_CONFIG, pidsLimit: 0 }) ?? "", /pidsLimit/);
        for (const workspacePath of ["/a:/etc:rw", "/a,b", "/a\nb"]) {
            const built = buildDockerArgs(DEFAULT_DOCKER_CONFIG, { ...COMMAND, workspacePath });
            assert.ok("error" in built, workspacePath);
        }
        const windows = buildDockerArgs(DEFAULT_DOCKER_CONFIG, { ...COMMAND, workspacePath: "C:\\tmp\\ws" });
        assert.ok("args" in windows);
    });
});

describe("DockerSandbox", () => {
    it("runs docker through the injected runner with no shell string", async () => {
        const { runner, calls } = fakeRunner(bounded({ stdout: "ok" }));
        const result = await new DockerSandbox(runner).run(COMMAND);
        assert.equal(calls.length, 1);
        assert.equal(calls[0]?.command, "docker");
        assert.ok(calls[0]?.args.includes("--network"));
        assert.equal(result.executed, true);
        assert.equal(result.sandbox, "docker");
        assert.equal(result.stdout, "ok");
    });

    it("refuses without running when the config is unsafe", async () => {
        const { runner, calls } = fakeRunner();
        const result = await new DockerSandbox(runner, { ...DEFAULT_DOCKER_CONFIG, user: "0:0" }).run(COMMAND);
        assert.equal(calls.length, 0);
        assert.equal(result.executed, false);
        assert.match(result.refusal ?? "", /refused/);
    });
});

describe("probeDocker", () => {
    it("reports the server version with a 5 second limit", async () => {
        const { runner, calls } = fakeRunner(bounded({ stdout: "27.1.0\n" }));
        assert.deepEqual(await probeDocker(runner, "."), { available: true, detail: "27.1.0" });
        assert.equal(calls[0]?.timeoutMs, DOCKER_PROBE_TIMEOUT_MS);
        assert.equal(DOCKER_PROBE_TIMEOUT_MS, 5000);
    });

    it("reports unavailable for a stopped daemon, a timeout and a missing CLI", async () => {
        const stopped = await probeDocker(fakeRunner(bounded({ exitCode: 1, stderr: "failed to connect to the docker API\nmore" })).runner, ".");
        assert.deepEqual(stopped, { available: false, detail: "failed to connect to the docker API" });
        const timedOut = await probeDocker(fakeRunner(bounded({ exitCode: null, timedOut: true })).runner, ".");
        assert.equal(timedOut.available, false);
        const missing = await probeDocker(fakeRunner(bounded({ exitCode: null, error: "spawn docker ENOENT" })).runner, ".");
        assert.equal(missing.available, false);
        assert.match(missing.detail, /ENOENT/);
    });
});

describe("HostAllowlistSandbox", () => {
    it("runs an allowlisted repair with an allowed executable", async () => {
        const { runner, calls } = fakeRunner();
        const result = await new HostAllowlistSandbox(ALLOWED, runner).run(COMMAND);
        assert.equal(result.executed, true);
        assert.equal(calls.length, 1);
    });

    it("refuses a denied repair and a non-listed executable without running", async () => {
        const { runner, calls } = fakeRunner();
        const denied = await new HostAllowlistSandbox(DENIED, runner).run(COMMAND);
        const other = await new HostAllowlistSandbox(ALLOWED, runner).run({ ...COMMAND, command: "powershell" });
        assert.equal(denied.executed, false);
        assert.equal(other.executed, false);
        assert.equal(calls.length, 0);
    });
});

describe("selectSandbox", () => {
    it("refuses a non-allowlisted repair with no Docker and never runs on the host", async () => {
        const { runner, calls } = fakeRunner();
        const selection = selectSandbox({ allowlist: DENIED }, { runner, docker: null });
        assert.equal(selection.ok, false);
        assert.ok(!selection.ok && /not run on the host/.test(selection.reason));
        assert.equal(calls.length, 0);
    });

    it("uses the host sandbox for an allowlisted repair when Docker is unavailable", () => {
        const { runner } = fakeRunner();
        const selection = selectSandbox({ allowlist: ALLOWED }, { runner, docker: null });
        assert.ok(selection.ok);
        assert.equal(selection.ok && selection.sandbox.kind, "host-allowlist");
    });

    it("prefers Docker whenever it is available, including for a non-allowlisted repair", () => {
        const { runner } = fakeRunner();
        const docker = new DockerSandbox(runner);
        for (const allowlist of [ALLOWED, DENIED]) {
            const selection = selectSandbox({ allowlist }, { runner, docker });
            assert.ok(selection.ok);
            assert.equal(selection.ok && selection.sandbox.kind, "docker");
        }
    });
});
