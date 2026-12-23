import { randomUUID } from "node:crypto";

import type { Server } from "node:http";

import type { AddressInfo } from "node:net";

import { loadApiConfig } from "../../../src/config/api.config.js";

import { createApp } from "../../../src/api/app.js";

import { InMemoryDeliveryStore } from "../../../src/integrations/github/webhook-guard.js";

import { MemoryJobQueue } from "../../../src/queue/memory-job-queue.js";

import type { RepairJobPayload } from "../../../src/domain/repair-job.js";

import { createMemoryDataStore } from "../../../src/repositories/memory/memory-data-store.js";

import type {
    DataStore,
    JobEntity
} from "../../../src/repositories/repository.interfaces.js";

// Synthetic credentials only. None of them is a real key or secret.
export const KEYS = {

    viewer: "synthetic-viewer-key-0001",

    operator: "synthetic-operator-key-0002",

    approver: "synthetic-approver-key-0003"
} as const;

export const WEBHOOK_SECRET = "synthetic-webhook-secret-for-tests";

export const BOT_LOGIN = "agentic-cicd[bot]";

export interface HarnessOptions {

    store?: DataStore | null;

    rateCapacity?: number;

    rateRefillPerSecond?: number;

    eventPollMs?: number;

    reportsRoot?: string;
}

export interface Harness {

    baseUrl: string;

    store: DataStore;

    queue: MemoryJobQueue<RepairJobPayload>;

    close(): Promise<void>;
}

export interface Reply {

    status: number;

    headers: Headers;

    json: unknown;

    text: string;
}

// Starts the real app on a free port. Config comes from loadApiConfig, so the tests
// exercise the same env parsing the server uses.
export async function startHarness(options: HarnessOptions = {}): Promise<Harness> {

    const config = loadApiConfig({

        API_KEYS: [

            `viewer-1:viewer:${KEYS.viewer}`,

            `operator-1:operator:${KEYS.operator}`,

            `approver-1:approver:${KEYS.approver}`
        ].join(","),

        GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET,

        GITHUB_APP_BOT_LOGIN: BOT_LOGIN,

        API_RATE_LIMIT_CAPACITY: String(options.rateCapacity ?? 1000),

        API_RATE_LIMIT_REFILL_PER_SECOND: String(options.rateRefillPerSecond ?? 1000)
    });

    // Tests inspect this store even when the app runs without one (store: null).
    const store = options.store ?? createMemoryDataStore();

    const queue = new MemoryJobQueue<RepairJobPayload>({

        maxAttempts: 3,

        backoffBaseMs: 1,

        backoffMaxMs: 1
    });

    const app = createApp({

        config,

        store: options.store === null ? null : store,

        queue,

        deliveries: new InMemoryDeliveryStore(),

        events: { pollIntervalMs: options.eventPollMs ?? 1000 },

        ...(options.reportsRoot === undefined ? {} : { reportsRoot: options.reportsRoot })
    });

    const server: Server = await new Promise((resolve, reject) => {

        const listening = app.listen(0, "127.0.0.1", () => resolve(listening));

        listening.on("error", reject);
    });

    const address = server.address() as AddressInfo;

    return {

        baseUrl: `http://127.0.0.1:${address.port}`,

        store,

        queue,

        close: () => new Promise<void>((resolve, reject) => {

            server.close(error => (error ? reject(error) : resolve()));
        })
    };
}

// Inserts a job record directly. Tests that need a job in a given state use this.
export async function seedJob(

    store: DataStore,

    overrides: Partial<JobEntity> = {}
): Promise<JobEntity> {

    const now = new Date().toISOString();

    const id = randomUUID();

    return store.jobs.insert({

        id,

        idempotencyKey: `seed-${id}`,

        repository: "synthetic-org/calculator-demo",

        headSha: "4b825dc642cb6eb9a060e54bf8d69288fbee4904",

        failingJobName: "CI",

        runId: 1,

        headBranch: "main",

        state: "queued",

        reason: null,

        validatedPatchSha256: null,

        createdAt: now,

        updatedAt: now,

        ...overrides
    });
}

export async function call(

    harness: Harness,

    method: string,

    path: string,

    options: {

        key?: string;

        json?: unknown;

        rawBody?: Buffer;

        headers?: Record<string, string>;
    } = {}
): Promise<Reply> {

    const headers: Record<string, string> = { ...options.headers };

    if (options.key !== undefined) {

        headers.authorization = `Bearer ${options.key}`;
    }

    let body: string | undefined;

    if (options.rawBody !== undefined) {

        // The fixtures are UTF-8 JSON, so the string carries the same bytes.
        body = options.rawBody.toString("utf8");

        headers["content-type"] ??= "application/json";
    } else if (options.json !== undefined) {

        body = JSON.stringify(options.json);

        headers["content-type"] = "application/json";
    }

    const response = await fetch(`${harness.baseUrl}${path}`, { method, headers, body });

    const text = await response.text();

    let json: unknown = null;

    try {

        json = JSON.parse(text) as unknown;
    } catch {

        json = null;
    }

    return { status: response.status, headers: response.headers, json, text };
}
