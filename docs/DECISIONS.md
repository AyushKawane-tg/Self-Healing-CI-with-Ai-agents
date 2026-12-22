# Decisions

Records of decisions that change how the pipeline behaves. The full D1 to D12 set from the plan is added by FEAT-006.

## FEAT-004-01: Policy gate runs after diagnosis

Status: accepted (FEAT-004, plan item 10.1 amended).

Context: The workflow order in plan item 10.1 ran the repair policy before diagnosis. The failure collector labels the calculator failure `test_failure`, and `FAILURE_POLICY` maps `test_failure` to `escalate`. The policy therefore stopped the run before Omega could name the root cause. Section 12 of `promt.txt` lists a logical bug as a repair target.

Decision: The state order is `baseline -> collect -> diagnose -> policy -> repair_loop -> report`. The policy gate uses Omega's `diagnosis.category` and `diagnosis.riskLevel` through `evaluateFailurePolicy`. `FAILURE_POLICY` is unchanged. The collector's category no longer decides whether a repair runs.

Consequence: Each failure now gets one Gemini diagnosis call before the policy can stop it. Failures that the policy stops would not have reached a diagnosis call under the old order.
