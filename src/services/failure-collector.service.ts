import {
    readFile,
    stat
} from "node:fs/promises";

import { resolve } from "node:path";

import {
    randomUUID
} from "node:crypto";

import {
    hashBytes
} from "../utils/hash.util.js";

import type {
    FailureContext,
    SourceFile
} from "../types/failure-context.types.js";

import type {
    TestResult
} from "../types/test-result.types.js";

import {
    classifyFailure,
    extractFailedTests
} from "../utils/failure.parser.js";

import {
    boundLog,
    redact
} from "../utils/redact.util.js";

import {
    discoverSourceFiles,
    isTestFile
} from "./source-discovery.service.js";

const REPOSITORY_PATH = resolve(
    process.cwd(),
    "demo-repository"
);

const MAX_FILE_SIZE = 100 * 1024;

// Each log keeps this many characters from its start and its end.
const LOG_HEAD_CHARS = 16 * 1024;

const LOG_TAIL_CHARS = 16 * 1024;

async function collectFile(
    relativePath: string
): Promise<SourceFile> {

    const absolutePath = resolve(
        REPOSITORY_PATH,
        relativePath
    );

    const metadata = await stat(absolutePath);

    if (!metadata.isFile()) {
        throw new Error(
            `Not a regular file: ${relativePath}`
        );
    }

    if (metadata.size > MAX_FILE_SIZE) {
        throw new Error(
            `File exceeds size limit: ${relativePath}`
        );
    }

    // The hash covers the raw bytes. The text is only a decoded view of them.
    const bytes = await readFile(absolutePath);

    return {

        path: relativePath,

        content: bytes.toString("utf8"),

        hash: hashBytes(bytes),

        sizeBytes: bytes.length
    };
}

export async function collectFailureContext(
    result: TestResult
): Promise<FailureContext> {

    if (result.success) {

        throw new Error(
            "Cannot collect failure context for a successful test run"
        );
    }

    // Redaction runs before bounding, so a secret cut at the bound is still masked.
    const redactedStdout = redact(result.stdout);

    const redactedStderr = redact(result.stderr);

    const logs =
        redactedStdout + "\n" + redactedStderr;

    const failedTests = extractFailedTests(logs);

    const discovered = await discoverSourceFiles(

        REPOSITORY_PATH,

        failedTests,

        logs
    );

    const sourceFiles = await Promise.all(

        discovered

            .filter(file => !isTestFile(file.path))

            .map(file => collectFile(file.path))
    );

    const testFiles = await Promise.all(

        discovered

            .filter(file => isTestFile(file.path))

            .map(file => collectFile(file.path))
    );

    return {

        failureId: randomUUID(),

        repository: "calculator-demo",

        category: classifyFailure(result),

        timestamp: result.timestamp,

        execution: {

            exitCode: result.exitCode,

            totalTests: result.totalTests,

            passedTests: result.passedTests,

            failedTests: result.failedTests,

            durationMs: result.durationMs
        },

        failedTests,

        logs: {

            stdout: boundLog(
                redactedStdout,
                LOG_HEAD_CHARS,
                LOG_TAIL_CHARS
            ),

            stderr: boundLog(
                redactedStderr,
                LOG_HEAD_CHARS,
                LOG_TAIL_CHARS
            )
        },

        sourceFiles,

        testFiles
    };
}