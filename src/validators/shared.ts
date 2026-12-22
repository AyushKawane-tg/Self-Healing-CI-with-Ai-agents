import { existsSync } from "node:fs";

import { readFile } from "node:fs/promises";

import { dirname, join } from "node:path";

import {
    resolveSafeFile
} from "../utils/path.util.js";

import type {
    OutcomeStatus,
    ValidationOutcome
} from "./types.js";

export function outcome(

    status: OutcomeStatus,

    reason: string

): ValidationOutcome {

    return { status, reason };
}

export function passed(reason: string): ValidationOutcome {

    return outcome("passed", reason);
}

export function failed(reason: string): ValidationOutcome {

    return outcome("failed", reason);
}

export function skipped(reason: string): ValidationOutcome {

    return outcome("skipped", reason);
}

export function blocked(reason: string): ValidationOutcome {

    return outcome("blocked", reason);
}

// Environment for child processes. Secrets such as API keys are not passed.
export function minimalEnv(): NodeJS.ProcessEnv {

    return {

        PATH: process.env.PATH,

        SystemRoot: process.env.SystemRoot,

        TEMP: process.env.TEMP,

        TMP: process.env.TMP,

        USERPROFILE: process.env.USERPROFILE,

        APPDATA: process.env.APPDATA,

        LOCALAPPDATA: process.env.LOCALAPPDATA,

        HOME: process.env.HOME,

        PATHEXT: process.env.PATHEXT,

        FORCE_COLOR: "0"
    };
}

// Reads a patched file from the workspace through the path safety checks.
export async function readWorkspaceFile(

    workspacePath: string,

    relativePath: string

): Promise<string> {

    const absolutePath = await resolveSafeFile(

        workspacePath,

        relativePath
    );

    return readFile(absolutePath, "utf8");
}

// npm is a .cmd shim on Windows, and Node cannot spawn it without a shell.
// The validators run npm's own CLI script with the current Node binary.
export function findNpmCli(): string | null {

    const fromEnv = process.env.npm_execpath;

    if (fromEnv && /npm-cli\.js$/i.test(fromEnv) && existsSync(fromEnv)) {

        return fromEnv;
    }

    const candidates = [

        // Windows installer layout.
        join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"),

        // POSIX layout.
        join(dirname(dirname(process.execPath)), "lib", "node_modules", "npm", "bin", "npm-cli.js")
    ];

    return candidates.find(candidate => existsSync(candidate)) ?? null;
}

export function firstLine(output: string): string {

    return output
        .split(/\r?\n/)
        .map(line => line.trim())
        .find(line => line.length > 0) ?? "";
}
