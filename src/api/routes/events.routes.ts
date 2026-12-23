import { Router } from "express";

import type { EventsController } from "../../controllers/events.controller.js";

import { requireRole } from "../middleware/auth.js";

// GET /api/events. Server-sent events. The client sends the bearer key in a header, so
// it reads the stream with fetch rather than EventSource, which cannot set headers.
export function eventsRouter(controller: EventsController): Router {

    const router = Router();

    router.get("/", requireRole("viewer"), (_request, response) => {

        controller.open(response);
    });

    return router;
}
