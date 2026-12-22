import {
    FAILURE_POLICY,
    REPAIR_RISK_LEVEL,
    type FailureAction
} from "../config/failure-policy.config.js";

import type {
    FailureCategory
} from "../types/failure-context.types.js";

import type {
    RiskLevel
} from "../types/diagnosis.types.js";

export interface PolicyDecision {

    action: FailureAction;

    repairAllowed: boolean;

    reason: string;
}

export function evaluateFailurePolicy(

    category: FailureCategory,

    riskLevel: RiskLevel

): PolicyDecision {

    const action = FAILURE_POLICY[category];

    if (action !== "generate_repair") {

        return {

            action,

            repairAllowed: false,

            reason: `Category ${category} maps to ${action}, not generate_repair`
        };
    }

    if (riskLevel !== REPAIR_RISK_LEVEL) {

        return {

            action,

            repairAllowed: false,

            reason: `Repair risk ${riskLevel} is above ${REPAIR_RISK_LEVEL}`
        };
    }

    return {

        action,

        repairAllowed: true,

        reason: `Category ${category} is eligible for repair at ${riskLevel} risk`
    };
}
