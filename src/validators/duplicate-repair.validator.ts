import { normalizedRepairHash } from "../services/retry.service.js";

import {
    failed,
    passed,
    readWorkspaceFile,
    skipped
} from "./shared.js";

import type {
    ValidationPlugin
} from "./types.js";

// Hashes that earlier repairs produced. The store is injected by the caller.
export interface RepairHashStore {

    has(hash: string): boolean | Promise<boolean>;
}

// Read-only check. The caller decides whether to record an accepted hash.
export function createDuplicateRepairValidator(

    store: RepairHashStore

): ValidationPlugin {

    return {

        id: "duplicate-repair",

        stage: "pre_execution",

        required: true,

        async run(ctx) {

            const changes = ctx.patch.appliedChanges;

            if (changes.length === 0) {

                return skipped("No patched files");
            }

            const repairChanges = await Promise.all(

                changes.map(async change => ({

                    path: change.path,

                    newContent: await readWorkspaceFile(

                        ctx.workspace.workspacePath,

                        change.path
                    )
                }))
            );

            const hash = normalizedRepairHash(repairChanges);

            if (await store.has(hash)) {

                return failed(
                    `Repair ${hash.slice(0, 12)} duplicates an earlier repair`
                );
            }

            return passed(`Repair ${hash.slice(0, 12)} is not a duplicate`);
        }
    };
}
