import {
    tool,
    jsonObjectSchema
} from "@future-agi/omega-core";

import { executeTirion } from "./tirion.tool.js";

import { logger } from "../utils/logger.js";

export const invokeTirionTool = tool({

    name: "invoke_tirion",

    description: `
        Invoke the Tirion coding agent to verify
        that the delegated agent is available.
    `,

    inputSchema: jsonObjectSchema({}, {
        additionalProperties: false
    }),

    annotations: {
        readOnly: true,
        destructive: false,
        idempotent: false,
        risk: "low",
        approval: {
            mode: "never"
        }
    },

    async execute() {

        logger.info("Delegating task to Tirion");

        const result = await executeTirion({
            prompt: "Reply with exactly: tirion-ok",
            timeoutMs: 60000
        });

        logger.info("Tirion execution completed", {
            success: result.success,
            durationMs: result.durationMs
        });

        return {
            success: result.success,
            output: result.output,
            exitCode: result.exitCode,
            durationMs: result.durationMs
        };
    }
});