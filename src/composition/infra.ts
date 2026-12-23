import { Redis } from "ioredis";

import type { ApiConfig } from "../config/api.config.js";

import type { RetryConfig } from "../types/retry.types.js";

import type { RepairJobPayload } from "../domain/repair-job.js";

import { BullMqJobQueue, type ItemData } from "../queue/bullmq-job-queue.js";

import { RedisBullMqPort } from "../queue/bullmq-port.js";

import type { JobQueue } from "../queue/job-queue.js";

import { RedisLockStore } from "../queue/lock-store.js";

import { MemoryJobQueue } from "../queue/memory-job-queue.js";

import { createMemoryDataStore } from "../repositories/memory/memory-data-store.js";

import { createMongoDataStore } from "../repositories/mongo/mongo-data-store.js";

import { connectMongo } from "../repositories/mongo/mongo-driver.js";

import type { DataStore } from "../repositories/repository.interfaces.js";

// Builds the data store and queue the server uses. A backend that is selected but cannot be
// reached throws InfraError, so the server exits instead of silently falling back to memory.
// Error messages name variables, never their values, because a URI can hold credentials.

export class InfraError extends Error {

    constructor(message: string) {

        super(message);

        this.name = "InfraError";
    }
}

export interface Infra {

    store: DataStore | null;

    queue: JobQueue<RepairJobPayload>;

    close(): Promise<void>;
}

// Seams for tests. The defaults talk to the real services.
export interface InfraConnectors {

    connectMongo: (uri: string, timeoutMs: number) => Promise<{ store: DataStore; close: () => Promise<void> }>;

    connectRedisQueue: (

        url: string,

        timeoutMs: number,

        retry: RetryConfig

    ) => Promise<{ queue: JobQueue<RepairJobPayload>; close: () => Promise<void> }>;
}

export const CONNECT_TIMEOUT_MS = 5000;

export async function connectMongoStore(uri: string, timeoutMs: number): Promise<{ store: DataStore; close: () => Promise<void> }> {

    const connection = await connectMongo(uri, { timeoutMs });

    return { store: createMongoDataStore(connection.database), close: () => connection.close() };
}

export async function connectRedisQueue(

    url: string,

    timeoutMs: number,

    retry: RetryConfig

): Promise<{ queue: JobQueue<RepairJobPayload>; close: () => Promise<void> }> {

    let parsed: URL;

    try {

        parsed = new URL(url);

    } catch {

        throw new InfraError("REDIS_URL is not a valid URL");
    }

    const redis = new Redis(url, {

        connectTimeout: timeoutMs,

        maxRetriesPerRequest: 1,

        // Fail fast at startup instead of retrying forever.
        retryStrategy: () => null,

        lazyConnect: true
    });

    // Errors surface through connect() below. The listener stops ioredis from printing them.
    redis.on("error", () => undefined);

    try {

        await redis.connect();

        await redis.ping();

    } catch {

        redis.disconnect();

        throw new InfraError("Redis is unreachable or rejected the connection (REDIS_URL)");
    }

    const port = new RedisBullMqPort<ItemData<RepairJobPayload>>({

        queueName: "repair-jobs",

        redis,

        lockMs: 60000,

        connection: {

            host: parsed.hostname,

            port: parsed.port === "" ? 6379 : Number(parsed.port),

            username: parsed.username === "" ? undefined : decodeURIComponent(parsed.username),

            password: parsed.password === "" ? undefined : decodeURIComponent(parsed.password),

            db: parsed.pathname.length > 1 ? Number(parsed.pathname.slice(1)) : undefined,

            ...(parsed.protocol === "rediss:" ? { tls: {} } : {}),

            // Required by BullMQ workers.
            maxRetriesPerRequest: null
        }
    });

    const queue = new BullMqJobQueue<RepairJobPayload>({

        port,

        maxAttempts: retry.maxAttempts,

        backoffBaseMs: retry.backoffBaseMs,

        backoffMaxMs: retry.backoffMaxMs,

        lockStore: new RedisLockStore(redis),

        lockKeyOf: payload => `repo:${payload.repository}`
    });

    return {

        queue,

        close: async () => {

            await port.close();

            redis.disconnect();
        }
    };
}

const DEFAULT_CONNECTORS: InfraConnectors = { connectMongo: connectMongoStore, connectRedisQueue };

export async function createInfra(

    config: ApiConfig,

    retry: RetryConfig,

    env: NodeJS.ProcessEnv,

    connectors: InfraConnectors = DEFAULT_CONNECTORS

): Promise<Infra> {

    const closers: Array<() => Promise<void>> = [];

    const close = async (): Promise<void> => {

        for (const closer of closers) {

            await closer().catch(() => undefined);
        }
    };

    try {

        let store: DataStore | null = null;

        if (config.dataStore === "mongo") {

            const uri = env.MONGODB_URI;

            if (uri === undefined || uri === "") {

                throw new InfraError("DATA_STORE=mongo requires MONGODB_URI");
            }

            let connected;

            try {

                connected = await connectors.connectMongo(uri, CONNECT_TIMEOUT_MS);

            } catch {

                throw new InfraError("DATA_STORE=mongo but MongoDB is unreachable (MONGODB_URI)");
            }

            closers.push(connected.close);

            store = connected.store;

        } else if (config.dataStore === "memory") {

            store = createMemoryDataStore();
        }

        const backend = env.QUEUE_BACKEND ?? "memory";

        if (backend !== "memory" && backend !== "redis") {

            throw new InfraError("QUEUE_BACKEND must be memory or redis");
        }

        let queue: JobQueue<RepairJobPayload>;

        if (backend === "redis") {

            const url = env.REDIS_URL;

            if (url === undefined || url === "") {

                throw new InfraError("QUEUE_BACKEND=redis requires REDIS_URL");
            }

            let connected;

            try {

                connected = await connectors.connectRedisQueue(url, CONNECT_TIMEOUT_MS, retry);

            } catch (error) {

                throw error instanceof InfraError

                    ? error

                    : new InfraError("QUEUE_BACKEND=redis but Redis is unreachable (REDIS_URL)");
            }

            closers.push(connected.close);

            queue = connected.queue;

        } else {

            queue = new MemoryJobQueue<RepairJobPayload>({

                maxAttempts: retry.maxAttempts,

                backoffBaseMs: retry.backoffBaseMs,

                backoffMaxMs: retry.backoffMaxMs
            });
        }

        return { store, queue, close };

    } catch (error) {

        await close();

        throw error;
    }
}
