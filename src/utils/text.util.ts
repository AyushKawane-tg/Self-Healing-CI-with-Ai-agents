// Small string helpers. They replace regular expressions that backtrack super-linearly on
// long runs of the same character, such as trailing slashes or spaces in model output.

// Code-unit order, the same order as Array.prototype.sort() with no comparator. Use it as an
// explicit comparator so sorting is deterministic and independent of the host locale.
export function compareCodeUnits(a: string, b: string): number {
    if (a < b) {
        return -1;
    }

    if (a > b) {
        return 1;
    }

    return 0;
}

// Removes every trailing "/" from the value.
export function stripTrailingSlashes(value: string): string {
    let end = value.length;

    while (end > 0 && value[end - 1] === "/") {
        end -= 1;
    }

    return value.slice(0, end);
}

// Removes trailing spaces and tabs from one line. Other whitespace is kept.
export function trimTrailingBlanks(line: string): string {
    let end = line.length;

    while (end > 0 && (line[end - 1] === " " || line[end - 1] === "\t")) {
        end -= 1;
    }

    return line.slice(0, end);
}

// Removes a closing Markdown code fence and any whitespace before it.
export function stripTrailingFence(value: string): string {
    const trimmed = value.trimEnd();

    return trimmed.endsWith("```") ? trimmed.slice(0, -3).trimEnd() : trimmed;
}