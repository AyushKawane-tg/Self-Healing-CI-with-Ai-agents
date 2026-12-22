import {
    OmegaRuntime,
    ToolRegistry,
    SkillRegistry
} from "@future-agi/omega-core";

import {
    createProviderRegistry
} from "../../src/providers/gemini.provider.js";

import {
    orchestratorAgent
} from "../../src/agents/orchestrator.agent.js";

import {
    contentToText
} from "../../src/utils/content.util.js";

async function main() {

    const startTime = Date.now();

    const runtime = new OmegaRuntime({
        providers: createProviderRegistry(),
        tools: new ToolRegistry(),
        skills: new SkillRegistry()
    });

    const result = await runtime.run(
        orchestratorAgent,
        {
            input: "Reply with exactly: omega-ok",
            sessionId: `omega-test-${Date.now()}`,
            userId: "local-user",
            workspaceId: "local-workspace"
        }
    );

    const output = contentToText(result.content);

    const success = output.trim() === "omega-ok";

    console.log(JSON.stringify({
        success,
        output,
        durationMs: Date.now() - startTime
    }, null, 2));

    if (!success) {
        process.exitCode = 1;
    }
}

main().catch(error => {
    console.error("Omega model test failed:", error);
    process.exitCode = 1;
});