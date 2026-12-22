import {
    mkdtemp,
    mkdir,
    copyFile,
    readdir,
    rm
} from "node:fs/promises";

import { tmpdir } from "node:os";

import {
    join,
    resolve,
    dirname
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

    return files.sort();
}

export async function createWorkspace(

    context: FailureContext

): Promise<Workspace> {

    const workspacePath = await mkdtemp(
        join(tmpdir(), "agentic-cicd-")
    );

    try {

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

            workspaceId: randomUUID(),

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

export async function destroyWorkspace(

    workspace: Workspace

): Promise<void> {

    if (workspace.status === "deleted") {

        return;
    }

    await rm(workspace.workspacePath, {

        recursive: true,

        force: true
    });

    workspace.status = "deleted";
}