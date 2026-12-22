import {
    blocked
} from "./shared.js";

import type {
    ValidationPlugin
} from "./types.js";

// Config-gated SonarQube adapter. It makes no network call. Without
// SONAR_HOST_URL and SONAR_TOKEN the result is blocked. With both set, the
// result is still blocked: a project status describes the last analysis, not
// the patched code, so no verdict is given until a scanner run for the patch
// exists. Credential values are never copied into the result.
export function createSonarQubeValidator(

    required: boolean

): ValidationPlugin {

    return {

        id: "sonarqube",

        stage: "post_execution",

        required,

        async run(ctx) {

            const hostUrl = ctx.env.SONAR_HOST_URL?.trim();

            const token = ctx.env.SONAR_TOKEN?.trim();

            if (!hostUrl || !token) {

                return blocked("SonarQube not configured");
            }

            return blocked(
                "SonarQube is configured, but no scanner run for the patched code exists yet"
            );
        }
    };
}
