import type {
    RetryConfig
} from "../types/retry.types.js";

export const DEFAULT_RETRY_CONFIG: RetryConfig = {

    maxAttempts: 3,

    maxModelRequests: 3,

    maxExecutions: 3,

    jobDeadlineMs: 600000,

    backoffBaseMs: 1000,

    backoffMaxMs: 30000
};

// Hard ceiling for the count budgets, so no configuration can retry indefinitely.
const MAX_COUNT_LIMIT = 10;

const ENV_NAMES: Record<keyof RetryConfig, string> = {

    maxAttempts: "RETRY_MAX_ATTEMPTS",

    maxModelRequests: "RETRY_MAX_MODEL_REQUESTS",

    maxExecutions: "RETRY_MAX_EXECUTIONS",

    jobDeadlineMs: "RETRY_JOB_DEADLINE_MS",

    backoffBaseMs: "RETRY_BACKOFF_BASE_MS",

    backoffMaxMs: "RETRY_BACKOFF_MAX_MS"
};

const COUNT_KEYS: readonly (keyof RetryConfig)[] = [

    "maxAttempts",

    "maxModelRequests",

    "maxExecutions"
];

export function loadRetryConfig(

    env: NodeJS.ProcessEnv = process.env

): RetryConfig {

    const config: RetryConfig = { ...DEFAULT_RETRY_CONFIG };

    for (const key of Object.keys(ENV_NAMES) as (keyof RetryConfig)[]) {

        const name = ENV_NAMES[key];

        const raw = env[name];

        if (raw === undefined || raw.trim() === "") {

            continue;
        }

        if (!/^\d+$/.test(raw.trim())) {

            throw new Error(
                `${name} must be a positive integer`
            );
        }

        const value = Number(raw.trim());

        if (value < 1) {

            throw new Error(
                `${name} must be a positive integer`
            );
        }

        config[key] = value;
    }

    for (const key of COUNT_KEYS) {

        if (config[key] > MAX_COUNT_LIMIT) {

            throw new Error(
                `${ENV_NAMES[key]} must not exceed ${MAX_COUNT_LIMIT}`
            );
        }
    }

    if (config.backoffBaseMs > config.backoffMaxMs) {

        throw new Error(
            "RETRY_BACKOFF_BASE_MS must not exceed RETRY_BACKOFF_MAX_MS"
        );
    }

    return config;
}
