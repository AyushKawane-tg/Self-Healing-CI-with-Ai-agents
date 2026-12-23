import {
    runSonarAnalysis,
    type SonarDeps
} from "../services/sonar-analysis.service.js";

import {
    blocked
} from "./shared.js";

import type {
    ValidationPlugin
} from "./types.js";

// Config-gated SonarQube adapter. Without SONAR_HOST_URL and SONAR_TOKEN the
// result is blocked and nothing runs. With both set and scanner dependencies
// injected, it scans the patched workspace and reads the quality gate. With
// both set but no dependencies, it stays blocked: a project status describes
// the last analysis, not the patched code. Credential values are never copied
// into the result.
export function createSonarQubeValidator(

    required: boolean,

    deps?: SonarDeps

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

            if (!deps) {

                return blocked(
                    "SonarQube is configured, but no scanner run for the patched code exists yet"
                );
            }

            const projectKey = ctx.env.SONAR_PROJECT_KEY?.trim();

            if (!projectKey) {

                return blocked("SONAR_PROJECT_KEY is not set");
            }

            return runSonarAnalysis(

                {
                    hostUrl,

                    token,

                    projectKey,

                    workspacePath: ctx.workspace.workspacePath
                },

                deps
            );
        }
    };
}
