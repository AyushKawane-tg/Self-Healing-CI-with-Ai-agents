import { createHash } from "node:crypto";

export interface IdempotencyInput {

    repository: string;

    headSha: string;

    failingJobName: string;
}

// The separator cannot appear in any part, so two different inputs cannot join to
// the same string. A part that contains it is rejected.
const SEPARATOR = "|";

// Returns sha256 over "repository|headSha|failingJobName". The same failure seen
// twice (for example a redelivered webhook) gets the same key.
export function idempotencyKey(input: IdempotencyInput): string {

    const parts = [input.repository, input.headSha, input.failingJobName];

    for (const part of parts) {

        if (part.trim() === "") {

            throw new Error("Idempotency key parts must not be empty");
        }

        if (part.includes(SEPARATOR)) {

            throw new Error(`Idempotency key parts must not contain '${SEPARATOR}'`);
        }
    }

    return createHash("sha256")
        .update(parts.join(SEPARATOR), "utf8")
        .digest("hex");
}
