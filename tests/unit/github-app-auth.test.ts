import assert from "node:assert/strict";

import { generateKeyPairSync, verify } from "node:crypto";

import { describe, it } from "node:test";

import {
    APP_JWT_IAT_SKEW_SECONDS,
    APP_JWT_LIFETIME_SECONDS,
    createAppJwt
} from "../../src/integrations/github/github-app-auth.js";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

const PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

const NOW_MS = 1_800_000_000_000;

describe("createAppJwt", () => {

    it("signs RS256 with the claims GitHub requires", () => {

        const jwt = createAppJwt({ appId: "12345", privateKey: PEM, nowMs: NOW_MS });

        const [header, payload, signature] = jwt.split(".");

        assert.ok(header && payload && signature);

        assert.deepEqual(JSON.parse(Buffer.from(header, "base64url").toString()), { alg: "RS256", typ: "JWT" });

        const claims = JSON.parse(Buffer.from(payload, "base64url").toString()) as Record<string, unknown>;

        const nowSeconds = NOW_MS / 1000;

        assert.equal(claims.iss, "12345");

        assert.equal(claims.iat, nowSeconds - APP_JWT_IAT_SKEW_SECONDS);

        assert.equal(claims.exp, nowSeconds + APP_JWT_LIFETIME_SECONDS);

        assert.equal(APP_JWT_LIFETIME_SECONDS, 540);

        const valid = verify(

            "RSA-SHA256",

            Buffer.from(`${header}.${payload}`),

            publicKey,

            Buffer.from(signature, "base64url")
        );

        assert.equal(valid, true);
    });

    it("accepts a key whose newlines are written as backslash n", () => {

        const oneLine = PEM.replace(/\n/g, "\\n");

        assert.equal(createAppJwt({ appId: "1", privateKey: oneLine, nowMs: NOW_MS }).split(".").length, 3);
    });

    it("rejects a bad key without echoing it", () => {

        const bad = "-----BEGIN PRIVATE KEY-----\nSECRETSECRET\n-----END PRIVATE KEY-----";

        assert.throws(

            () => createAppJwt({ appId: "1", privateKey: bad, nowMs: NOW_MS }),

            (error: Error) => !error.message.includes("SECRETSECRET") && /not a valid PEM/.test(error.message)
        );
    });

    it("rejects a non RSA key and a non numeric app ID", () => {

        const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();

        assert.throws(() => createAppJwt({ appId: "1", privateKey: ec, nowMs: NOW_MS }), /RSA/);

        assert.throws(() => createAppJwt({ appId: "abc", privateKey: PEM, nowMs: NOW_MS }), /numeric/);
    });
});
