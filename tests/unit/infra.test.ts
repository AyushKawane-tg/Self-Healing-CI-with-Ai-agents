import assert from "node:assert/strict";

import { describe, it } from "node:test";

import { loadApiConfig } from "../../src/config/api.config.js";

import { createInfra, InfraError, type InfraConnectors } from "../../src/composition/infra.js";

import { DEFAULT_RETRY_CONFIG } from "../../src/config/retry.config.js";

import { MemoryJobQueue } from "../../src/queue/memory-job-queue.js";

import { createMemoryDataStore } from "../../src/repositories/memory/memory-data-store.js";

const SECRET_URI = "mongodb://user:hunter2-secret@db.invalid:27017/app";

const KEY = "ops:operator:0123456789abcdef0123";

function configFor(dataStore: string): ReturnType<typeof loadApiConfig> {

    return loadApiConfig({ API_KEYS: KEY, DATA_STORE: dataStore } as NodeJS.ProcessEnv);
}

function failingConnectors(log: string[]): InfraConnectors {

    return {

        connectMongo: async uri => {

            log.push("mongo");

            throw new Error(`cannot reach ${uri}`);
        },

        connectRedisQueue: async url => {

            log.push("redis");

            throw new Error(`cannot reach ${url}`);
        }
    };
}

describe("createInfra", () => {

    it("rejects DATA_STORE=mongo without MONGODB_URI", async () => {

        await assert.rejects(

            () => createInfra(configFor("mongo"), DEFAULT_RETRY_CONFIG, {}, failingConnectors([])),

            (error: unknown) => error instanceof InfraError && /MONGODB_URI/.test(error.message)
        );
    });

    it("fails closed when MongoDB is unreachable and never prints the URI", async () => {

        const log: string[] = [];

        await assert.rejects(

            () => createInfra(configFor("mongo"), DEFAULT_RETRY_CONFIG, { MONGODB_URI: SECRET_URI }, failingConnectors(log)),

            (error: unknown) => {

                assert.ok(error instanceof InfraError);

                assert.ok(!error.message.includes("hunter2"));

                assert.ok(!error.message.includes("db.invalid"));

                return true;
            }
        );

        assert.deepEqual(log, ["mongo"]);
    });

    it("fails closed when QUEUE_BACKEND=redis and Redis is unreachable, without printing the URL", async () => {

        await assert.rejects(

            () => createInfra(

                configFor("memory"),

                DEFAULT_RETRY_CONFIG,

                { QUEUE_BACKEND: "redis", REDIS_URL: "redis://:topsecret@cache.invalid:6379" },

                failingConnectors([])
            ),

            (error: unknown) => {

                assert.ok(error instanceof InfraError);

                assert.ok(!error.message.includes("topsecret"));

                return true;
            }
        );
    });

    it("rejects QUEUE_BACKEND=redis without REDIS_URL, and an unknown backend name", async () => {

        await assert.rejects(

            () => createInfra(configFor("memory"), DEFAULT_RETRY_CONFIG, { QUEUE_BACKEND: "redis" }, failingConnectors([])),

            /REDIS_URL/
        );

        await assert.rejects(

            () => createInfra(configFor("memory"), DEFAULT_RETRY_CONFIG, { QUEUE_BACKEND: "kafka" }, failingConnectors([])),

            /QUEUE_BACKEND/
        );
    });

    it("closes an already-connected Mongo connection when Redis then fails", async () => {

        let closed = false;

        const connectors: InfraConnectors = {

            connectMongo: async () => ({ store: createMemoryDataStore(), close: async () => { closed = true; } }),

            connectRedisQueue: async () => {

                throw new Error("down");
            }
        };

        await assert.rejects(

            () => createInfra(

                configFor("mongo"),

                DEFAULT_RETRY_CONFIG,

                { MONGODB_URI: SECRET_URI, QUEUE_BACKEND: "redis", REDIS_URL: "redis://cache.invalid" },

                connectors
            ),

            InfraError
        );

        assert.equal(closed, true);
    });

    it("defaults to the memory queue, and uses the injected backends when they connect", async () => {

        const memory = await createInfra(configFor("memory"), DEFAULT_RETRY_CONFIG, {}, failingConnectors([]));

        assert.ok(memory.queue instanceof MemoryJobQueue);

        assert.equal(memory.store?.kind, "memory");

        const store = createMemoryDataStore();

        const connectors: InfraConnectors = {

            connectMongo: async () => ({ store, close: async () => undefined }),

            connectRedisQueue: async () => {

                throw new Error("unused");
            }
        };

        const mongo = await createInfra(configFor("mongo"), DEFAULT_RETRY_CONFIG, { MONGODB_URI: SECRET_URI }, connectors);

        assert.equal(mongo.store, store);
    });
});
