// Replay and duplicate protection for GitHub webhook deliveries.
//
// A delivery is accepted once per X-GitHub-Delivery ID within the TTL, and a
// payload whose updated_at is older than the maximum age is rejected.

export const DELIVERY_TTL_MS = 24 * 60 * 60 * 1000;

export const MAX_PAYLOAD_AGE_MS = 24 * 60 * 60 * 1000;

// Storage port. recordIfAbsent must be atomic: it returns true only for the
// first caller that records an ID that is not already unexpired.
export interface DeliveryStore {

    recordIfAbsent(

        deliveryId: string,

        expiresAtMs: number,

        nowMs: number
    ): Promise<boolean>;
}

// Single-process only. Each process has its own map, so two API instances
// do not share deliveries, and a restart forgets them. Use a shared store
// (for example MongoDB with a TTL index) before running more than one instance.
export class InMemoryDeliveryStore implements DeliveryStore {

    private readonly expiry = new Map<string, number>();

    async recordIfAbsent(

        deliveryId: string,

        expiresAtMs: number,

        nowMs: number
    ): Promise<boolean> {

        for (const [id, expiresAt] of this.expiry) {

            if (expiresAt <= nowMs) {

                this.expiry.delete(id);
            }
        }

        if (this.expiry.has(deliveryId)) {

            return false;
        }

        this.expiry.set(deliveryId, expiresAtMs);

        return true;
    }
}

export type GuardRejectReason =
    | "missing_delivery_id"
    | "invalid_updated_at"
    | "stale_payload"
    | "duplicate_delivery";

export type GuardDecision =
    | { accepted: true }
    | { accepted: false; reason: GuardRejectReason };

export interface GuardInput {

    deliveryId: string | undefined;

    // workflow_run.updated_at from the payload.
    updatedAt: string | undefined;

    nowMs: number;

    store: DeliveryStore;
}

export async function guardDelivery(input: GuardInput): Promise<GuardDecision> {

    if (input.deliveryId === undefined || input.deliveryId.trim() === "") {

        return { accepted: false, reason: "missing_delivery_id" };
    }

    if (input.updatedAt === undefined) {

        return { accepted: false, reason: "invalid_updated_at" };
    }

    const updatedAtMs = Date.parse(input.updatedAt);

    if (Number.isNaN(updatedAtMs)) {

        return { accepted: false, reason: "invalid_updated_at" };
    }

    if (input.nowMs - updatedAtMs > MAX_PAYLOAD_AGE_MS) {

        return { accepted: false, reason: "stale_payload" };
    }

    const recorded = await input.store.recordIfAbsent(

        input.deliveryId,

        input.nowMs + DELIVERY_TTL_MS,

        input.nowMs
    );

    if (!recorded) {

        return { accepted: false, reason: "duplicate_delivery" };
    }

    return { accepted: true };
}
