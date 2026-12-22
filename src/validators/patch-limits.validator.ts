import {
    failed,
    passed,
    readWorkspaceFile,
    skipped
} from "./shared.js";

import type {
    ValidationPlugin
} from "./types.js";

export const PATCH_LIMITS = {

    maxFiles: 5,

    maxFileBytes: 10 * 1024,

    // Share of lines changed in one file, from 0 to 1.
    maxChangedLineRatio: 0.2
} as const;

// Compares lines by position. A line inserted near the top shifts every line
// below it, so this count can exceed the true number of edited lines.
// The denominator is the longer of the two versions.
// Splits into lines. A trailing newline does not start an extra line.
function splitLines(text: string): string[] {

    const lines = text.split(/\r?\n/);

    if (lines.at(-1) === "") {

        lines.pop();
    }

    return lines;
}

export function countChangedLines(

    before: string,

    after: string

): { changed: number; base: number } {

    const beforeLines = splitLines(before);

    const afterLines = splitLines(after);

    const length = Math.max(beforeLines.length, afterLines.length);

    let changed = 0;

    for (let index = 0; index < length; index += 1) {

        if (beforeLines[index] !== afterLines[index]) {

            changed += 1;
        }
    }

    return { changed, base: length };
}

export const patchLimitsValidator: ValidationPlugin = {

    id: "patch-limits",

    stage: "pre_execution",

    required: true,

    async run(ctx) {

        const changes = ctx.patch.appliedChanges;

        if (changes.length === 0) {

            return skipped("No patched files");
        }

        if (changes.length > PATCH_LIMITS.maxFiles) {

            return failed(
                `${changes.length} files changed; limit is ${PATCH_LIMITS.maxFiles}`
            );
        }

        const problems: string[] = [];

        for (const change of changes) {

            const original = ctx.failure.sourceFiles.find(

                file => file.path === change.path
            );

            if (!original) {

                problems.push(
                    `${change.path}: no baseline content to compare`
                );

                continue;
            }

            const updated = await readWorkspaceFile(

                ctx.workspace.workspacePath,

                change.path
            );

            const bytes = Buffer.byteLength(updated, "utf8");

            if (bytes > PATCH_LIMITS.maxFileBytes) {

                problems.push(
                    `${change.path}: ${bytes} bytes; limit is ${PATCH_LIMITS.maxFileBytes}`
                );
            }

            const { changed, base } = countChangedLines(

                original.content,

                updated
            );

            const ratio = base === 0 ? 0 : changed / base;

            if (ratio > PATCH_LIMITS.maxChangedLineRatio) {

                problems.push(

                    `${change.path}: ${changed} of ${base} lines changed; ` +

                    `limit is ${PATCH_LIMITS.maxChangedLineRatio * 100}%`
                );
            }
        }

        return problems.length === 0

            ? passed(`${changes.length} file(s) within patch limits`)

            : failed(problems.join("; "));
    }
};
