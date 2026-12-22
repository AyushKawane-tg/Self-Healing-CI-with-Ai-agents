import { randomUUID } from "node:crypto";

import { readFile } from "node:fs/promises";

import { join, resolve } from "node:path";

import type {
    FailureContext,
    SourceFile
} from "../../../src/types/failure-context.types.js";

import type {
    TestResult
} from "../../../src/types/test-result.types.js";

import {
    hashContent
} from "../../../src/utils/hash.util.js";

export const REPOSITORY_PATH = resolve(
    process.cwd(),
    "demo-repository"
);

async function loadRepositoryFile(

    relativePath: string

): Promise<SourceFile> {

    const content = await readFile(

        join(REPOSITORY_PATH, relativePath),

        "utf8"
    );

    return {

        path: relativePath,

        content,

        hash: hashContent(content),

        sizeBytes: Buffer.byteLength(content, "utf8")
    };
}

// Builds the failure context for the demo fixture from its real files.
export async function createBaselineContext(): Promise<FailureContext> {

    const [sourceFile, testFile] = await Promise.all([

        loadRepositoryFile("src/calculator.js"),

        loadRepositoryFile("tests/calculator.test.js")
    ]);

    return {

        failureId: randomUUID(),

        repository: "calculator-demo",

        category: "assertion_failure",

        timestamp: new Date().toISOString(),

        execution: {

            exitCode: 1,

            totalTests: 5,

            passedTests: 4,

            failedTests: 1,

            durationMs: 0
        },

        failedTests: [],

        logs: {

            stdout: "",

            stderr: ""
        },

        sourceFiles: [sourceFile],

        testFiles: [testFile]
    };
}

// The baseline run: 4 of 5 tests pass, and the timestamp matches the context.
export function createBaselineResult(

    context: FailureContext

): TestResult {

    return {

        success: false,

        status: "failed",

        exitCode: 1,

        totalTests: 5,

        passedTests: 4,

        failedTests: 1,

        skippedTests: 0,

        cancelledTests: 0,

        stdout: "",

        stderr: "",

        error: null,

        durationMs: 0,

        timestamp: context.timestamp
    };
}

// The known correction: add() returns a + b.
export function correctCalculator(source: string): string {

    return source.replace("return a - b;", "return a + b;");
}
