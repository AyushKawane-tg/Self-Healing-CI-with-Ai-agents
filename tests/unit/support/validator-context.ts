import {
    mkdir,
    mkdtemp,
    rm,
    writeFile
} from "node:fs/promises";

import { tmpdir } from "node:os";

import {
    dirname,
    join
} from "node:path";

import { randomUUID } from "node:crypto";

import type {
    FailureContext,
    SourceFile
} from "../../../src/types/failure-context.types.js";

import type {
    PatchResult
} from "../../../src/types/patch.types.js";

import type {
    TestResult
} from "../../../src/types/test-result.types.js";

import type {
    Workspace
} from "../../../src/types/workspace.types.js";

import {
    hashContent
} from "../../../src/utils/hash.util.js";

import type {
    ValidatorContext
} from "../../../src/validators/types.js";

// Writes files into a new temp directory. A package.json with "type":"module"
// is added unless the caller provides one, so .js test files load as ESM.
export async function createTempProject(

    files: Record<string, string>

): Promise<string> {

    const root = await mkdtemp(join(tmpdir(), "agentic-cicd-validator-"));

    const allFiles: Record<string, string> = {

        "package.json": JSON.stringify({

            name: "validator-fixture",

            private: true,

            type: "module"
        }),

        ...files
    };

    for (const [relativePath, content] of Object.entries(allFiles)) {

        const absolutePath = join(root, relativePath);

        await mkdir(dirname(absolutePath), { recursive: true });

        await writeFile(absolutePath, content);
    }

    return root;
}

export async function removeTempProject(root: string): Promise<void> {

    await rm(root, { recursive: true, force: true });
}

export interface ContextOptions {

    workspacePath: string;

    // The unpatched repository. Defaults to the workspace path.
    repositoryPath?: string;

    // Paths listed as changed by the patch.
    appliedPaths: string[];

    // Original file contents, keyed by path, used as the baseline.
    originals?: Record<string, string>;

    env?: NodeJS.ProcessEnv;
}

function sourceFile(path: string, content: string): SourceFile {

    return {

        path,

        content,

        hash: hashContent(content),

        sizeBytes: Buffer.byteLength(content, "utf8")
    };
}

export function buildValidatorContext(

    options: ContextOptions

): ValidatorContext {

    const repositoryPath = options.repositoryPath ?? options.workspacePath;

    const failureId = randomUUID();

    const timestamp = new Date().toISOString();

    const workspace: Workspace = {

        workspaceId: randomUUID(),

        failureId,

        repositoryPath,

        workspacePath: options.workspacePath,

        status: "patched",

        createdAt: timestamp
    };

    const originals = Object.entries(options.originals ?? {})

        .map(([path, content]) => sourceFile(path, content));

    const failure: FailureContext = {

        failureId,

        repository: "validator-fixture",

        category: "test_failure",

        timestamp,

        execution: {

            exitCode: 1,

            totalTests: 1,

            passedTests: 0,

            failedTests: 1,

            durationMs: 0
        },

        failedTests: [],

        logs: {

            stdout: "",

            stderr: ""
        },

        sourceFiles: originals,

        testFiles: []
    };

    const patch: PatchResult = {

        success: true,

        workspaceId: workspace.workspaceId,

        repairId: randomUUID(),

        appliedChanges: options.appliedPaths.map(path => ({

            path,

            originalHash: "",

            updatedHash: "",

            sizeBefore: 0,

            sizeAfter: 0
        })),

        error: null,

        durationMs: 0,

        timestamp
    };

    const baseline: TestResult = {

        success: false,

        status: "failed",

        exitCode: 1,

        totalTests: 1,

        passedTests: 0,

        failedTests: 1,

        skippedTests: 0,

        cancelledTests: 0,

        stdout: "",

        stderr: "",

        error: null,

        durationMs: 0,

        timestamp
    };

    return {

        workspace,

        failure,

        patch,

        baseline,

        env: options.env ?? {}
    };
}
