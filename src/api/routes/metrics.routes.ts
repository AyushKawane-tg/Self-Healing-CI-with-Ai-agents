import { Router } from "express";

import type { MetricsController } from "../../controllers/metrics.controller.js";

import { requireRole } from "../middleware/auth.js";

export function metricsRouter(controller: MetricsController): Router {

    const router = Router();

    router.get("/summary", requireRole("viewer"), async (_request, response) => {

        response.json(await controller.summary());
    });

    return router;
}
