const BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...init?.headers },
    ...init,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${path}`);
  return res.json() as Promise<T>;
}

export const api = {
  getJobs: (page = 1) => request<{ items: import('../types').RepairJob[]; total: number }>(`/api/jobs?page=${page}`),
  getJob: (id: string) => request<import('../types').RepairJob>(`/api/jobs/${id}`),
  getAttempts: (id: string) => request<import('../types').RepairAttempt[]>(`/api/jobs/${id}/attempts`),
  approveJob: (id: string, patchSha: string) => request<void>(`/api/jobs/${id}/approve`, { method: 'POST', body: JSON.stringify({ validatedPatchSha256: patchSha }) }),
  rejectJob: (id: string, patchSha: string) => request<void>(`/api/jobs/${id}/reject`, { method: 'POST', body: JSON.stringify({ validatedPatchSha256: patchSha }) }),
  retryJob: (id: string) => request<void>(`/api/jobs/${id}/retry`, { method: 'POST' }),
  cancelJob: (id: string) => request<void>(`/api/jobs/${id}/cancel`, { method: 'POST' }),
  getReport: (id: string) => request<unknown>(`/api/jobs/${id}/report`),
  getRepositories: () => request<import('../types').Repository[]>('/api/repositories'),
  getQueueStatus: () => request<import('../types').QueueStatus>('/api/queue/status'),
  getAuditLog: () => request<import('../types').AuditEntry[]>('/api/audit'),
};
