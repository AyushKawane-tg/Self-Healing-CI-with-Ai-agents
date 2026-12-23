import {
    readFile,
    stat
} from "node:fs/promises";

import {
    isAbsolute,
    posix,
    relative,
    resolve
} from "node:path";

import { fileURLToPath } from "node:url";

import type {
    FailedTest
} from "../types/failure-context.types.js";

import {
    resolveSafeFile
} from "../utils/path.util.js";

export const MAX_DISCOVERED_FILES = 5;

export const MAX_FILE_BYTES = 100 * 1024;

export const MAX_TOTAL_BYTES = 150 * 1024;

const LOCKFILE_NAMES = new Set([

    "package-lock.json",
    "npm-shrinkwrap.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "bun.lock",
    "bun.lockb"
]);

// A file location with line and column, from a stack frame. Group 1 is the path.
const LOCATION_PATTERN =
    /(file:\/\/\/(?:[A-Za-z]:)?[^\s():]{1,512}|[A-Za-z]:[\\/][^\s():]{1,512}|\/[^\s():]{1,512}):\d+:\d+/g;

// Module specifiers in import, export from, require and dynamic import.
const SPECIFIER_PATTERN =
    /\b(?:from|import|require)\s*(?:\(\s*)?["']([^"'\n]+)["']/g;

const TEST_FILE_PATTERN =
    /(?:(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$)/;

export interface DiscoveredFile {

    path: string;

    sizeBytes: number;
}

export function isTestFile(path: string): boolean {

    return TEST_FILE_PATTERN.test(path);
}

// Turns a reported path into a normalized repo-relative path. Returns null
// for anything outside the repository or for paths that are never read.
function toRepoRelative(

    root: string,

    reported: string

): string | null {

    let candidate = reported;

    if (candidate.startsWith("file://")) {

        try {

            candidate = fileURLToPath(candidate);

        } catch {

            return null;
        }
    }

    const relativePath = posix.normalize(

        (isAbsolute(candidate)

            ? relative(root, candidate)

            : candidate
        ).replace(/\\/g, "/")
    );

    if (
        relativePath === "" ||
        relativePath === "." ||
        relativePath === ".." ||
        relativePath.startsWith("../") ||
        isAbsolute(relativePath)
    ) {
        return null;
    }

    const segments = relativePath.split("/");

    // Excludes dotfiles and .env*, dot directories, and node_modules.
    if (
        segments.some(segment =>
            segment.startsWith(".") ||
            segment === "node_modules"
        )
    ) {
        return null;
    }

    if (LOCKFILE_NAMES.has(segments.at(-1) ?? "")) {
        return null;
    }

    return relativePath;
}

async function statCandidate(

    root: string,

    relativePath: string

): Promise<{ absolutePath: string; sizeBytes: number } | null> {

    try {

        const absolutePath = await resolveSafeFile(

            root,

            relativePath
        );

        const metadata = await stat(absolutePath);

        return {

            absolutePath,

            sizeBytes: metadata.size
        };

    } catch {

        // Missing, unsafe, or not a regular file. Skipped.
        return null;
    }
}

// Picks the repository files that a failure points at. Failing test files
// come first, then stack frames, then the local modules that failing test
// files import (one hop). Limits: MAX_DISCOVERED_FILES files, each at most
// MAX_FILE_BYTES, and MAX_TOTAL_BYTES in total.
export async function discoverSourceFiles(

    repositoryPath: string,

    failedTests: readonly FailedTest[],

    logs: string

): Promise<DiscoveredFile[]> {

    const root = resolve(repositoryPath);

    const failingLocations = failedTests.flatMap(test =>

        test.file ? [test.file] : []
    );

    const frameLocations = [...logs.matchAll(LOCATION_PATTERN)]

        .map(match => match[1] ?? "");

    const considered = new Set<string>();

    const selected: DiscoveredFile[] = [];

    let totalBytes = 0;

    async function tryAdd(relativePath: string): Promise<void> {

        if (selected.length >= MAX_DISCOVERED_FILES) {
            return;
        }

        if (considered.has(relativePath)) {
            return;
        }

        considered.add(relativePath);

        const candidate = await statCandidate(root, relativePath);

        if (!candidate) {
            return;
        }

        if (
            candidate.sizeBytes > MAX_FILE_BYTES ||
            totalBytes + candidate.sizeBytes > MAX_TOTAL_BYTES
        ) {
            return;
        }

        selected.push({

            path: relativePath,

            sizeBytes: candidate.sizeBytes
        });

        totalBytes += candidate.sizeBytes;
    }

    for (const reported of failingLocations) {

        const relativePath = toRepoRelative(root, reported);

        if (relativePath) {
            await tryAdd(relativePath);
        }
    }

    for (const reported of frameLocations) {

        const relativePath = toRepoRelative(root, reported);

        if (relativePath) {
            await tryAdd(relativePath);
        }
    }

    for (const reported of failingLocations) {

        const testPath = toRepoRelative(root, reported);

        if (!testPath) {
            continue;
        }

        const testFile = await statCandidate(root, testPath);

        if (!testFile) {
            continue;
        }

        const source = await readFile(testFile.absolutePath, "utf8");

        for (const match of source.matchAll(SPECIFIER_PATTERN)) {

            const specifier = match[1] ?? "";

            if (
                !specifier.startsWith("./") &&
                !specifier.startsWith("../")
            ) {
                continue;
            }

            const base = posix.normalize(

                posix.join(posix.dirname(testPath), specifier)
            );

            // Node resolves the exact path first, then the .js extension.
            for (const option of [base, `${base}.js`, `${base}.mjs`, `${base}.cjs`]) {

                if (await statCandidate(root, option)) {

                    await tryAdd(option);
                    break;
                }
            }
        }
    }

    return selected;
}
