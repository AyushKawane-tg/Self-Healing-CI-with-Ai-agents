import type {
  AttemptDto,
  AuditDto,
  JobDiffDto,
  JobDto,
  JobRetriesDto,
  JobRootCauseDto,
  JobUsageDto,
  JobValidationsDto,
  MetricsSummaryDto,
  Page,
  QueueStatusDto,
  RepositoryDto,
} from '../types';
import { buildQuery, createRequester } from './http';
import { loadToken } from './token';

// Empty in dev (the Vite proxy forwards /api). Set VITE_API_URL only for a CORS-enabled API.
export const BASE: string = import.meta.env.VITE_API_URL ?? '';

const request = createRequester({ baseUrl: BASE, getToken: loadToken });

export const api = {
  getJobs: (offset = 0, limit = 20) => request<Page<JobDto>>(`/api/jobs${buildQuery({ limit, offset })}`),
  getJob: (id: string) => request<JobDto>(`/api/jobs/${id}`),
  getAttempts: (id: string) => request<Page<AttemptDto>>(`/api/jobs/${id}/attempts`),
  getValidations: (id: string) => request<JobValidationsDto>(`/api/jobs/${id}/validations`),
  getDiff: (id: string) => request<JobDiffDto>(`/api/jobs/${id}/diff`),
  getRetries: (id: string) => request<JobRetriesDto>(`/api/jobs/${id}/retries`),
  getRootCause: (id: string) => request<JobRootCauseDto>(`/api/jobs/${id}/root-cause`),
  getUsage: (id: string) => request<JobUsageDto>(`/api/jobs/${id}/usage`),
  approveJob: (id: string, sha: string) =>
    request<JobDto>(`/api/jobs/${id}/approve`, { method: 'POST', body: { validatedPatchSha256: sha } }),
  rejectJob: (id: string, sha: string) =>
    request<JobDto>(`/api/jobs/${id}/reject`, { method: 'POST', body: { validatedPatchSha256: sha } }),
  retryJob: (id: string) => request<JobDto>(`/api/jobs/${id}/retry`, { method: 'POST' }),
  cancelJob: (id: string) => request<JobDto>(`/api/jobs/${id}/cancel`, { method: 'POST' }),
  getRepositories: () => request<Page<RepositoryDto>>('/api/repositories'),
  getMetrics: () => request<MetricsSummaryDto>('/api/metrics/summary'),
  getQueueStatus: () => request<QueueStatusDto>('/api/queue/status'),
  getAuditLog: (offset = 0, limit = 50, jobId?: string) =>
    request<Page<AuditDto>>(`/api/audit${buildQuery({ limit, offset, jobId })}`),
};
