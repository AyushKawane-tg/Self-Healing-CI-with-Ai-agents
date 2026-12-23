import type {
    ApprovalEntity,
    AttemptEntity,
    AuditEntity,
    DataStore,
    DiagnosisEntity,
    FailureEntity,
    JobEntity,
    RepairProposalEntity,
    ReportEntity,
    RepositoryEntity,
    UserEntity,
    ValidationEntity,
    WebhookEventEntity
} from "../repository.interfaces.js";

import {
    MongoRepository,
    type MongoDatabasePort
} from "./mongo-repository.js";

// BLOCKED: not run against MongoDB. See mongo-repository.ts.
export function createMongoDataStore(database: MongoDatabasePort): DataStore {

    return {

        kind: "mongo",

        users: new MongoRepository<UserEntity>(database.collection("users"), "keyId"),

        repositories: new MongoRepository<RepositoryEntity>(database.collection("repositories"), "createdAt"),

        webhookEvents: new MongoRepository<WebhookEventEntity>(database.collection("webhook_events"), "receivedAt"),

        failures: new MongoRepository<FailureEntity>(database.collection("failures"), "createdAt"),

        jobs: new MongoRepository<JobEntity>(database.collection("jobs"), "updatedAt"),

        attempts: new MongoRepository<AttemptEntity>(database.collection("attempts"), "createdAt"),

        validations: new MongoRepository<ValidationEntity>(database.collection("validations"), "createdAt"),

        diagnoses: new MongoRepository<DiagnosisEntity>(database.collection("diagnoses"), "createdAt"),

        repairProposals: new MongoRepository<RepairProposalEntity>(database.collection("repair_proposals"), "createdAt"),

        reports: new MongoRepository<ReportEntity>(database.collection("reports"), "createdAt"),

        approvals: new MongoRepository<ApprovalEntity>(database.collection("approvals"), "decidedAt"),

        auditLogs: new MongoRepository<AuditEntity>(database.collection("audit_logs"), "at")
    };
}
