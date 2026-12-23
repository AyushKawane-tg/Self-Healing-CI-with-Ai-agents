import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { RepairJob } from '../types';

const STATUS_COLORS: Record<string, string> = {
  queued: '#6b7280',
  running: '#2563eb',
  awaiting_human_approval: '#d97706',
  approved: '#16a34a',
  rejected: '#dc2626',
  failed: '#dc2626',
  escalated: '#7c3aed',
  cancelled: '#6b7280',
  manual_review_required: '#ea580c',
};

export function JobsPage() {
  const [jobs, setJobs] = useState<RepairJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);

  useEffect(() => {
    setLoading(true);
    api.getJobs(page)
      .then(r => { setJobs(r.items); setTotal(r.total); })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [page]);

  return (
    <div style={{padding: '1rem'}}>
      <h1>Repair Jobs</h1>
      {loading ? <p>Loading…</p> : (
        <table style={{width: '100%', borderCollapse: 'collapse'}}>
          <thead><tr>
            <th>ID</th><th>Repository</th><th>Status</th><th>Category</th><th>Created</th>
          </tr></thead>
          <tbody>
            {jobs.map(j => (
              <tr key={j.id}>
                <td><a href={`/jobs/${j.id}`}>{j.id.slice(0, 8)}</a></td>
                <td>{j.repository}</td>
                <td style={{color: STATUS_COLORS[j.status] ?? '#000'}}>{j.status}</td>
                <td>{j.failureCategory}</td>
                <td>{new Date(j.createdAt).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div style={{marginTop: '0.5rem'}}>
        <button disabled={page === 1} onClick={() => setPage(p => p - 1)}>Prev</button>
        {' '}{page} / {Math.max(1, Math.ceil(total / 20))}{' '}
        <button disabled={jobs.length < 20} onClick={() => setPage(p => p + 1)}>Next</button>
      </div>
    </div>
  );
}
