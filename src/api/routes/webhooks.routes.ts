import express, { Router } from "express";

import { SIGNATURE_HEADER } from "../../integrations/github/webhook-verifier.js";

import type { WebhooksController } from "../../controllers/webhooks.controller.js";

// POST /github. Authenticated by the GitHub signature, not by an API key. The raw
// body is kept as bytes, because the signature covers the exact bytes GitHub sent.
export function webhookRouter(controller: WebhooksController): Router {

    const router = Router();

    router.post(

        "/github",

        express.raw({ type: "application/json", limit: "1mb" }),

        async (request, response) => {

            const header = (name: string): string | undefined => {

                const value = request.get(name);

                return value === undefined || value === "" ? undefined : value;
            };

            const receipt = await controller.receive({

                body: Buffer.isBuffer(request.body) ? request.body : undefined,

                signature: header(SIGNATURE_HEADER),

                event: header("x-github-event"),

                deliveryId: header("x-github-delivery")
            });

            response.status(receipt.status).json(receipt.body);
        }
    );

    return router;
}
