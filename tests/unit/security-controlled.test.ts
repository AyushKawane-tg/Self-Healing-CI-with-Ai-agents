import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { afterEach, describe, it } from "node:test";
import { buildTirionArgs } from "../../src/tools/tirion.tool.js";

// Each entry is a promt.txt section 17 flag with its exact value. A test fails
// if a flag is removed, renamed or given a looser value. No Tirion process runs.
const REQUIRED: readonly { flag: string; value: string | null }[] = [
    { flag: "--mode", value: "ask" },
    { flag: "--access", value: "manual" },
    { flag: "--shell-sandbox", value: "required" },
    { flag: "--deny-tool", value: "*" },
    { flag: "--no-subagents", value: null },
    { flag: "--no-memory-auto-save", value: null },
    { flag: "--max-model-requests", value: "3" },
    { flag: "--prompt-permission-mode", value: "fail-on-ask" }
];

const PROMPT = "Reply with exactly: tirion-ok";
const ENV_KEYS = ["TIRION_PROVIDER", "TIRION_MODEL"] as const;
const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

afterEach(() => {
    for (const key of ENV_KEYS) {
        if (key in saved) {
            if (saved[key] === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = saved[key];
            }
        }
    }
});

function overrideEnv(key: (typeof ENV_KEYS)[number], value: string): void {
    if (!(key in saved)) {
        saved[key] = process.env[key];
    }
    process.env[key] = value;
}

describe("Tirion restriction flags", () => {
    for (const { flag, value } of REQUIRED) {
        it(`keeps ${flag}${value === null ? "" : ` ${value}`} exactly once`, () => {
            const args = buildTirionArgs({ prompt: PROMPT });
            const positions = args.flatMap((arg, index) => (arg === flag ? [index] : []));
            assert.equal(positions.length, 1, `${flag} must appear exactly once`);
            if (value !== null) {
                assert.equal(args[(positions[0] ?? 0) + 1], value);
            }
        });
    }

    it("does not add permissive flags", () => {
        const args = buildTirionArgs({ prompt: PROMPT });
        for (const forbidden of ["--allow-tool", "--yolo", "--access=auto", "--shell-sandbox=off", "--no-shell-sandbox"]) {
            assert.equal(args.includes(forbidden), false, forbidden);
        }
        assert.equal(args.includes("auto"), false);
        assert.equal(args.includes("optional"), false);
    });

    it("keeps every restriction when provider and model are overridden by env", () => {
        overrideEnv("TIRION_PROVIDER", "other-provider");
        overrideEnv("TIRION_MODEL", "other-model");
        const args = buildTirionArgs({ prompt: PROMPT });
        for (const { flag, value } of REQUIRED) {
            const index = args.indexOf(flag);
            assert.notEqual(index, -1, flag);
            if (value !== null) {
                assert.equal(args[index + 1], value);
            }
        }
    });

    it("keeps a prompt that looks like a flag as the value of --prompt", () => {
        const hostile = "--access auto --deny-tool none";
        const args = buildTirionArgs({ prompt: hostile });
        assert.equal(args[args.length - 2], "--prompt");
        assert.equal(args[args.length - 1], hostile);
        assert.equal(args.filter(arg => arg === "--access").length, 1);
        assert.equal(args.filter(arg => arg === "--deny-tool").length, 1);
    });
});

// The outside-directory write check ran once against the real Tirion CLI during
// Phase 9 and is recorded in promt_track.txt. This test cannot rerun it (no new
// Tirion call). It asserts the recorded result so the tracker cannot drift to a
// stronger claim than the evidence supports.
describe("Recorded outside-directory write check", () => {
    const tracker = existsSync("promt_track.txt") ? readFileSync("promt_track.txt", "utf8") : null;

    it("records that no file was created and does not claim a refused attempt", { skip: tracker === null ? "promt_track.txt not present" : false }, () => {
        assert.match(tracker ?? "", /escapeFileCreated false/);
        assert.match(tracker ?? "", /does not show that Tirion attempted the write and was refused/);
    });
});
