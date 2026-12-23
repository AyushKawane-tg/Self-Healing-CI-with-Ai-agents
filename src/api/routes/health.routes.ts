import { Router } from "express";

import type { DataStore } from "../../repositories/repository.interfaces.js";

// /health reports that the process is up. /ready reports that it can serve requests,
// which needs a configured data store. Neither route needs an API key.
export function healthRouter(store: DataStore | null): Router {

    const router = Router();

    router.get("/health", (_request, response) => {

        response.json({ status: "ok" });
    });

    router.get("/ready", (_request, response) => {

        if (store === null) {

            response.status(503).json({

                status: "not_ready",

                reason: "no data store is configured"
            });

            return;
        }

        response.json({ status: "ready", dataStore: store.kind });
    });

    return router;
}
