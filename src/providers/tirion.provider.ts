import {
    mkdtemp,
    rm
} from "node:fs/promises";

import { tmpdir } from "node:os";

import { join } from "node:path";

import {
    executeTirion
} from "../tools/tirion.tool.js";

import {
    TransientProviderError
} from "../types/retry.types.js";

import {
    logger
} from "../utils/logger.js";

import type {
    RepairGenerator
} from "../services/repair.service.js";

const RATE_LIMIT_PATTERN =
    /rate limit|too many requests|resource[_ ]exhausted|quota exceeded|\b429\b/i;

// A null exit code means Tirion was killed on timeout. Rate-limit text is also
// transient. Every other failure stays a plain Error.
export function classifyTirionFailure(

    exitCode: number | null,

    stderr: string

): Error {

    if (exitCode === null) {

        return new TransientProviderError(
            "Tirion timed out or was terminated"
        );
    }

    if (RATE_LIMIT_PATTERN.test(stderr)) {

        return new TransientProviderError(
            "Tirion reported a rate limit"
        );
    }

    return new Error(

        stderr || "Tirion repair generation failed"
    );
}

export const tirionGenerator: RepairGenerator =
    async (prompt: string): Promise<string> => {

        const workspace = await mkdtemp(
            join(tmpdir(), "cicd-tirion-")
        );

        try {

            logger.info(
                "Starting restricted repair generation"
            );

            const result = await executeTirion({

                prompt,

                cwd: workspace,

                timeoutMs: 120000
            });

            if (!result.success) {

                throw classifyTirionFailure(
                    result.exitCode,
                    result.error ?? ""
                );
            }

            if (!result.output.trim()) {

                throw new Error(
                    "Tirion returned an empty response"
                );
            }

            logger.info(
                "Repair generation completed",
                { durationMs: result.durationMs }
            );

            return result.output;

        } finally {

            await rm(workspace, {

                recursive: true,

                force: true
            });
        }
    };