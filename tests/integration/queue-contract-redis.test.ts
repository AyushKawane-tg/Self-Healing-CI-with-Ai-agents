import { randomUUID } from "node:crypto";

import { setTimeout as sleep } from "node:timers/promises";

import { Redis } from "ioredis";

import { BullMqJobQueue, type ItemData } from "../../src/queue/bullmq-job-queue.js";

import { RedisBullMqPort } from "../../src/queue/bullmq-port.js";

import { RedisLockStore } from "../../src/queue/lock-store.js";

import { runQueueContract, type ContractPayload } from "../unit/support/queue-contract.js";

// Runs the shared queue contract against a real Redis only when REDIS_URL is set and the
// server answers within about 1.5 s. Otherwise it prints a skip reason and exits 0. It never
// installs or starts Redis. Each test uses its own queue name and key prefix, cleaned afterward.

const PROBE_TIMEOUT_MS = 1500;

// A hosted Redis can be 200+ ms away, and one reservation makes several calls. A 1 s lease
// then expires before the ack. 10 s keeps the semantics and tolerates remote latency.
const LEASE_MS = 10_000;

// Backoff is floor(0.5 * BACKOFF_BASE_MS) = 2000 ms, well above one round trip, so the
// "not yet retryable" check is meaningful. PAST_BACKOFF_MS waits it out.
const BACKOFF_BASE_MS = 4000;

const PAST_BACKOFF_MS = 3000;

const url = process.env.REDIS_URL;

async function reachable(): Promise<boolean> {

    if (url === undefined || url === "") {

        console.log("SKIP queue-contract-redis: REDIS_URL is not set");

        return false;
    }

    const probe = new Redis(url, {

        connectTimeout: PROBE_TIMEOUT_MS,

        maxRetriesPerRequest: 1,

        retryStrategy: () => null,

        lazyConnect: true
    });

    // Without a listener ioredis prints each connection error. The catch below reports it.
    probe.on("error", () => undefined);

    try {

        await probe.connect();

        await probe.ping();

        return true;

    } catch {

        console.log(`SKIP queue-contract-redis: Redis not reachable within ${PROBE_TIMEOUT_MS} ms`);

        return false;

    } finally {

        probe.disconnect();
    }
}

if (await reachable()) {

    const parsed = new URL(url as string);

    runQueueContract("BullMqJobQueue with real Redis", {

        leaseMs: LEASE_MS,

        pastBackoffMs: PAST_BACKOFF_MS,

        create: async options => {

            const redis = new Redis(url as string, { maxRetriesPerRequest: 1 });

            const prefix = `agentic-cicd-test-${randomUUID().slice(0, 8)}`;

            const port = new RedisBullMqPort<ItemData<ContractPayload>>({

                queueName: "contract",

                prefix,

                redis,

                lockMs: LEASE_MS,

                connection: {

                    host: parsed.hostname,

                    port: parsed.port === "" ? 6379 : Number(parsed.port),

                    username: parsed.username === "" ? undefined : decodeURIComponent(parsed.username),

                    password: parsed.password === "" ? undefined : decodeURIComponent(parsed.password),

                    maxRetriesPerRequest: null
                }
            });

            return {

                queue: new BullMqJobQueue<ContractPayload>({

                    port,

                    ...options,

                    backoffBaseMs: BACKOFF_BASE_MS,

                    backoffMaxMs: 10_000,

                    random: () => 0.5,

                    lockStore: new RedisLockStore(redis, `${prefix}:lock:`)
                }),

                advance: ms => sleep(ms),

                close: async () => {

                    const keys = await redis.keys(`${prefix}:*`);

                    if (keys.length > 0) {

                        await redis.del(...keys);
                    }

                    await port.close();

                    redis.disconnect();
                }
            };
        }
    });
}
