import { Router } from "express";

import { z } from "zod";

import type { RepositoriesController } from "../../controllers/repositories.controller.js";

import { getPrincipal, requireRole } from "../middleware/auth.js";

import { pageQuerySchema, parseInput } from "../middleware/validate.js";

// Full name in owner/name form.
const createRepositorySchema = z.object({

    fullName: z.string().regex(/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/, "must be owner/name")
});

export function repositoriesRouter(controller: RepositoriesController): Router {

    const router = Router();

    router.get("/", requireRole("viewer"), async (request, response) => {

        const page = parseInput(pageQuerySchema, request.query);

        response.json(await controller.list(page));
    });

    router.post("/", requireRole("operator"), async (request, response) => {

        const input = parseInput(createRepositorySchema, request.body);

        const repository = await controller.create(getPrincipal(request), input);

        response.status(201).json(repository);
    });

    return router;
}
