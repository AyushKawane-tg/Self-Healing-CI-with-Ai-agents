import {
    readFile,
    stat
} from "node:fs/promises";

import { resolve } from "node:path";

import {
    randomUUID,
    createHash
} from "node:crypto";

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

const REPOSITORY_PATH = resolve(
    process.cwd(),
    "demo-repository"
);

const MAX_FILE_SIZE = 100 * 1024;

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

    const content = await readFile(
        absolutePath,
        "utf8"
    );

    const hash = createHash("sha256")
        .update(content)
        .digest("hex");

    return {

        path: relativePath,

        content,

        hash,

        sizeBytes: Buffer.byteLength(
            content,
            "utf8"
        )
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

    const logs =
        result.stdout + "\n" + result.stderr;

    const [sourceFile, testFile] =
        await Promise.all([

            collectFile("src/calculator.js"),

            collectFile("tests/calculator.test.js")
        ]);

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

        failedTests: extractFailedTests(logs),

        logs: {

            stdout: result.stdout,

            stderr: result.stderr
        },

        sourceFiles: [sourceFile],

        testFiles: [testFile]
    };
}