import { Router } from "express";

import type { OpsController } from "../../controllers/ops.controller.js";

import { requireRole } from "../middleware/auth.js";

import {
    jobIdSchema,
    pageQuerySchema,
    parseInput
} from "../middleware/validate.js";

const auditQuerySchema = pageQuerySchema.extend({

    jobId: jobIdSchema.optional()
});

export function queueRouter(controller: OpsController): Router {

    const router = Router();

    router.get("/status", requireRole("viewer"), async (_request, response) => {

        response.json(await controller.queueStatus());
    });

    return router;
}

export function auditRouter(controller: OpsController): Router {

    const router = Router();

    router.get("/", requireRole("viewer"), async (request, response) => {

        const query = parseInput(auditQuerySchema, request.query);

        response.json(await controller.audit({ limit: query.limit, offset: query.offset }, query.jobId));
    });

    return router;
}
