import { stripTrailingFence } from "./text.util.js";
import type {
    Diagnosis
} from "../types/diagnosis.types.js";

import {
    FAILURE_CATEGORIES
} from "../types/failure-context.types.js";

const VALID_CATEGORIES = new Set<string>(
    FAILURE_CATEGORIES
);

const VALID_RISKS = new Set([

    "low",
    "medium",
    "high"
]);

function isStringArray(
    value: unknown
): value is string[] {

    return Array.isArray(value) &&
        value.every(
            item => typeof item === "string"
        );
}

export function parseDiagnosis(
    rawOutput: string
): Diagnosis {

    const cleaned = stripTrailingFence(rawOutput
        .trim()
        .replace(/^```(?:json)?\s*/i, ""))
        .trim();

    const parsed: unknown = JSON.parse(cleaned);

    if (
        typeof parsed !== "object" ||
        parsed === null ||
        Array.isArray(parsed)
    ) {
        throw new Error(
            "Diagnosis must be a JSON object"
        );
    }

    const data = parsed as Record<string, unknown>;

    const stringFields = [

        "failureId",
        "summary",
        "rootCause",
        "repairStrategy"
    ];

    for (const field of stringFields) {

        if (
            typeof data[field] !== "string" ||
            data[field].trim().length === 0
        ) {
            throw new Error(
                `Invalid diagnosis field: ${field}`
            );
        }
    }

    const arrayFields = [

        "affectedFiles",
        "affectedFunctions",
        "evidence",
        "validationSteps"
    ];

    for (const field of arrayFields) {

        if (!isStringArray(data[field])) {

            throw new Error(
                `Invalid array field: ${field}`
            );
        }
    }

    if (
        typeof data.category !== "string" ||
        !VALID_CATEGORIES.has(data.category)
    ) {
        throw new Error(
            "Invalid diagnosis category"
        );
    }

    if (
        typeof data.riskLevel !== "string" ||
        !VALID_RISKS.has(data.riskLevel)
    ) {
        throw new Error(
            "Invalid diagnosis risk level"
        );
    }

    if (
        typeof data.confidence !== "number" ||
        !Number.isFinite(data.confidence) ||
        data.confidence < 0 ||
        data.confidence > 1
    ) {
        throw new Error(
            "Confidence must be between 0 and 1"
        );
    }

    if (typeof data.repairable !== "boolean") {

        throw new Error(
            "Invalid repairable value"
        );
    }

    if (data.requiresHumanApproval !== true) {

        throw new Error(
            "Human approval is mandatory"
        );
    }

    return data as unknown as Diagnosis;
}