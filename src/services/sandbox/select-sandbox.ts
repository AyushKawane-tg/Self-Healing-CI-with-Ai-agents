import {
    HostAllowlistSandbox
} from "./host-allowlist-sandbox.js";
import type {
    SandboxDeps,
    SandboxPolicy,
    SandboxSelection
} from "./execution-sandbox.js";

// Chooses where a repair may run. Docker is preferred when it is available. A
// repair that the allowlist accepted may use the host sandbox. Any other repair
// without Docker is refused: it is never downgraded to host execution.
export function selectSandbox(
    policy: SandboxPolicy,
    deps: SandboxDeps
): SandboxSelection {
    if (deps.docker !== null) {
        return { ok: true, sandbox: deps.docker };
    }
    if (policy.allowlist.allowed) {
        return {
            ok: true,
            sandbox: new HostAllowlistSandbox(policy.allowlist, deps.runner, deps.hostExecutables)
        };
    }
    return {
        ok: false,
        reason: `Execution refused: the repair is not allowlisted (${policy.allowlist.reason}) and no Docker sandbox is available. It was not run on the host.`
    };
}
