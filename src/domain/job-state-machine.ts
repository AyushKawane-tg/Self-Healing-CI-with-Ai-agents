// Repair job lifecycle. A transition not listed here is illegal and throws.
// The table is the only place that decides which moves are allowed.

export const JOB_STATES = [

    "queued",

    "running",

    "diagnosing",

    "repairing",

    "validating",

    "awaiting_human_approval",

    "approved",

    "rejected",

    "escalated",

    "manual_review_required",

    "failed",

    "cancelled",

    "dead_letter"
] as const;

export type JobState = (typeof JOB_STATES)[number];

// States where a worker holds the job.
export const ACTIVE_STATES: readonly JobState[] = [

    "running",

    "diagnosing",

    "repairing",

    "validating"
];

// States a person must act on, so the job waits here until a decision.
export const WAITING_STATES: readonly JobState[] = [

    "awaiting_human_approval"
];

// No further transition is possible.
export const TERMINAL_STATES: readonly JobState[] = [

    "approved",

    "rejected",

    "cancelled",

    "manual_review_required"
];

// Ends the attempt, and an operator may re-queue the job.
export const RETRYABLE_STATES: readonly JobState[] = [

    "failed",

    "escalated",

    "dead_letter"
];

const TRANSITIONS: Readonly<Record<JobState, readonly JobState[]>> = {

    queued: ["running", "cancelled"],

    running: [

        "queued",
        "diagnosing",
        "repairing",
        "validating",
        "awaiting_human_approval",
        "escalated",
        "manual_review_required",
        "failed",
        "cancelled",
        "dead_letter"
    ],

    diagnosing: [

        "queued",
        "repairing",
        "validating",
        "escalated",
        "manual_review_required",
        "failed",
        "cancelled",
        "dead_letter"
    ],

    repairing: [

        "queued",
        "validating",
        "escalated",
        "manual_review_required",
        "failed",
        "cancelled",
        "dead_letter"
    ],

    validating: [

        "queued",
        "awaiting_human_approval",
        "escalated",
        "manual_review_required",
        "failed",
        "cancelled",
        "dead_letter"
    ],

    awaiting_human_approval: ["approved", "rejected", "cancelled"],

    approved: [],

    rejected: [],

    escalated: ["queued"],

    manual_review_required: [],

    failed: ["queued"],

    cancelled: [],

    dead_letter: ["queued"]
};

export class IllegalTransitionError extends Error {

    readonly from: JobState;

    readonly to: JobState;

    constructor(from: JobState, to: JobState) {

        super(`Illegal job transition: ${from} -> ${to}`);

        this.name = "IllegalTransitionError";

        this.from = from;

        this.to = to;
    }
}

export function isJobState(value: string): value is JobState {

    return (JOB_STATES as readonly string[]).includes(value);
}

export function isTerminalState(state: JobState): boolean {

    return TERMINAL_STATES.includes(state);
}

export function nextStates(state: JobState): readonly JobState[] {

    return TRANSITIONS[state];
}

export function canTransition(from: JobState, to: JobState): boolean {

    return TRANSITIONS[from].includes(to);
}

// Returns the target state, so callers can write next = assertTransition(from, to).
export function assertTransition(from: JobState, to: JobState): JobState {

    if (!canTransition(from, to)) {

        throw new IllegalTransitionError(from, to);
    }

    return to;
}
