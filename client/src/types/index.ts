export interface RepairJob {
  id: string;
  repository: string;
  status: 'queued' | 'running' | 'awaiting_human_approval' | 'approved' | 'rejected' | 'failed' | 'escalated' | 'cancelled' | 'manual_review_required';
  failureCategory: string;
  createdAt: string;
  updatedAt: string;
  headSha?: string;
  branch?: string;
}
export interface RepairAttempt {
  attemptNumber: number;
  status: string;
  diagnosisCategory: string;
  validationStatus: string;
  durationMs: number;
  failureReason?: string;
}
export interface QueueStatus {
  depth: number;
  running: number;
  workers: number;
}
export interface Repository {
  id: string;
  name: string;
  allowlistEnabled: boolean;
}
export interface AuditEntry {
  id: string;
  action: string;
  actor: string;
  jobId: string;
  timestamp: string;
  details?: string;
}
