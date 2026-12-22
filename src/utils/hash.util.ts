import { createHash } from "node:crypto";

import { readFile } from "node:fs/promises";

// Hashes raw bytes. Invalid UTF-8 is kept, so two files that differ only in
// those bytes get different hashes.
export function hashBytes(
    bytes: Buffer
): string {

    return createHash("sha256")
        .update(bytes)
        .digest("hex");
}

// Text is hashed as its UTF-8 encoding, so this matches hashBytes on the same bytes.
export function hashContent(
    content: string
): string {

    return hashBytes(Buffer.from(content, "utf8"));
}

export async function hashFileBytes(
    filePath: string
): Promise<string> {

    return hashBytes(await readFile(filePath));
}

export async function hashFile(
    filePath: string
): Promise<string> {

    return hashFileBytes(filePath);
}
