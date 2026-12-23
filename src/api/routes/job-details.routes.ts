import { Router } from "express";

import type { JobDetailsController } from "../../controllers/job-details.controller.js";

import { requireRole } from "../middleware/auth.js";

import {
    jobIdSchema,
    parseInput
} from "../middleware/validate.js";

// Mounted at /api/jobs next to the jobs router. Every route is read-only and needs viewer.
export function jobDetailsRouter(controller: JobDetailsController): Router {

    const router = Router();

    router.get("/:jobId/validations", requireRole("viewer"), async (request, response) => {

        response.json(await controller.validations(parseInput(jobIdSchema, request.params.jobId)));
    });

    router.get("/:jobId/diff", requireRole("viewer"), async (request, response) => {

        response.json(await controller.diff(parseInput(jobIdSchema, request.params.jobId)));
    });

    router.get("/:jobId/retries", requireRole("viewer"), async (request, response) => {

        response.json(await controller.retries(parseInput(jobIdSchema, request.params.jobId)));
    });

    router.get("/:jobId/root-cause", requireRole("viewer"), async (request, response) => {

        response.json(await controller.rootCause(parseInput(jobIdSchema, request.params.jobId)));
    });

    router.get("/:jobId/usage", requireRole("viewer"), async (request, response) => {

        response.json(await controller.usage(parseInput(jobIdSchema, request.params.jobId)));
    });

    return router;
}
