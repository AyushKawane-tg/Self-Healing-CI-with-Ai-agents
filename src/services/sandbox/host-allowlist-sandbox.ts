import {
    fromBounded,
    refusal,
    type ExecutionSandbox,
    type ProcessRunner,
    type SandboxCommand,
    type SandboxRunResult
} from "./execution-sandbox.js";
import type { AllowlistDecision } from "../execution-allowlist.js";

export const DEFAULT_HOST_EXECUTABLES: readonly string[] = ["node"];

// Runs on the host only for a repair the allowlist accepted, and only for a
// fixed set of executables. This is not OS-level isolation.
export class HostAllowlistSandbox implements ExecutionSandbox {
    readonly kind = "host-allowlist" as const;

    constructor(
        private readonly decision: AllowlistDecision,
        private readonly runner: ProcessRunner,
        private readonly executables: readonly string[] = DEFAULT_HOST_EXECUTABLES
    ) {}

    async run(command: SandboxCommand): Promise<SandboxRunResult> {
        if (!this.decision.allowed) {
            return refusal(this.kind, `Host execution refused: ${this.decision.reason}`);
        }
        if (!this.executables.includes(command.command)) {
            return refusal(this.kind, `Host execution refused: ${command.command} is not an allowed executable`);
        }
        const result = await this.runner(command.command, command.args, {
            cwd: command.workspacePath,
            timeoutMs: command.timeoutMs
        });
        return fromBounded(this.kind, result);
    }
}
