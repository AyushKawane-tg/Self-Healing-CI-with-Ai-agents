import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type {
  AuditDto,
  JobDiffDto,
  JobDto,
  JobRetriesDto,
  JobRootCauseDto,
  JobUsageDto,
  JobValidationsDto,
} from '../types';

interface Detail {
  job: JobDto;
  timeline: AuditDto[];
  validations: JobValidationsDto | null;
  diff: JobDiffDto | null;
  retries: JobRetriesDto | null;
  rootCause: JobRootCauseDto | null;
  usage: JobUsageDto | null;
}

// A detail request that fails (for example 404 before a report exists) shows as empty, not as a page error.
const optional = <T,>(promise: Promise<T>): Promise<T | null> => promise.catch(() => null);

export function JobDetailPage({ jobId, refreshKey }: { jobId: string; refreshKey: number }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    (async () => {
      const job = await api.getJob(jobId);
      const [timeline, validations, diff, retries, rootCause, usage] = await Promise.all([
        optional(api.getAuditLog(0, 100, jobId)),
        optional(api.getValidations(jobId)),
        optional(api.getDiff(jobId)),
        optional(api.getRetries(jobId)),
        optional(api.getRootCause(jobId)),
        optional(api.getUsage(jobId)),
      ]);
      setDetail({ job, timeline: timeline?.items ?? [], validations, diff, retries, rootCause, usage });
      setError('');
    })().catch((e: Error) => setError(e.message));
  }, [jobId, refreshKey]);

  const decide = (action: 'approve' | 'reject') => {
    // The hash comes from the diff endpoint, so the decision applies to the patch shown on this page.
    if (detail?.diff == null) return;
    const call = action === 'approve' ? api.approveJob : api.rejectJob;
    call(jobId, detail.diff.sha256)
      .then((job) => setMsg(`Job is now ${job.state}`))
      .catch((e: Error) => setMsg(e.message));
  };

  if (error) return <p style={{ padding: '1rem', color: '#dc2626' }}>{error}</p>;
  if (detail === null) return <p style={{ padding: '1rem' }}>Loading…</p>;
  const { job, timeline, validations, diff, retries, rootCause, usage } = detail;

  return (
    <div style={{ padding: '1rem' }}>
      <h1>Job {job.id.slice(0, 8)}</h1>
      <p><strong>Repository:</strong> {job.repository}</p>
      <p><strong>State:</strong> {job.state}{job.reason ? ` (${job.reason})` : ''}</p>

      <h2>Timeline</h2>
      <ul>
        {timeline.map((e) => <li key={e.id}>{new Date(e.at).toLocaleString()} {e.action} by {e.actor}: {e.detail}</li>)}
      </ul>
      {timeline.length === 0 && <p>No audit entries for this job.</p>}

      <h2>Root cause</h2>
      {rootCause ? (
        <>
          <p>{rootCause.category} (risk {rootCause.riskLevel}, confidence {rootCause.confidence})</p>
          <p>{rootCause.summary}</p>
          <p>{rootCause.rootCause}</p>
          <p>Files: {rootCause.affectedFiles.join(', ') || 'none'}</p>
        </>
      ) : <p>No diagnosis yet.</p>}

      <h2>Retry history</h2>
      <ul>
        {retries?.attempts.map((a) => (
          <li key={a.attempt}>
            #{a.attempt} {a.status} {a.validationStatus ?? ''} {a.durationMs} ms{a.failureReason ? ` (${a.failureReason})` : ''}
          </li>
        ))}
      </ul>
      {(retries === null || retries.attempts.length === 0) && <p>No attempts recorded.</p>}

      <h2>Validation checks</h2>
      {validations?.checks ? (
        <ul>
          {validations.checks.map((c) => <li key={c.name}>{c.passed ? 'PASS' : 'FAIL'} {c.name}: {c.details}</li>)}
          {validations.qualityGates?.map((g) => <li key={g.id}>{g.status.toUpperCase()} gate {g.id}: {g.reason}</li>)}
        </ul>
      ) : <p>{validations?.reason ?? validations?.status ?? 'No validation data.'}</p>}

      <h2>Usage</h2>
      <p>
        {usage && usage.totalTokens !== null
          ? `${usage.totalTokens} tokens`
          : `Not available${usage?.reason ? `: ${usage.reason}` : ''}`}
      </p>

      <h2>Diff</h2>
      {diff ? (
        <>
          <pre style={{ background: '#f1f5f9', padding: '0.5rem', overflow: 'auto' }}>{diff.patch}</pre>
          <p>SHA-256: <code>{diff.sha256}</code></p>
        </>
      ) : <p>No validated patch yet.</p>}

      {job.state === 'awaiting_human_approval' && (
        <div style={{ marginTop: '1rem', border: '1px solid #d97706', padding: '1rem', borderRadius: '4px' }}>
          <h2>Approval Controls</h2>
          {diff?.approvable ? (
            <>
              <p>The decision applies to the patch with the SHA-256 shown above.</p>
              <button onClick={() => decide('approve')} style={{ marginRight: '0.5rem', background: '#16a34a', color: '#fff', border: 'none', padding: '0.4rem 1rem', cursor: 'pointer' }}>Approve</button>
              <button onClick={() => decide('reject')} style={{ background: '#dc2626', color: '#fff', border: 'none', padding: '0.4rem 1rem', cursor: 'pointer' }}>Reject</button>
            </>
          ) : <p>The stored patch does not match the job's validated hash, so it cannot be approved here.</p>}
          {msg && <p style={{ marginTop: '0.5rem' }}>{msg}</p>}
        </div>
      )}
    </div>
  );
}
