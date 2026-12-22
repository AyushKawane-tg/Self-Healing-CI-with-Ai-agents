import type {
    FailureCategory
} from "../types/failure-context.types.js";

import type {
    RiskLevel
} from "../types/diagnosis.types.js";

export type FailureAction =
    | "generate_repair"
    | "retry_operation"
    | "escalate"
    | "stop_and_report";

// One action per category (promt.txt section 12). Only generate_repair can
// lead to a model-generated code change.
export const FAILURE_POLICY: Readonly<Record<FailureCategory, FailureAction>> = {

    logical_bug: "generate_repair",

    syntax_error: "generate_repair",

    compilation_error: "escalate",

    type_error: "escalate",

    dependency_error: "escalate",

    configuration_error: "escalate",

    missing_environment_variable: "escalate",

    test_failure: "escalate",

    build_failure: "escalate",

    infrastructure_failure: "escalate",

    network_failure: "retry_operation",

    timeout_failure: "retry_operation",

    security_vulnerability: "stop_and_report",

    quality_gate_failure: "escalate",

    unknown: "escalate"
};

// The only risk level at which generate_repair is allowed.
export const REPAIR_RISK_LEVEL: RiskLevel = "low";
