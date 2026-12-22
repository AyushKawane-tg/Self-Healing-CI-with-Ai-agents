import { checkSyntax } from "../services/syntax-check.service.js";

import {
    failed,
    passed,
    skipped
} from "./shared.js";

import type {
    ValidationPlugin
} from "./types.js";

export const syntaxValidator: ValidationPlugin = {

    id: "syntax",

    stage: "pre_execution",

    required: true,

    async run(ctx) {

        const changes = ctx.patch.appliedChanges;

        if (changes.length === 0) {

            return skipped("No patched files");
        }

        const problems: string[] = [];

        for (const change of changes) {

            const result = await checkSyntax(

                ctx.workspace.workspacePath,

                change.path
            );

            if (!result.success) {

                problems.push(
                    `${change.path}: ${result.error ?? "syntax check failed"}`
                );
            }
        }

        return problems.length === 0

            ? passed(`${changes.length} patched file(s) passed node --check`)

            : failed(problems.join("; "));
    }
};
