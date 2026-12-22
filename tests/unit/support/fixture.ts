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

import type {
    Diagnosis
} from "../../../src/types/diagnosis.types.js";

import type {
    ValidationCheck,
    ValidationResult
} from "../../../src/types/validation.types.js";

import type {
    Workspace
} from "../../../src/types/workspace.types.js";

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

// A repairable logical_bug diagnosis for the calculator fixture.
export function createBaselineDiagnosis(

    context: FailureContext

): Diagnosis {

    return {

        failureId: context.failureId,

        category: "logical_bug",

        summary: "add() subtracts its operands",

        rootCause: "The add function returns a - b instead of a + b",

        affectedFiles: ["src/calculator.js"],

        affectedFunctions: ["add"],

        evidence: ["should add two numbers failed: expected 5, actual -1"],

        repairStrategy: "Replace the subtraction with addition",

        validationSteps: ["Run node --test in the workspace"],

        repairable: true,

        riskLevel: "low",

        confidence: 0.95,

        requiresHumanApproval: true
    };
}

// Builds a validation result. A passing one has the 5 of 5 after-run.
export function createValidation(

    context: FailureContext,

    workspace: Workspace,

    before: TestResult,

    options: {

        passed: boolean;

        repairId: string;

        error?: string;

        checks?: ValidationCheck[];
    }

): ValidationResult {

    const checks: ValidationCheck[] = options.checks ?? [

        {
            name: options.passed ? "Pass rate improved" : "Syntax: src/calculator.js",

            passed: options.passed,

            details: options.passed ? "Pass rate: 80% to 100%" : "Unexpected token"
        }
    ];

    if (!options.passed) {

        return {

            validationId: randomUUID(),

            failureId: context.failureId,

            repairId: options.repairId,

            workspaceId: workspace.workspaceId,

            success: false,

            status: "rejected",

            checks,

            syntaxResults: [],

            before,

            after: null,

            comparison: null,

            requiresHumanApproval: true,

            error: options.error ?? "Syntax: src/calculator.js: Unexpected token",

            durationMs: 0,

            timestamp: new Date().toISOString()
        };
    }

    const after: TestResult = {

        success: true,

        status: "passed",

        exitCode: 0,

        totalTests: 5,

        passedTests: 5,

        failedTests: 0,

        skippedTests: 0,

        cancelledTests: 0,

        stdout: "",

        stderr: "",

        error: null,

        durationMs: 0,

        timestamp: context.timestamp
    };

    return {

        validationId: randomUUID(),

        failureId: context.failureId,

        repairId: options.repairId,

        workspaceId: workspace.workspaceId,

        success: true,

        status: "validated",

        checks,

        syntaxResults: [],

        before,

        after,

        comparison: {

            totalTestsBefore: 5,

            totalTestsAfter: 5,

            passedBefore: 4,

            passedAfter: 5,

            failedBefore: 1,

            failedAfter: 0,

            passRateBefore: 80,

            passRateAfter: 100,

            improvementPercentagePoints: 20
        },

        requiresHumanApproval: true,

        error: null,

        durationMs: 0,

        timestamp: new Date().toISOString()
    };
}
