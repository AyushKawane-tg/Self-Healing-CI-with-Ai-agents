import assert from "node:assert/strict";

import { describe, it } from "node:test";

import {
    signWebhookBody,
    verifyWebhookSignature
} from "../../src/integrations/github/webhook-verifier.js";

// Synthetic secret. It is not a real GitHub App webhook secret.
const SECRET = "synthetic-webhook-secret-for-tests";

const BODY = Buffer.from(JSON.stringify({ action: "completed", n: 1 }));

describe("verifyWebhookSignature", () => {

    it("accepts a body signed with the same secret", () => {

        const signature = signWebhookBody(SECRET, BODY);

        assert.deepEqual(

            verifyWebhookSignature({
                secret: SECRET,
                body: BODY,
                signatureHeader: signature
            }),

            { valid: true }
        );
    });

    it("rejects a tampered body", () => {

        const signature = signWebhookBody(SECRET, BODY);

        const tampered = Buffer.from(JSON.stringify({ action: "completed", n: 2 }));

        assert.deepEqual(

            verifyWebhookSignature({
                secret: SECRET,
                body: tampered,
                signatureHeader: signature
            }),

            { valid: false, reason: "signature_mismatch" }
        );
    });

    it("rejects a signature made with a wrong secret", () => {

        const signature = signWebhookBody("synthetic-other-secret-value", BODY);

        assert.deepEqual(

            verifyWebhookSignature({
                secret: SECRET,
                body: BODY,
                signatureHeader: signature
            }),

            { valid: false, reason: "signature_mismatch" }
        );
    });

    it("rejects a missing signature header", () => {

        assert.deepEqual(

            verifyWebhookSignature({
                secret: SECRET,
                body: BODY,
                signatureHeader: undefined
            }),

            { valid: false, reason: "missing_signature" }
        );
    });

    it("rejects a signature header that is not sha256 hex", () => {

        assert.deepEqual(

            verifyWebhookSignature({
                secret: SECRET,
                body: BODY,
                signatureHeader: "sha1=abcdef"
            }),

            { valid: false, reason: "malformed_signature" }
        );
    });

    it("fails closed when the secret is missing", () => {

        const signature = signWebhookBody(SECRET, BODY);

        assert.deepEqual(

            verifyWebhookSignature({
                secret: undefined,
                body: BODY,
                signatureHeader: signature
            }),

            { valid: false, reason: "missing_secret" }
        );

        assert.deepEqual(

            verifyWebhookSignature({
                secret: "",
                body: BODY,
                signatureHeader: signature
            }),

            { valid: false, reason: "missing_secret" }
        );
    });
});
