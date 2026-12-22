import { redact } from "../utils/redact.util.js";

import {
    failed,
    passed,
    readWorkspaceFile,
    skipped
} from "./shared.js";

import type {
    ValidationPlugin
} from "./types.js";

// Scans only the patched files. A file is flagged when redact() changes it,
// which covers the key and token patterns and the values of secret-named
// environment variables. The finding never includes the matched text.
export const secretScanValidator: ValidationPlugin = {

    id: "secret-scan",

    stage: "pre_execution",

    required: true,

    async run(ctx) {

        const changes = ctx.patch.appliedChanges;

        if (changes.length === 0) {

            return skipped("No patched files");
        }

        const flagged: string[] = [];

        for (const change of changes) {

            const text = await readWorkspaceFile(

                ctx.workspace.workspacePath,

                change.path
            );

            if (redact(text, ctx.env) !== text) {

                flagged.push(change.path);
            }
        }

        return flagged.length === 0

            ? passed(`${changes.length} patched file(s) contain no secret patterns`)

            : failed(`Secret-like content in: ${flagged.join(", ")}`);
    }
};
