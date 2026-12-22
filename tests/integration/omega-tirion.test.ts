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
    invokeTirionTool
} from "../../src/tools/omega-tirion.tool.js";

import {
    contentToText
} from "../../src/utils/content.util.js";

async function main() {

    const startTime = Date.now();

    const providers = createProviderRegistry();

    const tools = new ToolRegistry();

    tools.register(invokeTirionTool);

    const skills = new SkillRegistry();

    const runtime = new OmegaRuntime({
        providers,
        tools,
        skills
    });

    console.log("[System] Starting Omega orchestrator");

    const result = await runtime.run(
        orchestratorAgent,
        {
            input: "Perform a Tirion connectivity test.",
            sessionId: `delegation-${Date.now()}`,
            userId: "local-user",
            workspaceId: "local-workspace"
        }
    );

    const output = contentToText(result.content);

    console.log(JSON.stringify({
        success: output.trim() === "delegation-ok",
        output,
        durationMs: Date.now() - startTime
    }, null, 2));

    if (output.trim() !== "delegation-ok") {
        process.exitCode = 1;
    }
}

main().catch(error => {
    console.error("[System] Integration failed:", error);
    process.exitCode = 1;
});