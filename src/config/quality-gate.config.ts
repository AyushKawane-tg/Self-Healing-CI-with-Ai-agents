import { z } from "zod";

// Validators the default gate can run. "syntax" and "unit-tests" are absent
// because validateRepair already runs those steps itself. "duplicate-repair"
// is absent because it needs a hash store the default gate does not have.
export const QUALITY_GATE_VALIDATOR_IDS = [

    "secret-scan",

    "protected-files",

    "patch-limits",

    "dependency-scan",

    "eslint",

    "typescript",

    "build",

    "coverage",

    "test-identity",

    "regression-test",

    "integration-test",

    "sonarqube"

] as const;

export type QualityGateValidatorId =
    typeof QUALITY_GATE_VALIDATOR_IDS[number];

export type QualityGateConfig = Record<QualityGateValidatorId, boolean>;

// Validators that must pass by default. The others are recorded but do not
// fail the gate. dependency-scan is optional because a repository without a
// lockfile cannot be audited, and blocked is never treated as passed. Use
// QUALITY_GATE_REQUIRED to make any validator required.
const DEFAULT_REQUIRED: readonly QualityGateValidatorId[] = [

    "secret-scan",

    "protected-files",

    "patch-limits",

    "test-identity",

    "regression-test"
];

const idSchema = z.enum(QUALITY_GATE_VALIDATOR_IDS);

function parseIdList(

    name: string,

    raw: string | undefined

): QualityGateValidatorId[] {

    if (raw === undefined || raw.trim() === "") {

        return [];
    }

    const parts = raw

        .split(",")

        .map(part => part.trim())

        .filter(part => part.length > 0);

    return parts.map(part => {

        const parsed = idSchema.safeParse(part);

        if (!parsed.success) {

            throw new Error(
                `${name} has an unknown validator id: ${part}`
            );
        }

        return parsed.data;
    });
}

export function loadQualityGateConfig(

    env: NodeJS.ProcessEnv = process.env

): QualityGateConfig {

    const required = parseIdList(

        "QUALITY_GATE_REQUIRED",

        env.QUALITY_GATE_REQUIRED
    );

    const optional = parseIdList(

        "QUALITY_GATE_OPTIONAL",

        env.QUALITY_GATE_OPTIONAL
    );

    const both = required.filter(id => optional.includes(id));

    if (both.length > 0) {

        throw new Error(
            `Validator listed as both required and optional: ${both.join(", ")}`
        );
    }

    const config = Object.fromEntries(

        QUALITY_GATE_VALIDATOR_IDS.map(id => [

            id,

            DEFAULT_REQUIRED.includes(id)

        ])

    ) as QualityGateConfig;

    for (const id of required) {

        config[id] = true;
    }

    for (const id of optional) {

        config[id] = false;
    }

    return config;
}
