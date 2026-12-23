import assert from "node:assert/strict";

import { describe, it } from "node:test";

import {
    MINIMUM_GITHUB_PERMISSIONS,
    buildInstallationTokenRequest
} from "../../src/integrations/github/github.port.js";

describe("GitHub minimum permissions", () => {

    it("grants only the permissions the port needs", () => {

        assert.deepEqual(MINIMUM_GITHUB_PERMISSIONS, {

            contents: "write",

            pull_requests: "write",

            checks: "write",

            actions: "read",

            metadata: "read"
        });
    });

    it("does not grant administration, workflow, or secret scopes", () => {

        const names = Object.keys(MINIMUM_GITHUB_PERMISSIONS);

        for (const forbidden of ["administration", "workflows", "secrets", "members"]) {

            assert.equal(names.includes(forbidden), false, `${forbidden} must not be granted`);
        }
    });

    it("builds an installation token request limited to the named repositories", () => {

        const request = buildInstallationTokenRequest(["calculator-demo", "calculator-demo", "other-repo"]);

        assert.deepEqual(request.repositories, ["calculator-demo", "other-repo"]);

        assert.deepEqual(request.permissions, MINIMUM_GITHUB_PERMISSIONS);
    });

    it("returns a copy, so a caller cannot widen the shared permission set", () => {

        const request = buildInstallationTokenRequest(["calculator-demo"]);

        (request.permissions as Record<string, string>).administration = "write";

        assert.equal("administration" in MINIMUM_GITHUB_PERMISSIONS, false);
    });

    it("fails closed on an empty repository list and on an invalid name", () => {

        assert.throws(() => buildInstallationTokenRequest([]), /At least one repository/);

        assert.throws(() => buildInstallationTokenRequest(["owner/name"]), /Repository names must be/);
    });
});
