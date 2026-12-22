import assert from "node:assert/strict";

import {
    after,
    describe,
    it
} from "node:test";

import {
    dependencyScanValidator,
    parseAuditOutput
} from "../../src/validators/dependency-scan.validator.js";

import {
    buildValidatorContext,
    createTempProject,
    removeTempProject
} from "./support/validator-context.js";

const createdRoots: string[] = [];

after(async () => {

    for (const root of createdRoots) {

        await removeTempProject(root);
    }
});

function auditReport(counts: Record<string, number>): string {

    return JSON.stringify({

        auditReportVersion: 2,

        vulnerabilities: {},

        metadata: {

            vulnerabilities: {

                info: 0,

                low: 0,

                moderate: 0,

                high: 0,

                critical: 0,

                total: 0,

                ...counts
            }
        }
    });
}

describe("parseAuditOutput", () => {

    it("passes a report with no high or critical findings", () => {

        const outcome = parseAuditOutput(auditReport({ moderate: 2, low: 1 }));

        assert.equal(outcome.status, "passed");

        assert.match(outcome.reason, /2 moderate, 1 low/);
    });

    it("fails a report with a high finding", () => {

        assert.equal(parseAuditOutput(auditReport({ high: 1 })).status, "failed");
    });

    it("fails a report with a critical finding", () => {

        assert.equal(parseAuditOutput(auditReport({ critical: 1 })).status, "failed");
    });

    it("blocks an audit error such as a missing lockfile", () => {

        const stdout = JSON.stringify({

            error: {

                code: "ENOLOCK",

                summary: "This command requires an existing lockfile."
            }
        });

        const outcome = parseAuditOutput(stdout);

        assert.equal(outcome.status, "blocked");

        assert.match(outcome.reason, /ENOLOCK/);
    });

    it("blocks output that is not JSON, such as a failed registry request", () => {

        assert.equal(parseAuditOutput("npm error network request failed").status, "blocked");
    });

    it("blocks JSON without a vulnerability summary", () => {

        assert.equal(parseAuditOutput("{}").status, "blocked");

        assert.equal(parseAuditOutput("[]").status, "blocked");
    });

    it("blocks a summary with a non-numeric count", () => {

        const stdout = JSON.stringify({

            metadata: {

                vulnerabilities: { critical: "0", high: 0, moderate: 0, low: 0 }
            }
        });

        assert.equal(parseAuditOutput(stdout).status, "blocked");
    });
});

describe("dependency-scan validator", () => {

    it("is blocked, not passed, when the workspace has no lockfile", async () => {

        // npm audit needs a lockfile and fails before any registry request.
        const root = await createTempProject({});

        createdRoots.push(root);

        const ctx = buildValidatorContext({

            workspacePath: root,

            appliedPaths: []
        });

        const outcome = await dependencyScanValidator.run(ctx);

        assert.equal(outcome.status, "blocked");

        assert.match(outcome.reason, /ENOLOCK/);
    });
});
