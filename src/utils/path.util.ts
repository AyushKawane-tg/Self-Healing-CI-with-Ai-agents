import {
    resolve,
    relative,
    isAbsolute,
    sep
} from "node:path";

import {
    lstat,
    realpath
} from "node:fs/promises";

export function resolveSafePath(

    root: string,

    relativePath: string

): string {

    if (
        !relativePath ||
        relativePath.includes("\\") ||
        relativePath.includes(":") ||
        relativePath.includes("\0") ||
        isAbsolute(relativePath)
    ) {
        throw new Error(
            `Invalid relative path: ${relativePath}`
        );
    }

    const segments = relativePath.split("/");

    if (
        segments.some(segment =>
            segment === ".." ||
            segment === "." ||
            segment === ""
        )
    ) {
        throw new Error(
            `Unsafe path: ${relativePath}`
        );
    }

    const absolutePath = resolve(
        root,
        relativePath
    );

    const relativeToRoot = relative(
        resolve(root),
        absolutePath
    );

    if (
        !relativeToRoot ||
        relativeToRoot === ".." ||
        relativeToRoot.startsWith(`..${sep}`) ||
        isAbsolute(relativeToRoot)
    ) {
        throw new Error(
            `Path escapes workspace: ${relativePath}`
        );
    }

    return absolutePath;
}

export async function resolveSafeFile(

    root: string,

    relativePath: string

): Promise<string> {

    const target = resolveSafePath(
        root,
        relativePath
    );

    const canonicalRoot = await realpath(root);

    let current = canonicalRoot;

    for (const segment of relativePath.split("/")) {

        current = resolve(current, segment);

        const metadata = await lstat(current);

        if (metadata.isSymbolicLink()) {

            throw new Error(
                `Symbolic link rejected: ${relativePath}`
            );
        }
    }

    const metadata = await lstat(target);

    if (!metadata.isFile()) {

        throw new Error(
            `Not a regular file: ${relativePath}`
        );
    }

    if (metadata.nlink > 1) {

        throw new Error(
            `Hard link rejected: ${relativePath}`
        );
    }

    const canonicalTarget = await realpath(target);

    const rel = relative(
        canonicalRoot,
        canonicalTarget
    );

    if (
        rel === ".." ||
        rel.startsWith(`..${sep}`) ||
        isAbsolute(rel)
    ) {
        throw new Error(
            `Resolved path escapes workspace: ${relativePath}`
        );
    }

    return canonicalTarget;
}