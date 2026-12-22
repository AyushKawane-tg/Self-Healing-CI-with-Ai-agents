import type {
    Diagnosis
} from "../types/diagnosis.types.js";

const VALID_CATEGORIES = new Set([

    "logical_bug",
    "syntax_error",
    "dependency_error",
    "configuration_error",
    "infrastructure_error",
    "test_error",
    "unknown"
]);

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

    const cleaned = rawOutput
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, "")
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