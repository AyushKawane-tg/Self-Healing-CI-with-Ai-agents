import type { MongoDatabasePort } from "./mongo-repository.js";

// Index definitions from the plan. BLOCKED until a MongoDB server exists to apply them.
export interface IndexDefinition {

    collection: string;

    name: string;

    keys: Record<string, 1 | -1>;

    unique: boolean;
}

export const INDEX_DEFINITIONS: readonly IndexDefinition[] = [

    // Enforces one job per idempotency key, so a redelivered webhook cannot create a second job.
    { collection: "jobs", name: "jobs_idempotency_key", keys: { idempotencyKey: 1 }, unique: true },

    { collection: "jobs", name: "jobs_state_updated", keys: { state: 1, updatedAt: -1 }, unique: false },

    { collection: "repositories", name: "repositories_full_name", keys: { fullName: 1 }, unique: true },

    { collection: "users", name: "users_key_id", keys: { keyId: 1 }, unique: true },

    { collection: "webhook_events", name: "webhook_events_repository_received", keys: { repository: 1, receivedAt: -1 }, unique: false },

    { collection: "failures", name: "failures_job", keys: { jobId: 1 }, unique: false },

    { collection: "attempts", name: "attempts_job_attempt", keys: { jobId: 1, attempt: 1 }, unique: true },

    { collection: "validations", name: "validations_job", keys: { jobId: 1 }, unique: false },

    { collection: "diagnoses", name: "diagnoses_job", keys: { jobId: 1 }, unique: false },

    { collection: "repair_proposals", name: "repair_proposals_job_attempt", keys: { jobId: 1, attempt: 1 }, unique: true },

    { collection: "reports", name: "reports_job", keys: { jobId: 1 }, unique: true },

    { collection: "approvals", name: "approvals_job", keys: { jobId: 1 }, unique: false },

    { collection: "audit_logs", name: "audit_job_at", keys: { jobId: 1, at: -1 }, unique: false }
];

// Creates every index in INDEX_DEFINITIONS. Calling it twice is safe, because
// createIndex is idempotent for an identical definition.
export async function ensureIndexes(database: MongoDatabasePort): Promise<void> {

    for (const definition of INDEX_DEFINITIONS) {

        await database.collection(definition.collection).createIndex(definition.keys, {

            name: definition.name,

            unique: definition.unique
        });
    }
}
