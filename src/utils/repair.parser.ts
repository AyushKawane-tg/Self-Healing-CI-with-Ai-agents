import { stripTrailingFence } from "./text.util.js";
import type {
    FileChange
} from "../types/repair.types.js";

export interface ParsedRepair {

    summary: string;

    changes: FileChange[];
}

export function parseRepair(
    rawOutput: string
): ParsedRepair {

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
            "Repair response must be a JSON object"
        );
    }

    const data = parsed as Record<string, unknown>;

    if (
        typeof data.summary !== "string" ||
        !data.summary.trim()
    ) {
        throw new Error("Invalid repair summary");
    }

    if (
        !Array.isArray(data.changes) ||
        data.changes.length === 0
    ) {
        throw new Error("No proposed changes");
    }

    if (data.changes.length > 5) {

        throw new Error("Too many proposed changes");
    }

    const changes: FileChange[] = [];

    const seenPaths = new Set<string>();

    for (const item of data.changes) {

        if (
            typeof item !== "object" ||
            item === null ||
            Array.isArray(item)
        ) {
            throw new Error("Invalid file change");
        }

        const change =
            item as Record<string, unknown>;

        const {
            path,
            originalHash,
            newContent,
            explanation
        } = change;

        if (
            typeof path !== "string" ||
            !path.trim()
        ) {
            throw new Error("Invalid file path");
        }

        if (seenPaths.has(path)) {

            throw new Error(
                `Duplicate file change: ${path}`
            );
        }

        seenPaths.add(path);

        if (
            typeof originalHash !== "string" ||
            !/^[a-f0-9]{64}$/.test(originalHash)
        ) {
            throw new Error("Invalid original hash");
        }

        if (
            typeof newContent !== "string" ||
            !newContent.trim() ||
            Buffer.byteLength(newContent, "utf8")
                > 100 * 1024
        ) {
            throw new Error("Invalid source content");
        }

        if (
            typeof explanation !== "string" ||
            !explanation.trim()
        ) {
            throw new Error(
                "Missing repair explanation"
            );
        }

        changes.push({
            path,
            originalHash,
            newContent,
            explanation
        });
    }

    return {
        summary: data.summary,
        changes
    };
}