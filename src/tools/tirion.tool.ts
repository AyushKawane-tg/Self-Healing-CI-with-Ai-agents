import "dotenv/config";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

import type {
    TirionRequest,
    TirionResponse
} from "../types/tirion.types.js";

export function executeTirion(
    request: TirionRequest
): Promise<TirionResponse> {

    return new Promise((resolve, reject) => {

        const startTime = Date.now();

        const executable = process.env.TIRION_EXECUTABLE;

        if (!executable || !existsSync(executable)) {
            reject(new Error("Invalid Tirion executable path"));
            return;
        }

        const args = [

            "--build-provider-profile",
            process.env.TIRION_PROVIDER ?? "google",

            "--build-base-model",
            process.env.TIRION_MODEL ?? "gemini-3.5-flash-lite",

            "--mode",
            "ask",

            "--access",
            "manual",

            "--shell-sandbox",
            "required",

            "--deny-tool",
            "*",

            "--no-subagents",

            "--no-memory-auto-save",

            "--max-model-requests",
            "3",

            "--prompt-permission-mode",
            "fail-on-ask",

            "--prompt",
            request.prompt
        ];

        const timeoutMs = request.timeoutMs ??
            Number(process.env.TIRION_TIMEOUT_MS ?? 60000);

        const child = spawn(executable, args, {

            cwd: request.cwd ?? process.cwd(),

            shell: false,

            windowsHide: true,

            timeout: timeoutMs
        });

        let output = "";
        let error = "";

        child.stdout.on("data", (data) => {
            output += data.toString();
        });

        child.stderr.on("data", (data) => {
            error += data.toString();
        });

        child.on("error", reject);

        child.on("close", (code) => {
            resolve({
                success: code === 0,
                output: output.trim(),
                error: error.trim(),
                exitCode: code,
                durationMs: Date.now() - startTime
            });
        });
    });
}