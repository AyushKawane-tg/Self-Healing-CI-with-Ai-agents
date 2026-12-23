import { Router } from "express";

import { z } from "zod";

import type { JobsController } from "../../controllers/jobs.controller.js";

import { getPrincipal, requireRole } from "../middleware/auth.js";

import {
    jobIdSchema,
    pageQuerySchema,
    parseInput
} from "../middleware/validate.js";

// A SHA-256 hex digest of the validated patch, as the report endpoint returns it.
const decisionSchema = z.object({

    validatedPatchSha256: z.string().regex(/^[0-9a-f]{64}$/, "must be a lowercase SHA-256 hex digest")
});

export function jobsRouter(controller: JobsController): Router {

    const router = Router();

    router.get("/", requireRole("viewer"), async (request, response) => {

        const page = parseInput(pageQuerySchema, request.query);

        response.json(await controller.list(page));
    });

    router.get("/:jobId", requireRole("viewer"), async (request, response) => {

        const jobId = parseInput(jobIdSchema, request.params.jobId);

        response.json(await controller.get(jobId));
    });

    router.get("/:jobId/attempts", requireRole("viewer"), async (request, response) => {

        const jobId = parseInput(jobIdSchema, request.params.jobId);

        const page = parseInput(pageQuerySchema, request.query);

        response.json(await controller.attempts(jobId, page));
    });

    router.get("/:jobId/report", requireRole("viewer"), async (request, response) => {

        const jobId = parseInput(jobIdSchema, request.params.jobId);

        response.json(await controller.report(jobId));
    });

    router.post("/:jobId/retry", requireRole("operator"), async (request, response) => {

        const jobId = parseInput(jobIdSchema, request.params.jobId);

        response.json(await controller.retry(getPrincipal(request), jobId));
    });

    router.post("/:jobId/cancel", requireRole("operator"), async (request, response) => {

        const jobId = parseInput(jobIdSchema, request.params.jobId);

        response.json(await controller.cancel(getPrincipal(request), jobId));
    });

    router.post("/:jobId/approve", requireRole("approver"), async (request, response) => {

        const jobId = parseInput(jobIdSchema, request.params.jobId);

        const body = parseInput(decisionSchema, request.body);

        response.json(await controller.decide(getPrincipal(request), jobId, body.validatedPatchSha256, "approved"));
    });

    router.post("/:jobId/reject", requireRole("approver"), async (request, response) => {

        const jobId = parseInput(jobIdSchema, request.params.jobId);

        const body = parseInput(decisionSchema, request.body);

        response.json(await controller.decide(getPrincipal(request), jobId, body.validatedPatchSha256, "rejected"));
    });

    return router;
}
