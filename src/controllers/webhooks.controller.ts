import { randomUUID } from "node:crypto";

import { z } from "zod";

import { ApiError } from "../api/middleware/error-handler.js";

import { idempotencyKey } from "../domain/idempotency.js";

import type { RepairJobPayload } from "../domain/repair-job.js";

import {
    SIGNATURE_HEADER,
    verifyWebhookSignature
} from "../integrations/github/webhook-verifier.js";

import {
    guardDelivery,
    type DeliveryStore
} from "../integrations/github/webhook-guard.js";

import { parseWorkflowRunEvent } from "../integrations/github/workflow-run-parser.js";

import type { JobQueue } from "../queue/job-queue.js";

import type { DataStore } from "../repositories/repository.interfaces.js";

import { recordAudit } from "../services/job-lifecycle.service.js";

export const WORKFLOW_RUN_EVENT = "workflow_run";

const SYSTEM_ACTOR = "github-webhook";

export interface WebhookReceipt {

    body: Buffer | undefined;

    signature: string | undefined;

    event: string | undefined;

    deliveryId: string | undefined;
}

export interface WebhookResponse {

    status: number;

    body: Record<string, unknown>;
}

export interface WebhooksControllerDeps {

    store: DataStore;

    queue: JobQueue<RepairJobPayload>;

    deliveries: DeliveryStore;

    webhookSecret: string | null;

    appBotLogin: string | null;

    clock: () => number;
}

const timestampSchema = z.object({

    workflow_run: z.object({

        updated_at: z.string()
    })
});

export class WebhooksController {

    constructor(private readonly deps: WebhooksControllerDeps) {}

    // Order: signature, then event type, then replay guard, then parsing, then enqueue.
    // A signature failure reveals nothing about the configuration.
    async receive(receipt: WebhookReceipt): Promise<WebhookResponse> {

        if (receipt.body === undefined) {

            throw new ApiError(415, "unsupported_media_type", "Webhooks must be sent as application/json");
        }

        const verification = verifyWebhookSignature({

            secret: this.deps.webhookSecret ?? undefined,

            body: receipt.body,

            signatureHeader: receipt.signature
        });

        if (!verification.valid) {

            throw new ApiError(401, "invalid_signature", "The webhook signature is missing or does not match");
        }

        const event = receipt.event ?? "";

        if (event !== WORKFLOW_RUN_EVENT) {

            return { status: 202, body: { status: "ignored", reason: `event ${event || "missing"} is not handled` } };
        }

        let payload: unknown;

        try {

            payload = JSON.parse(receipt.body.toString("utf8"));

        } catch {

            throw new ApiError(400, "invalid_json", "The webhook body is not valid JSON");
        }

        const timestamp = timestampSchema.safeParse(payload);

        const guard = await guardDelivery({

            deliveryId: receipt.deliveryId,

            updatedAt: timestamp.success ? timestamp.data.workflow_run.updated_at : undefined,

            nowMs: this.deps.clock(),

            store: this.deps.deliveries
        });

        if (!guard.accepted) {

            if (guard.reason === "duplicate_delivery") {

                return { status: 200, body: { status: "duplicate" } };
            }

            if (guard.reason === "stale_payload") {

                throw new ApiError(422, "stale_payload", "The workflow run is older than 24 hours");
            }

            throw new ApiError(400, "invalid_webhook", "The webhook is missing a delivery ID or a valid timestamp");
        }

        const parsed = parseWorkflowRunEvent(payload, { appBotLogin: this.deps.appBotLogin });

        if (!parsed.relevant) {

            return { status: 202, body: { status: "ignored", reason: parsed.reason } };
        }

        const failure = parsed.failure;

        // A run with no failing job name falls back to the event name. The key rejects empty parts.
        const failingJobName = failure.workflowName === "" ? "workflow_run" : failure.workflowName;

        let key: string;

        try {

            key = idempotencyKey({

                repository: failure.repository,

                headSha: failure.headSha,

                failingJobName
            });

        } catch (error) {

            throw new ApiError(422, "unsupported_payload", error instanceof Error ? error.message : String(error));
        }

        const jobId = randomUUID();

        const now = new Date(this.deps.clock()).toISOString();

        const payloadForQueue: RepairJobPayload = {

            jobId,

            repository: failure.repository,

            headSha: failure.headSha,

            failingJobName
        };

        // The queue is the gate. enqueue is atomic per key, so two identical runs cannot both create a job.
        const enqueued = await this.deps.queue.enqueue(key, payloadForQueue);

        if (!enqueued.created) {

            const existing = await this.deps.store.jobs.list({

                where: { idempotencyKey: key },

                limit: 1,

                offset: 0
            });

            return {

                status: 200,

                body: { status: "duplicate_job", jobId: existing.items[0]?.id ?? null }
            };
        }

        await this.deps.store.jobs.insert({

            id: jobId,

            idempotencyKey: key,

            repository: failure.repository,

            headSha: failure.headSha,

            failingJobName,

            runId: failure.runId,

            headBranch: failure.headBranch,

            state: "queued",

            reason: null,

            validatedPatchSha256: null,

            createdAt: now,

            updatedAt: now
        });

        await this.deps.store.webhookEvents.insert({

            id: receipt.deliveryId ?? "",

            event,

            repository: failure.repository,

            jobId,

            receivedAt: now
        });

        await recordAudit(this.deps.store, {

            actor: SYSTEM_ACTOR,

            action: "job.enqueued",

            jobId,

            detail: `workflow run ${failure.runId} on ${failure.headBranch}`,

            at: now
        });

        return { status: 202, body: { jobId, status: "queued" } };
    }
}
