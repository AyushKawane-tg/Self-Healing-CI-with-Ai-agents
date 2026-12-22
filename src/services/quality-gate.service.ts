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
