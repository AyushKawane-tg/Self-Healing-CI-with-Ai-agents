// The dashboard uses the server's wire types. They live in src/api/contract.ts (type-only).
export type {
  ApiErrorBody,
  AttemptDto,
  AuditDto,
  JobDiffDto,
  JobDto,
  JobRetriesDto,
  JobRootCauseDto,
  JobUpdatedEventDto,
  JobUsageDto,
  JobValidationsDto,
  MetricsSummaryDto,
  Page,
  QueueStatusDto,
  RepositoryDto,
} from '../../../src/api/contract.js';
