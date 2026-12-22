import {
    mkdtemp,
    rm
} from "node:fs/promises";

import { tmpdir } from "node:os";

import { join } from "node:path";

import {
    executeTirion
} from "../tools/tirion.tool.js";

import type {
    RepairGenerator
} from "../services/repair.service.js";

export const tirionGenerator: RepairGenerator =
    async (prompt: string): Promise<string> => {

        const workspace = await mkdtemp(
            join(tmpdir(), "cicd-tirion-")
        );

        try {

            console.log(
                "[Tirion] Starting restricted repair generation"
            );

            const result = await executeTirion({

                prompt,

                cwd: workspace,

                timeoutMs: 120000
            });

            if (!result.success) {

                throw new Error(
                    result.error ||
                    "Tirion repair generation failed"
                );
            }

            if (!result.output.trim()) {

                throw new Error(
                    "Tirion returned an empty response"
                );
            }

            console.log(
                `[Tirion] Completed in ${result.durationMs} ms`
            );

            return result.output;

        } finally {

            await rm(workspace, {

                recursive: true,

                force: true
            });
        }
    };