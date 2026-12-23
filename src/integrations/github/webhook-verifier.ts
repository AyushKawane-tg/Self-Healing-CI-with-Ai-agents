import {
    createHmac,
    timingSafeEqual
} from "node:crypto";

export const SIGNATURE_HEADER = "x-hub-signature-256";

const SIGNATURE_PATTERN = /^sha256=([0-9a-f]{64})$/;

export type WebhookRejectReason =
    | "missing_secret"
    | "missing_signature"
    | "malformed_signature"
    | "signature_mismatch";

export type WebhookVerification =
    | { valid: true }
    | { valid: false; reason: WebhookRejectReason };

export interface WebhookVerificationInput {

    // Undefined or empty means the webhook is not configured. The check fails closed.
    secret: string | undefined;

    // The exact bytes GitHub signed. Parsed JSON is not acceptable here.
    body: Buffer;

    signatureHeader: string | undefined;
}

// Returns the value GitHub sends in X-Hub-Signature-256 for a body and secret.
export function signWebhookBody(secret: string, body: Buffer): string {

    const digest = createHmac("sha256", secret)
        .update(body)
        .digest("hex");

    return `sha256=${digest}`;
}

// Compares the header with HMAC-SHA256(secret, body) in constant time.
export function verifyWebhookSignature(
    input: WebhookVerificationInput
): WebhookVerification {

    if (input.secret === undefined || input.secret.length === 0) {

        return { valid: false, reason: "missing_secret" };
    }

    if (input.signatureHeader === undefined || input.signatureHeader.length === 0) {

        return { valid: false, reason: "missing_signature" };
    }

    const match = SIGNATURE_PATTERN.exec(input.signatureHeader);

    if (match === null) {

        return { valid: false, reason: "malformed_signature" };
    }

    const expected = Buffer.from(

        createHmac("sha256", input.secret)
            .update(input.body)
            .digest("hex"),

        "hex"
    );

    const received = Buffer.from(match[1]!, "hex");

    if (!timingSafeEqual(expected, received)) {

        return { valid: false, reason: "signature_mismatch" };
    }

    return { valid: true };
}
