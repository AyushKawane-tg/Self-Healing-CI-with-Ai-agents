import "dotenv/config";

import { randomUUID } from "node:crypto";

import type { Server } from "node:http";

import { createApp } from "./api/app.js";

import { loadApiConfig } from "./config/api.config.js";

import { loadRetryConfig } from "./config/retry.config.js";

import { createInfra, type Infra } from "./composition/infra.js";

import { createRealWorkflowDeps } from "./composition/real-deps.js";

import { RepoConcurrency } from "./domain/repo-concurrency.js";

import type { RepairJobPayload } from "./domain/repair-job.js";

import { InMemoryDeliveryStore } from "./integrations/github/webhook-guard.js";

import { setupTracing } from "./observability/otlp.js";
import { logger } from "./utils/logger.js";

import { RepairWorker, type RepairWorkerOptions } from "./workers/repair-worker.js";

import {

    runRepairWorkflow,

    type WorkflowResult
} from "./workflows/repair.workflow.js";

const WORKER_OPTIONS: Omit<RepairWorkerOptions, "workerId" | "jobDeadlineMs"> = {

    leaseMs: 60000,

    heartbeatMs: 15000,

    shutdownDeadlineMs: 30000,

    pollIntervalMs: 1000
};

// The services read the demo repository from a fixed path, so the workflow can repair only that
// fixture. Other repositories are refused with a manual review status.
function refusedResult(jobId: string, reason: string): WorkflowResult {

    return {

        jobId,

        status: "manual_review_required",

        reason,

        states: [],

        outcome: null,

        workspacePaths: [],

        durationMs: 0
    };
}

function startServer(): void {

    let config: ReturnType<typeof loadApiConfig>;

    let retry: ReturnType<typeof loadRetryConfig>;

    try {

        config = loadApiConfig(process.env);

        retry = loadRetryConfig(process.env);

    } catch (error) {

        // The message names variables only, never their values.
        console.error(`Startup refused: ${error instanceof Error ? error.message : String(error)}`);

        process.exitCode = 1;

        return;
    }

    createInfra(config, retry, process.env)

        .then(infra => runServer(config, retry, infra))

        .catch((error: unknown) => {

            // InfraError messages name variables only, never their values.
            console.error(`Startup refused: ${error instanceof Error ? error.message : String(error)}`);

            process.exitCode = 1;
        });
}

function runServer(

    config: ReturnType<typeof loadApiConfig>,

    retry: ReturnType<typeof loadRetryConfig>,

    infra: Infra

): void {

    const { store, queue } = infra;
    // Registers an OTLP exporter only when OTLP_ENDPOINT is set.
    const tracing = setupTracing(process.env);
    const app = createApp({

        config,

        store,

        queue,

        deliveries: new InMemoryDeliveryStore()
    });

    const server: Server = app.listen(config.port, () => {

        logger.info("API listening", { port: (server.address() as { port: number }).port, dataStore: store?.kind ?? "none" });
    });

    let worker: RepairWorker | null = null;

    if (store !== null && config.workerEnabled) {

        const allowlist = new Set(config.repairRepositoryAllowlist);

        worker = new RepairWorker({

            queue,

            store,

            concurrency: new RepoConcurrency(1),

            runJob: (job, signal) => allowlist.has(job.repository)

                ? runRepairWorkflow(

                    { jobId: job.jobId, repository: job.repository, config: retry, signal },

                    createRealWorkflowDeps()
                )

                : Promise.resolve(refusedResult(job.jobId, `Repository ${job.repository} is not in REPAIR_REPOSITORY_ALLOWLIST`))
        }, {

            ...WORKER_OPTIONS,

            workerId: `worker-${process.pid}-${randomUUID().slice(0, 8)}`,

            jobDeadlineMs: retry.jobDeadlineMs
        });

        worker.start().catch((error: unknown) => {

            logger.error("Worker stopped with an error", {

                reason: error instanceof Error ? error.message : String(error)
            });
        });
    }

    let stopping = false;

    // Stops the worker, closes infrastructure and flushes tracing. Each step logs its own
    // failure and the next step still runs, so this promise never rejects.
    const drainAndExit = async (): Promise<void> => {
        try {
            await worker?.stop();
        } catch (error: unknown) {
            logger.error("Worker failed to stop cleanly", {
                reason: error instanceof Error ? error.message : String(error)
            });
        }

        try {
            await infra.close();
        } catch (error: unknown) {
            logger.error("Infrastructure failed to close cleanly", {
                reason: error instanceof Error ? error.message : String(error)
            });
        }

        try {
            await tracing?.shutdown();
        } catch (error: unknown) {
            logger.warn("Tracing did not flush before shutdown", {
                reason: error instanceof Error ? error.message : String(error)
            });
        }

        process.exit(0);
    };

    const shutdown = (signal: NodeJS.Signals): void => {

        if (stopping) {

            return;
        }

        stopping = true;

        logger.info("Shutdown requested", { signal });

        server.close();

        void drainAndExit();
    };

    process.on("SIGTERM", shutdown);

    process.on("SIGINT", shutdown);
}

startServer();
