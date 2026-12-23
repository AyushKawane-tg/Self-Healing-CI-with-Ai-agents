import { compareCodeUnits } from "../utils/text.util.js";
import {
    mkdtemp,
    mkdir,
    copyFile,
    lstat,
    readdir,
    readFile,
    realpath,
    rm,
    writeFile
} from "node:fs/promises";

import { tmpdir } from "node:os";

import {
    isAbsolute,
    join,
    relative,
    resolve,
    dirname,
    sep
} from "node:path";

import { randomUUID } from "node:crypto";

import type {
    Workspace
} from "../types/workspace.types.js";

import type {
    FailureContext
} from "../types/failure-context.types.js";

import {
    resolveSafePath,
    resolveSafeFile
} from "../utils/path.util.js";

import {
    hashFile
} from "../utils/hash.util.js";

const REPOSITORY_PATH = resolve(
    process.cwd(),
    "demo-repository"
);

export const ALLOWED_FILES = [

    "package.json",

    "src/calculator.js",

    "tests/calculator.test.js"
];

// Written at the workspace root. It holds the workspace ID and proves that the
// directory was created by createWorkspace before deletion is allowed.
export const WORKSPACE_MARKER = ".agentic-cicd-workspace";

export async function listWorkspaceFiles(

    root: string

): Promise<string[]> {

    const files: string[] = [];

    async function walk(

        directory: string,

        prefix: string

    ): Promise<void> {

        const entries = await readdir(directory, {

            withFileTypes: true
        });

        for (const entry of entries) {

            const relativePath = prefix

                ? `${prefix}/${entry.name}`

                : entry.name;

            const absolutePath = join(

                directory,

                entry.name
            );

            if (entry.isDirectory()) {

                await walk(absolutePath, relativePath);

            } else if (entry.isFile()) {

                files.push(relativePath);
            }
        }
    }

    await walk(resolve(root), "");

    return files.sort(compareCodeUnits);
}

export async function createWorkspace(

    context: FailureContext

): Promise<Workspace> {

    const workspacePath = await mkdtemp(
        join(tmpdir(), "agentic-cicd-")
    );

    const workspaceId = randomUUID();

    try {

        await writeFile(

            join(workspacePath, WORKSPACE_MARKER),

            workspaceId,

            "utf8"
        );

        for (const file of ALLOWED_FILES) {

            const source = await resolveSafeFile(
                REPOSITORY_PATH,
                file
            );

            const destination = resolveSafePath(
                workspacePath,
                file
            );

            await mkdir(dirname(destination), {

                recursive: true
            });

            await copyFile(
                source,
                destination
            );
        }

        const protectedFiles = [

            ...context.sourceFiles,

            ...context.testFiles
        ];

        for (const file of protectedFiles) {

            const copiedFile = await resolveSafeFile(
                workspacePath,
                file.path
            );

            const currentHash = await hashFile(
                copiedFile
            );

            if (currentHash !== file.hash) {

                throw new Error(
                    `Workspace hash mismatch: ${file.path}`
                );
            }
        }

        return {

            workspaceId,

            failureId: context.failureId,

            repositoryPath: REPOSITORY_PATH,

            workspacePath,

            status: "created",

            createdAt: new Date().toISOString()
        };

    } catch (error) {

        await rm(workspacePath, {

            recursive: true,

            force: true
        });

        throw error;
    }
}

// Deletion is allowed only for a directory under the OS temp directory whose
// marker file holds this workspace's ID. Any other path is refused before rm runs.
export async function assertOwnedWorkspace(

    workspace: Workspace

): Promise<string> {

    const refuse = (reason: string): Error => new Error(

        `Refusing to delete ${workspace.workspacePath}: ${reason}`
    );

    const tempRoot = await realpath(tmpdir());

    let target: string;

    try {

        target = await realpath(workspace.workspacePath);

    } catch {

        throw refuse("path does not exist");
    }

    const rel = relative(tempRoot, target);

    if (
        !rel ||
        rel === ".." ||
        rel.startsWith(`..${sep}`) ||
        isAbsolute(rel)
    ) {
        throw refuse("path is not under the OS temp directory");
    }

    const metadata = await lstat(target);

    if (!metadata.isDirectory()) {

        throw refuse("path is not a directory");
    }

    let marker: string;

    try {

        marker = await readFile(

            join(target, WORKSPACE_MARKER),

            "utf8"
        );

    } catch {

        throw refuse("ownership marker is missing");
    }

    if (marker !== workspace.workspaceId) {

        throw refuse("ownership marker does not match the workspace ID");
    }

    return target;
}

export async function destroyWorkspace(

    workspace: Workspace

): Promise<void> {

    if (workspace.status === "deleted") {

        return;
    }

    const target = await assertOwnedWorkspace(workspace);

    await rm(target, {

        recursive: true,

        force: true
    });

    workspace.status = "deleted";
}