import { randomUUID } from "node:crypto";

import { resolve } from "node:path";

import { loadRetryConfig } from "./config/retry.config.js";

import { createRealWorkflowDeps } from "./composition/real-deps.js";

import { redact } from "./utils/redact.util.js";

import {
    runRepairWorkflow,
    type WorkflowResult
} from "./workflows/repair.workflow.js";

// The services read the demo repository from this fixed root, so --repo may
// only name it.
const REPOSITORY_ROOT = resolve(process.cwd(), "demo-repository");

const REPOSITORY_NAME = "calculator-demo";

const USAGE = `Usage: tsx src/main.ts [--repo <path>] [--json] [--help]

Runs the repair lifecycle on the demo repository: baseline tests, failure
collection, diagnosis (Omega with Gemini), repair generation (Tirion),
isolated validation, and report persistence. A validated repair waits for
human approval. Nothing is pushed or merged.

Options:
  --repo <path>  Repository to repair. Only demo-repository is accepted.
                 Default: demo-repository
  --json         Print the full result as JSON.
  --help         Print this message.

Exit codes:
  0  awaiting_human_approval
  1  any other final status, or a runtime error
  2  invalid arguments or configuration

Credentials come from .env (OMEGA_MODEL_API_KEY, OMEGA_MODEL_BASE_URL,
OMEGA_MODEL, TIRION_EXECUTABLE). They are never printed.
`;

interface CliOptions {

    repo: string;

    json: boolean;

    help: boolean;
}

class UsageError extends Error {}

function parseArgs(argv: readonly string[]): CliOptions {

    const options: CliOptions = {

        repo: "demo-repository",

        json: false,

        help: false
    };

    for (let index = 0; index < argv.length; index += 1) {

        const arg = argv[index]!;

        if (arg === "--help" || arg === "-h") {

            options.help = true;

        } else if (arg === "--json") {

            options.json = true;

        } else if (arg === "--repo") {

            const value = argv[index + 1];

            if (value === undefined || value.startsWith("--")) {

                throw new UsageError("--repo needs a path");
            }

            options.repo = value;

            index += 1;

        } else {

            throw new UsageError(`Unknown argument: ${arg}`);
        }
    }

    return options;
}

function summarize(result: WorkflowResult): string {

    const lines = [

        `Job ${result.jobId}: ${result.status}`,

        `States: ${result.states.join(" -> ") || "none"}`,

        `Attempts: ${result.outcome?.attempts.length ?? 0}`,

        `Duration: ${result.durationMs} ms`
    ];

    if (result.reason !== null) {

        lines.push(`Reason: ${result.reason}`);
    }

    if (result.outcome?.reportDir) {

        lines.push(`Report: ${result.outcome.reportDir}`);
    }

    return lines.join("\n");
}

async function main(argv: readonly string[]): Promise<void> {

    let options: CliOptions;

    try {

        options = parseArgs(argv);

    } catch (error) {

        console.error(error instanceof Error ? error.message : String(error));

        console.error("Run with --help for usage.");

        process.exitCode = 2;

        return;
    }

    if (options.help) {

        process.stdout.write(USAGE);

        return;
    }

    if (resolve(process.cwd(), options.repo) !== REPOSITORY_ROOT) {

        console.error(

            "Only demo-repository is supported. Pass --repo demo-repository or omit --repo."
        );

        process.exitCode = 2;

        return;
    }

    let config: ReturnType<typeof loadRetryConfig>;

    try {

        config = loadRetryConfig();

    } catch (error) {

        console.error(error instanceof Error ? error.message : String(error));

        process.exitCode = 2;

        return;
    }

    const result = await runRepairWorkflow(

        {

            jobId: randomUUID(),

            repository: REPOSITORY_NAME,

            config
        },

        createRealWorkflowDeps()
    );

    // Output passes through redact, because diagnosis and test logs can contain secrets.
    console.log(redact(

        options.json
            ? JSON.stringify(result, null, 2)
            : summarize(result)
    ));

    process.exitCode = result.status === "awaiting_human_approval" ? 0 : 1;
}

main(process.argv.slice(2)).catch((error: unknown) => {

    console.error(

        redact(`Repair run failed: ${error instanceof Error ? error.message : String(error)}`)
    );

    process.exitCode = 1;
});
