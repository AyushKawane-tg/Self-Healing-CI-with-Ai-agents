import { createHash } from "node:crypto";

import { z } from "zod";

export const API_ROLES = ["viewer", "operator", "approver"] as const;

export type ApiRole = (typeof API_ROLES)[number];

// Only the SHA-256 digest of each key is kept. The raw key is not stored after startup.
export interface ApiKeyGrant {

    keyId: string;

    role: ApiRole;

    digest: Buffer;
}

export interface RateLimitConfig {

    capacity: number;

    refillPerSecond: number;
}

export type DataStoreKind = "memory" | "mongo";

export interface ApiConfig {

    port: number;

    apiKeys: ApiKeyGrant[];

    dataStore: DataStoreKind | null;

    webhookSecret: string | null;

    appBotLogin: string | null;

    repairRepositoryAllowlist: string[];

    rateLimit: RateLimitConfig;

    workerEnabled: boolean;
}

// The message never contains a configured value. Only the variable name appears.
export class ConfigError extends Error {

    constructor(message: string) {

        super(message);

        this.name = "ConfigError";
    }
}

// API_KEYS holds comma-separated entries of the form id:role:secret. A secret must be
// at least 16 characters and cannot contain a comma.
const API_KEY_ENTRY = /^([a-z0-9-]{1,32}):(viewer|operator|approver):(.{16,})$/;

const envSchema = z.object({

    API_KEYS: z.string().optional(),

    PORT: z.string().optional(),

    DATA_STORE: z.enum(["memory", "mongo"]).optional(),

    GITHUB_WEBHOOK_SECRET: z.string().optional(),

    GITHUB_APP_BOT_LOGIN: z.string().optional(),

    REPAIR_REPOSITORY_ALLOWLIST: z.string().optional(),

    API_RATE_LIMIT_CAPACITY: z.string().optional(),

    API_RATE_LIMIT_REFILL_PER_SECOND: z.string().optional(),

    WORKER_ENABLED: z.enum(["true", "false"]).optional()
});

function nonEmpty(value: string | undefined): string | null {

    if (value === undefined || value.trim() === "") {

        return null;
    }

    return value.trim();
}

function integerFromEnv(

    name: string,

    raw: string | undefined,

    fallback: number,

    min: number,

    max: number
): number {

    if (raw === undefined || raw.trim() === "") {

        return fallback;
    }

    const trimmed = raw.trim();

    if (!/^\d+$/.test(trimmed)) {

        throw new ConfigError(`${name} must be an integer from ${min} to ${max}`);
    }

    const value = Number(trimmed);

    if (value < min || value > max) {

        throw new ConfigError(`${name} must be an integer from ${min} to ${max}`);
    }

    return value;
}

function parseApiKeys(raw: string | undefined): ApiKeyGrant[] {

    const entries = (raw ?? "")

        .split(",")

        .map(entry => entry.trim())

        .filter(entry => entry.length > 0);

    if (entries.length === 0) {

        throw new ConfigError(

            "API_KEYS is not set. The API refuses to start without at least one key " +

            "(format: id:role:secret, roles viewer, operator, approver)."
        );
    }

    const seen = new Set<string>();

    return entries.map((entry, index) => {

        const match = API_KEY_ENTRY.exec(entry);

        if (match === null) {

            throw new ConfigError(

                `API_KEYS entry ${index + 1} is malformed. Expected id:role:secret with a role of viewer, operator, or approver.`
            );
        }

        const keyId = match[1]!;

        if (seen.has(keyId)) {

            throw new ConfigError(`API_KEYS entry ${index + 1} reuses the key ID ${keyId}`);
        }

        seen.add(keyId);

        return {

            keyId,

            role: match[2] as ApiRole,

            digest: createHash("sha256").update(match[3]!).digest()
        };
    });
}

export function loadApiConfig(

    env: NodeJS.ProcessEnv = process.env

): ApiConfig {

    const parsed = envSchema.safeParse(env);

    if (!parsed.success) {

        // Report the variable names only, so a bad value is never printed.
        const names = [...new Set(parsed.error.issues.map(issue => String(issue.path[0])))];

        throw new ConfigError(`Invalid configuration for: ${names.join(", ")}`);
    }

    const values = parsed.data;

    const allowlist = (nonEmpty(values.REPAIR_REPOSITORY_ALLOWLIST) ?? "")

        .split(",")

        .map(entry => entry.trim())

        .filter(entry => entry.length > 0);

    return {

        port: integerFromEnv("PORT", values.PORT, 3000, 0, 65535),

        apiKeys: parseApiKeys(values.API_KEYS),

        dataStore: values.DATA_STORE ?? null,

        webhookSecret: nonEmpty(values.GITHUB_WEBHOOK_SECRET),

        appBotLogin: nonEmpty(values.GITHUB_APP_BOT_LOGIN),

        repairRepositoryAllowlist: allowlist,

        rateLimit: {

            capacity: integerFromEnv("API_RATE_LIMIT_CAPACITY", values.API_RATE_LIMIT_CAPACITY, 60, 1, 10000),

            refillPerSecond: integerFromEnv("API_RATE_LIMIT_REFILL_PER_SECOND", values.API_RATE_LIMIT_REFILL_PER_SECOND, 5, 1, 1000)
        },

        workerEnabled: values.WORKER_ENABLED !== "false"
    };
}
