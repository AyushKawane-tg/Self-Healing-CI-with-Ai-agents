import assert from "node:assert/strict";

import { describe, it } from "node:test";

import {
    ConfigError,
    loadApiConfig
} from "../../src/config/api.config.js";

// Synthetic values only.
const VIEWER_KEY = "synthetic-viewer-key-0001";

const APPROVER_KEY = "synthetic-approver-key-0002";

describe("loadApiConfig", () => {

    it("fails closed when API_KEYS is unset", () => {

        assert.throws(

            () => loadApiConfig({}),

            (error: unknown) =>

                error instanceof ConfigError &&

                /API_KEYS is not set/.test(error.message)
        );
    });

    it("fails closed when API_KEYS holds only blanks", () => {

        assert.throws(() => loadApiConfig({ API_KEYS: " , " }), ConfigError);
    });

    it("parses keys with roles and stores only digests", () => {

        const config = loadApiConfig({

            API_KEYS: `viewer-1:viewer:${VIEWER_KEY},approver-1:approver:${APPROVER_KEY}`
        });

        assert.deepEqual(

            config.apiKeys.map(grant => [grant.keyId, grant.role]),

            [["viewer-1", "viewer"], ["approver-1", "approver"]]
        );

        for (const grant of config.apiKeys) {

            assert.equal(grant.digest.length, 32, "SHA-256 digest is 32 bytes");
        }

        assert.equal(JSON.stringify(config).includes(VIEWER_KEY), false);
    });

    it("rejects an unknown role without echoing the key", () => {

        assert.throws(

            () => loadApiConfig({ API_KEYS: `admin-1:admin:${VIEWER_KEY}` }),

            (error: unknown) =>

                error instanceof ConfigError &&

                !error.message.includes(VIEWER_KEY)
        );
    });

    it("rejects a key shorter than 16 characters", () => {

        assert.throws(() => loadApiConfig({ API_KEYS: "viewer-1:viewer:short" }), ConfigError);
    });

    it("rejects a duplicate key ID", () => {

        assert.throws(

            () => loadApiConfig({

                API_KEYS: `dup:viewer:${VIEWER_KEY},dup:approver:${APPROVER_KEY}`
            }),

            /reuses the key ID dup/
        );
    });

    it("applies defaults for port, rate limit, and worker", () => {

        const config = loadApiConfig({ API_KEYS: `viewer-1:viewer:${VIEWER_KEY}` });

        assert.equal(config.port, 3000);

        assert.deepEqual(config.rateLimit, { capacity: 60, refillPerSecond: 5 });

        assert.equal(config.workerEnabled, true);

        assert.equal(config.dataStore, null);

        assert.equal(config.webhookSecret, null);
    });

    it("rejects an out-of-range port and names only the variable", () => {

        assert.throws(

            () => loadApiConfig({ API_KEYS: `viewer-1:viewer:${VIEWER_KEY}`, PORT: "70000" }),

            /PORT must be an integer from 0 to 65535/
        );
    });

    it("rejects an unknown data store name without printing it", () => {

        assert.throws(

            () => loadApiConfig({ API_KEYS: `viewer-1:viewer:${VIEWER_KEY}`, DATA_STORE: "postgres" }),

            (error: unknown) =>

                error instanceof ConfigError &&

                error.message === "Invalid configuration for: DATA_STORE"
        );
    });

    it("reads the webhook secret, bot login, and repository allowlist", () => {

        const config = loadApiConfig({

            API_KEYS: `viewer-1:viewer:${VIEWER_KEY}`,

            GITHUB_WEBHOOK_SECRET: "synthetic-webhook-secret-for-tests",

            GITHUB_APP_BOT_LOGIN: "agentic-cicd[bot]",

            REPAIR_REPOSITORY_ALLOWLIST: "synthetic-org/calculator-demo, synthetic-org/other"
        });

        assert.equal(config.webhookSecret, "synthetic-webhook-secret-for-tests");

        assert.equal(config.appBotLogin, "agentic-cicd[bot]");

        assert.deepEqual(config.repairRepositoryAllowlist, ["synthetic-org/calculator-demo", "synthetic-org/other"]);
    });
});
