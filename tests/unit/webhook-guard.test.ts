import assert from "node:assert/strict";

import { describe, it } from "node:test";

import {
    DELIVERY_TTL_MS,
    InMemoryDeliveryStore,
    guardDelivery
} from "../../src/integrations/github/webhook-guard.js";

const NOW = Date.parse("2026-01-15T12:00:00.000Z");

const RECENT = "2026-01-15T11:00:00.000Z";

describe("guardDelivery", () => {

    it("accepts a fresh delivery once and rejects a replay of the same delivery ID", async () => {

        const store = new InMemoryDeliveryStore();

        const first = await guardDelivery({

            deliveryId: "synthetic-delivery-1",

            updatedAt: RECENT,

            nowMs: NOW,

            store
        });

        const replay = await guardDelivery({

            deliveryId: "synthetic-delivery-1",

            updatedAt: RECENT,

            nowMs: NOW + 1000,

            store
        });

        assert.deepEqual(first, { accepted: true });

        assert.deepEqual(replay, { accepted: false, reason: "duplicate_delivery" });
    });

    it("forgets a delivery ID after the 24 hour TTL", async () => {

        const store = new InMemoryDeliveryStore();

        await guardDelivery({

            deliveryId: "synthetic-delivery-2",

            updatedAt: RECENT,

            nowMs: NOW,

            store
        });

        const later = await guardDelivery({

            deliveryId: "synthetic-delivery-2",

            updatedAt: new Date(NOW + DELIVERY_TTL_MS - 1000).toISOString(),

            nowMs: NOW + DELIVERY_TTL_MS + 1000,

            store
        });

        assert.deepEqual(later, { accepted: true });
    });

    it("rejects a payload whose updated_at is older than 24 hours", async () => {

        const store = new InMemoryDeliveryStore();

        const stale = await guardDelivery({

            deliveryId: "synthetic-delivery-3",

            updatedAt: new Date(NOW - DELIVERY_TTL_MS - 60_000).toISOString(),

            nowMs: NOW,

            store
        });

        assert.deepEqual(stale, { accepted: false, reason: "stale_payload" });
    });

    it("rejects a missing delivery ID, a missing timestamp, and an unparseable timestamp", async () => {

        const store = new InMemoryDeliveryStore();

        assert.deepEqual(

            await guardDelivery({ deliveryId: undefined, updatedAt: RECENT, nowMs: NOW, store }),

            { accepted: false, reason: "missing_delivery_id" }
        );

        assert.deepEqual(

            await guardDelivery({ deliveryId: "synthetic-delivery-4", updatedAt: undefined, nowMs: NOW, store }),

            { accepted: false, reason: "invalid_updated_at" }
        );

        assert.deepEqual(

            await guardDelivery({ deliveryId: "synthetic-delivery-5", updatedAt: "not-a-date", nowMs: NOW, store }),

            { accepted: false, reason: "invalid_updated_at" }
        );
    });

    it("does not record a delivery that fails the age check", async () => {

        const store = new InMemoryDeliveryStore();

        await guardDelivery({

            deliveryId: "synthetic-delivery-6",

            updatedAt: new Date(NOW - DELIVERY_TTL_MS - 60_000).toISOString(),

            nowMs: NOW,

            store
        });

        const retry = await guardDelivery({

            deliveryId: "synthetic-delivery-6",

            updatedAt: RECENT,

            nowMs: NOW,

            store
        });

        assert.deepEqual(retry, { accepted: true });
    });
});
