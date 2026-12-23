import { createPrivateKey, createSign } from "node:crypto";

// GitHub accepts app JWTs that expire within 10 minutes. 9 minutes leaves room for
// clock drift, and iat is set 60 seconds back for the same reason.
export const APP_JWT_LIFETIME_SECONDS = 9 * 60;

export const APP_JWT_IAT_SKEW_SECONDS = 60;

export interface AppJwtInput {

    appId: string;

    // PEM text. Literal "\n" sequences are accepted, because env files often hold one line.
    privateKey: string;

    nowMs: number;
}

const APP_ID_PATTERN = /^[0-9]{1,20}$/;

function base64Url(input: Buffer | string): string {

    return Buffer.from(input).toString("base64url");
}

export function normalizePrivateKey(privateKey: string): string {

    return privateKey.includes("\\n") && !privateKey.includes("\n")

        ? privateKey.replace(/\\n/g, "\n")

        : privateKey;
}

// Builds an RS256 JWT for authenticating as the GitHub App. Error messages never
// contain the key.
export function createAppJwt(input: AppJwtInput): string {

    if (!APP_ID_PATTERN.test(input.appId)) {

        throw new Error("GITHUB_APP_ID must be a numeric app ID");
    }

    let key;

    try {

        key = createPrivateKey(normalizePrivateKey(input.privateKey));

    } catch {

        throw new Error("GITHUB_APP_PRIVATE_KEY is not a valid PEM private key");
    }

    if (key.asymmetricKeyType !== "rsa") {

        throw new Error("GITHUB_APP_PRIVATE_KEY must be an RSA key");
    }

    const nowSeconds = Math.floor(input.nowMs / 1000);

    const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));

    const payload = base64Url(JSON.stringify({

        iat: nowSeconds - APP_JWT_IAT_SKEW_SECONDS,

        exp: nowSeconds + APP_JWT_LIFETIME_SECONDS,

        iss: input.appId
    }));

    const signer = createSign("RSA-SHA256");

    signer.update(`${header}.${payload}`);

    const signature = signer.sign(key);

    return `${header}.${payload}.${base64Url(signature)}`;
}
