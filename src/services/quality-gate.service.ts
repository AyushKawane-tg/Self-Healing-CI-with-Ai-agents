import type {
    QualityGateConfig,
    QualityGateValidatorId
} from "../config/quality-gate.config.js";

import type { SonarDeps } from "./sonar-analysis.service.js";

import { buildValidator } from "../validators/build.validator.js";

import { coverageValidator } from "../validators/coverage.validator.js";

import { dependencyScanValidator } from "../validators/dependency-scan.validator.js";

import { eslintValidator } from "../validators/eslint.validator.js";

import { createIntegrationTestValidator } from "../validators/integration-test.validator.js";

import { patchLimitsValidator } from "../validators/patch-limits.validator.js";

import { protectedFilesValidator } from "../validators/protected-files.validator.js";

import { createRegressionTestValidator } from "../validators/regression-test.validator.js";

import { secretScanValidator } from "../validators/secret-scan.validator.js";

import { createSonarQubeValidator } from "../validators/sonarqube.validator.js";

import { testIdentityValidator } from "../validators/test-identity.validator.js";

import { typescriptValidator } from "../validators/typescript.validator.js";

import type {
    OutcomeStatus,
    ValidationOutcome,
    ValidationPlugin,
    ValidationStage,
    ValidatorContext
} from "../validators/types.js";

export interface PluginResult {

    id: string;

    stage: ValidationStage;

    required: boolean;

    outcome: ValidationOutcome;
}

export interface GateResult {

    passed: boolean;

    results: PluginResult[];
}

const BLOCKING_STATUSES: readonly OutcomeStatus[] = [

    "failed",

    "blocked"
];

export class QualityGate {

    private readonly plugins: ValidationPlugin[] = [];

    registerValidator(plugin: ValidationPlugin): void {

        if (this.plugins.some(existing => existing.id === plugin.id)) {

            throw new Error(
                `Validator already registered: ${plugin.id}`
            );
        }

        this.plugins.push(plugin);
    }

    // Runs every plugin in registration order. A plugin that throws counts as
    // failed, so an unexpected error never passes the gate.
    async runGate(ctx: ValidatorContext): Promise<GateResult> {

        const results: PluginResult[] = [];

        for (const plugin of this.plugins) {

            let outcome: ValidationOutcome;

            try {

                outcome = await plugin.run(ctx);

            } catch (error) {

                outcome = {

                    status: "failed",

                    reason: `Validator threw: ${error instanceof Error
                        ? error.message
                        : String(error)}`
                };
            }

            results.push({

                id: plugin.id,

                stage: plugin.stage,

                required: plugin.required,

                outcome
            });
        }

        const passed = results.every(result =>

            !result.required ||

            !BLOCKING_STATUSES.includes(result.outcome.status)
        );

        return {

            passed,

            results
        };
    }
}

export function createQualityGate(): QualityGate {

    return new QualityGate();
}

// Registers every validator that validateRepair does not already run itself.
// The config decides which are required. A required validator that fails or
// is blocked fails the gate.
export function createDefaultQualityGate(

    config: QualityGateConfig,

    sonarDeps?: SonarDeps

): QualityGate {

    const gate = createQualityGate();

    const withRequired = (

        plugin: ValidationPlugin,

        id: QualityGateValidatorId

    ): ValidationPlugin => ({ ...plugin, required: config[id] });

    gate.registerValidator(withRequired(secretScanValidator, "secret-scan"));

    gate.registerValidator(withRequired(protectedFilesValidator, "protected-files"));

    gate.registerValidator(withRequired(patchLimitsValidator, "patch-limits"));

    gate.registerValidator(withRequired(dependencyScanValidator, "dependency-scan"));

    gate.registerValidator(withRequired(eslintValidator, "eslint"));

    gate.registerValidator(withRequired(typescriptValidator, "typescript"));

    gate.registerValidator(withRequired(buildValidator, "build"));

    gate.registerValidator(withRequired(coverageValidator, "coverage"));

    gate.registerValidator(withRequired(testIdentityValidator, "test-identity"));

    gate.registerValidator(createRegressionTestValidator(config["regression-test"]));

    gate.registerValidator(createIntegrationTestValidator(config["integration-test"]));

    gate.registerValidator(createSonarQubeValidator(config.sonarqube, sonarDeps));

    return gate;
}
