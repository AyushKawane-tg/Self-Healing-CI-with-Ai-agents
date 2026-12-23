import express, {
    Router,
    type Express
} from "express";

import type { ApiConfig } from "../config/api.config.js";

import { EventsController, type EventStreamOptions } from "../controllers/events.controller.js";

import { JobDetailsController } from "../controllers/job-details.controller.js";

import { JobsController } from "../controllers/jobs.controller.js";

import { OpsController } from "../controllers/ops.controller.js";

import { DEFAULT_REPORTS_ROOT } from "../services/report.service.js";

import { DURATION_SAMPLE_SIZE, MetricsController } from "../controllers/metrics.controller.js";

import { RepositoriesController } from "../controllers/repositories.controller.js";

import { WebhooksController } from "../controllers/webhooks.controller.js";

import type { DeliveryStore } from "../integrations/github/webhook-guard.js";

import type { RepairJobPayload } from "../domain/repair-job.js";

import type { JobQueue } from "../queue/job-queue.js";

import type { DataStore } from "../repositories/repository.interfaces.js";

import { authenticate, getPrincipal } from "./middleware/auth.js";

import {
    ApiError,
    errorHandler,
    notFoundHandler
} from "./middleware/error-handler.js";

import { TokenBucketLimiter, rateLimit } from "./middleware/rate-limit.js";

import { eventsRouter } from "./routes/events.routes.js";

import { healthRouter } from "./routes/health.routes.js";

import { jobDetailsRouter } from "./routes/job-details.routes.js";

import { jobsRouter } from "./routes/jobs.routes.js";

import {
    auditRouter,
    queueRouter
} from "./routes/ops.routes.js";

import { metricsRouter } from "./routes/metrics.routes.js";

import { repositoriesRouter } from "./routes/repositories.routes.js";

import { webhookRouter } from "./routes/webhooks.routes.js";

export type AppConfig = Pick<

    ApiConfig,

    "apiKeys" | "webhookSecret" | "appBotLogin" | "rateLimit"
>;

export interface AppDeps {

    config: AppConfig;

    // Null means no data store is configured. /ready then returns 503, and every /api
    // route returns 503.
    store: DataStore | null;

    queue: JobQueue<RepairJobPayload>;

    deliveries: DeliveryStore;

    clock?: () => number;

    // Polling interval and heartbeat for GET /api/events. Defaults apply when omitted.
    events?: Partial<EventStreamOptions>;

    // Directory that holds reports/<jobId>/. Report files outside it are never served.
    reportsRoot?: string;
}

// Builds the Express app without listening. Tests listen on port 0.
export function createApp(deps: AppDeps): Express {

    const clock = deps.clock ?? Date.now;

    const app = express();

    app.disable("x-powered-by");

    app.use(healthRouter(deps.store));

    if (deps.store === null) {

        app.use("/api", (_request, _response, next) => {

            next(new ApiError(503, "data_store_unavailable", "No data store is configured"));
        });

    } else {

        const store = deps.store;

        // The webhook route is authenticated by its signature, so it sits before the API-key chain.
        app.use("/api/webhooks", webhookRouter(new WebhooksController({

            store,

            queue: deps.queue,

            deliveries: deps.deliveries,

            webhookSecret: deps.config.webhookSecret,

            appBotLogin: deps.config.appBotLogin,

            clock
        })));

        const limiter = new TokenBucketLimiter(deps.config.rateLimit, clock);

        const authenticated = Router();

        authenticated.use(authenticate(deps.config.apiKeys));

        authenticated.use(rateLimit(limiter, request => getPrincipal(request).keyId));

        authenticated.use(express.json({ limit: "100kb" }));

        authenticated.use(

            "/repositories",

            repositoriesRouter(new RepositoriesController(store, clock))
        );

        authenticated.use(

            "/jobs",

            jobsRouter(new JobsController(store, deps.queue, clock))
        );

        const jobDetails = new JobDetailsController(store, deps.reportsRoot ?? DEFAULT_REPORTS_ROOT);

        authenticated.use(

            "/jobs",

            jobDetailsRouter(jobDetails)
        );

        const ops = new OpsController(store, deps.queue, clock);

        authenticated.use("/queue", queueRouter(ops));

        authenticated.use("/audit", auditRouter(ops));

        authenticated.use(

            "/metrics",

            metricsRouter(new MetricsController(store, deps.queue, clock, () => jobDetails.recentUsage(DURATION_SAMPLE_SIZE)))
        );

        authenticated.use(

            "/events",

            eventsRouter(new EventsController(store, deps.events))
        );

        app.use("/api", authenticated);
    }

    app.use(notFoundHandler);

    app.use(errorHandler);

    return app;
}
