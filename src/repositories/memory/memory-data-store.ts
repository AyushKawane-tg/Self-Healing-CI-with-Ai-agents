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

import { MemoryRepository } from "./memory-repository.js";

// Development only. Selected by DATA_STORE=memory. Nothing here is durable.
export function createMemoryDataStore(): DataStore {

    return {

        kind: "memory",

        users: new MemoryRepository<UserEntity>(),

        repositories: new MemoryRepository<RepositoryEntity>(),

        webhookEvents: new MemoryRepository<WebhookEventEntity>(),

        failures: new MemoryRepository<FailureEntity>(),

        jobs: new MemoryRepository<JobEntity>(),

        attempts: new MemoryRepository<AttemptEntity>(),

        validations: new MemoryRepository<ValidationEntity>(),

        diagnoses: new MemoryRepository<DiagnosisEntity>(),

        repairProposals: new MemoryRepository<RepairProposalEntity>(),

        reports: new MemoryRepository<ReportEntity>(),

        approvals: new MemoryRepository<ApprovalEntity>(),

        auditLogs: new MemoryRepository<AuditEntity>()
    };
}
