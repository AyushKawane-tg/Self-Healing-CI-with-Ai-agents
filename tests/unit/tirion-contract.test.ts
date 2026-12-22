import assert from "node:assert/strict";

import {
    describe,
    it
} from "node:test";

import {
    buildTirionArgs,
    interpretTirionResult
} from "../../src/tools/tirion.tool.js";

import {
    classifyTirionFailure
} from "../../src/providers/tirion.provider.js";

import {
    TransientProviderError
} from "../../src/types/retry.types.js";

const PROMPT = "Reply with exactly: tirion-ok";

// Each pair is a flag and its value, from promt.txt section 17.
const SECTION_17_FLAGS: readonly (readonly string[])[] = [

    ["--mode", "ask"],

    ["--access", "manual"],

    ["--shell-sandbox", "required"],

    ["--deny-tool", "*"],

    ["--no-subagents"],

    ["--no-memory-auto-save"],

    ["--max-model-requests", "3"],

    ["--prompt-permission-mode", "fail-on-ask"]
];

function containsSequence(

    args: readonly string[],

    sequence: readonly string[]

): boolean {

    return args.some((_, index) =>

        sequence.every((part, offset) =>

            args[index + offset] === part
        )
    );
}

describe("buildTirionArgs", () => {

    it("contains every section 17 restriction", () => {

        const args = buildTirionArgs({ prompt: PROMPT });

        for (const sequence of SECTION_17_FLAGS) {

            assert.ok(

                containsSequence(args, sequence),

                `missing ${sequence.join(" ")}`
            );
        }
    });

    it("passes the prompt as the value after --prompt", () => {

        const args = buildTirionArgs({ prompt: PROMPT });

        const index = args.indexOf("--prompt");

        assert.notEqual(index, -1);

        assert.equal(args[index + 1], PROMPT);
    });
});

describe("interpretTirionResult", () => {

    it("places stderr in diagnostics and leaves error null on success", () => {

        const result = interpretTirionResult({

            exitCode: 0,

            stdout: "  tirion-ok\n",

            stderr: "  warning: cache is cold\n",

            durationMs: 42
        });

        assert.equal(result.success, true);

        assert.equal(result.output, "tirion-ok");

        assert.equal(result.diagnostics, "warning: cache is cold");

        assert.equal(result.error, null);

        assert.equal(result.exitCode, 0);

        assert.equal(result.durationMs, 42);
    });

    it("puts stderr in error on a non-zero exit", () => {

        const result = interpretTirionResult({

            exitCode: 2,

            stdout: "",

            stderr: "unknown flag\n",

            durationMs: 7
        });

        assert.equal(result.success, false);

        assert.equal(result.error, "unknown flag");

        assert.equal(result.exitCode, 2);
    });

    it("uses an exit-code message when a failure has no stderr", () => {

        const result = interpretTirionResult({

            exitCode: 3,

            stdout: "",

            stderr: "",

            durationMs: 7
        });

        assert.equal(result.error, "Tirion exited with code 3");
    });

    it("reports a killed process as a timeout with a null exit code", () => {

        const result = interpretTirionResult({

            exitCode: null,

            stdout: "",

            stderr: "",

            durationMs: 120000
        });

        assert.equal(result.success, false);

        assert.equal(result.exitCode, null);

        assert.equal(result.error, "Tirion timed out or was terminated");
    });
});

describe("classifyTirionFailure", () => {

    it("treats a timed-out run as transient", () => {

        const error = classifyTirionFailure(
            null,
            "Tirion timed out or was terminated"
        );

        assert.ok(error instanceof TransientProviderError);
    });
});
