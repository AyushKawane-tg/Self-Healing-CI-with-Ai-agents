import {
    failed,
    passed
} from "./shared.js";

import type {
    ValidationPlugin
} from "./types.js";

const PROTECTED_PATTERNS: readonly RegExp[] = [

    // Test files and anything under tests/.
    /^tests\//,

    // Package manifest.
    /^package\.json$/,

    // Lockfiles, at any depth.
    /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/,

    // Environment files, at any depth.
    /(^|\/)\.env(\.[^/]*)?$/
];

export function isProtectedPath(path: string): boolean {

    const normalized = path.replace(/\\/g, "/");

    return PROTECTED_PATTERNS.some(pattern => pattern.test(normalized));
}

export const protectedFilesValidator: ValidationPlugin = {

    id: "protected-files",

    stage: "pre_execution",

    required: true,

    async run(ctx) {

        const protectedChanges = ctx.patch.appliedChanges

            .map(change => change.path)

            .filter(isProtectedPath);

        if (protectedChanges.length > 0) {

            return failed(
                `Protected files changed: ${protectedChanges.join(", ")}`
            );
        }

        return passed("No protected files changed");
    }
};
