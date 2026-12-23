import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { RepairJob, RepairAttempt } from '../types';

interface Props { jobId: string; }

export function JobDetailPage({ jobId }: Props) {
  const [job, setJob] = useState<RepairJob | null>(null);
  const [attempts, setAttempts] = useState<RepairAttempt[]>([]);
  const [patchSha, setPatchSha] = useState('');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    api.getJob(jobId).then(setJob).catch(console.error);
    api.getAttempts(jobId).then(setAttempts).catch(console.error);
  }, [jobId]);

  const approve = () => api.approveJob(jobId, patchSha).then(() => setMsg('Approved')).catch(e => setMsg(String(e)));
  const reject = () => api.rejectJob(jobId, patchSha).then(() => setMsg('Rejected')).catch(e => setMsg(String(e)));

  if (!job) return <p>Loading…</p>;

  return (
    <div style={{padding: '1rem'}}>
      <h1>Job {job.id.slice(0, 8)}</h1>
      <p><strong>Repository:</strong> {job.repository}</p>
      <p><strong>Status:</strong> {job.status}</p>
      <p><strong>Category:</strong> {job.failureCategory}</p>
      <h2>Attempts</h2>
      <ul>
        {attempts.map(a => (
          <li key={a.attemptNumber}>
            #{a.attemptNumber} — {a.status} — {a.diagnosisCategory} — {a.validationStatus} — {a.durationMs}ms
            {a.failureReason ? ` (${a.failureReason})` : ''}
          </li>
        ))}
      </ul>
      {job.status === 'awaiting_human_approval' && (
        <div style={{marginTop: '1rem', border: '1px solid #d97706', padding: '1rem', borderRadius: '4px'}}>
          <h2>Approval Controls</h2>
          <p>Paste the validated patch SHA-256 from the report to approve or reject.</p>
          <input
            style={{width: '100%', fontFamily: 'monospace'}}
            placeholder="SHA-256 of validated.patch"
            value={patchSha}
            onChange={e => setPatchSha(e.target.value)}
          />
          <div style={{marginTop: '0.5rem'}}>
            <button onClick={approve} style={{marginRight: '0.5rem', background: '#16a34a', color: '#fff', border: 'none', padding: '0.4rem 1rem', cursor: 'pointer'}}>Approve</button>
            <button onClick={reject} style={{background: '#dc2626', color: '#fff', border: 'none', padding: '0.4rem 1rem', cursor: 'pointer'}}>Reject</button>
          </div>
          {msg && <p style={{marginTop: '0.5rem'}}>{msg}</p>}
        </div>
      )}
    </div>
  );
}
