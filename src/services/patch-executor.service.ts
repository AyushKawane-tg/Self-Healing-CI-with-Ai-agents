import {
    readFile,
    writeFile
} from "node:fs/promises";

import type {
    Workspace
} from "../types/workspace.types.js";

import type {
    RepairProposal
} from "../types/repair.types.js";

import type {
    FailureContext
} from "../types/failure-context.types.js";

import type {
    AppliedChange,
    PatchResult
} from "../types/patch.types.js";

import {
    resolveSafeFile
} from "../utils/path.util.js";

import {
    hashContent
} from "../utils/hash.util.js";

export async function applyRepair(

    workspace: Workspace,

    proposal: RepairProposal,

    context: FailureContext

): Promise<PatchResult> {

    const startTime = Date.now();

    const appliedChanges: AppliedChange[] = [];

    try {

        if (workspace.status !== "created") {

            throw new Error(
                "Workspace is not ready for patching"
            );
        }

        if (
            proposal.failureId !== context.failureId ||
            workspace.failureId !== context.failureId
        ) {
            throw new Error(
                "Failure ID mismatch"
            );
        }

        if (proposal.requiresHumanApproval !== true) {

            throw new Error(
                "Human approval requirement missing"
            );
        }

        if (
            proposal.changes.length === 0 ||
            proposal.changes.length > 5
        ) {
            throw new Error(
                "Invalid number of changes"
            );
        }

        const allowedFiles = new Map(

            context.sourceFiles.map(
                file => [file.path, file]
            )
        );

        const seenPaths = new Set<string>();

        const preparedChanges: {

            path: string;

            absolutePath: string;

            originalContent: string;

            originalHash: string;

            newContent: string;

        }[] = [];

        // Phase 1: Validate every change
        // before writing any file.

        for (const change of proposal.changes) {

            if (seenPaths.has(change.path)) {

                throw new Error(
                    `Duplicate path: ${change.path}`
                );
            }

            seenPaths.add(change.path);

            const original = allowedFiles.get(
                change.path
            );

            if (!original) {

                throw new Error(
                    `Unauthorized file: ${change.path}`
                );
            }

            if (
                change.originalHash !== original.hash
            ) {
                throw new Error(
                    `Proposal hash mismatch: ${change.path}`
                );
            }

            if (
                !change.newContent.trim() ||
                Buffer.byteLength(
                    change.newContent,
                    "utf8"
                ) > 100 * 1024
            ) {
                throw new Error(
                    "Invalid replacement content"
                );
            }

            const absolutePath = await resolveSafeFile(

                workspace.workspacePath,

                change.path
            );

            const originalContent = await readFile(

                absolutePath,

                "utf8"
            );

            const currentHash = hashContent(
                originalContent
            );

            if (currentHash !== change.originalHash) {

                throw new Error(
                    `Stale source file: ${change.path}`
                );
            }

            if (
                originalContent === change.newContent
            ) {
                throw new Error(
                    `No change detected: ${change.path}`
                );
            }

            preparedChanges.push({

                path: change.path,

                absolutePath,

                originalContent,

                originalHash: currentHash,

                newContent: change.newContent
            });
        }

        // Phase 2: Apply validated changes
        // inside the disposable workspace.

        for (const change of preparedChanges) {

            await writeFile(

                change.absolutePath,

                change.newContent,

                "utf8"
            );

            const writtenContent = await readFile(

                change.absolutePath,

                "utf8"
            );

            const updatedHash = hashContent(
                writtenContent
            );

            if (
                updatedHash !== hashContent(
                    change.newContent
                )
            ) {
                throw new Error(
                    `Write verification failed: ${change.path}`
                );
            }

            appliedChanges.push({

                path: change.path,

                originalHash: change.originalHash,

                updatedHash,

                sizeBefore: Buffer.byteLength(
                    change.originalContent,
                    "utf8"
                ),

                sizeAfter: Buffer.byteLength(
                    writtenContent,
                    "utf8"
                )
            });
        }

        workspace.status = "patched";

        return {

            success: true,

            workspaceId: workspace.workspaceId,

            repairId: proposal.repairId,

            appliedChanges,

            error: null,

            durationMs: Date.now() - startTime,

            timestamp: new Date().toISOString()
        };

    } catch (error) {

        // A partially modified workspace
        // must never be reused.

        workspace.status = "invalid";

        return {

            success: false,

            workspaceId: workspace.workspaceId,

            repairId: proposal.repairId,

            appliedChanges,

            error: error instanceof Error
                ? error.message
                : String(error),

            durationMs: Date.now() - startTime,

            timestamp: new Date().toISOString()
        };
    }
}