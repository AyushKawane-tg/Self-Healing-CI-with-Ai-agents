import { createHash } from "node:crypto";

import { compareCodeUnits } from "../utils/text.util.js";

export interface FingerprintFile {
    path: string;
    content: string;
}

export interface FingerprintInput {
    // Source and test files of the repository under test, read as text.
    files: readonly FingerprintFile[];
    // Names of the failing tests from the baseline run.
    failedTests: readonly string[];
}

function sha256(text: string): string {

    return createHash("sha256").update(text).digest("hex");
}

// Identifies one failure of one code state. The same failing tests on the same files give
// the same fingerprint, so a repeat is recognized and not executed again. Any edit to a
// file changes the fingerprint, which lets a new change be handled.
export function failureFingerprint(input: FingerprintInput): string {
    const files = input.files
        .map(file => ({ path: file.path, sha256: sha256(file.content) }))
        .sort((a, b) => compareCodeUnits(a.path, b.path));

    const failedTests = [...input.failedTests].sort(compareCodeUnits);

    return sha256(JSON.stringify({ files, failedTests }));
}