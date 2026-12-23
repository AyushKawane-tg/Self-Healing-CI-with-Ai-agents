import { z } from "zod";

import { ApiError } from "./error-handler.js";

// Shared query schema. Limit is at most 100, so one request cannot read the whole store.
export const pageQuerySchema = z.object({

    limit: z.coerce.number().int().min(1).max(100).default(20),

    offset: z.coerce.number().int().min(0).max(1_000_000).default(0)
});

export const jobIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);

// Parses a request part with a zod schema. A failure becomes a 400 whose message names
// the field paths. Input values are never echoed.
export function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {

    const result = schema.safeParse(value);

    if (!result.success) {

        const details = result.error.issues

            .map(issue => `${issue.path.join(".") || "body"}: ${issue.message}`)

            .join("; ");

        throw new ApiError(400, "invalid_request", `Invalid request: ${details}`);
    }

    return result.data;
}
