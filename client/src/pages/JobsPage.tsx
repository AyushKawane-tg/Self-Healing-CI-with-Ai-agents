import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { JobDto, Page } from '../types';

const PAGE_SIZE = 20;

const STATE_COLORS: Record<string, string> = {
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

export function JobsPage({ refreshKey, onOpen }: { refreshKey: number; onOpen: (id: string) => void }) {
  const [data, setData] = useState<Page<JobDto> | null>(null);
  const [error, setError] = useState('');
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    api.getJobs(offset, PAGE_SIZE)
      .then((page) => { setData(page); setError(''); })
      .catch((e: Error) => setError(e.message));
  }, [offset, refreshKey]);

  const total = data?.total ?? 0;

  return (
    <div style={{ padding: '1rem' }}>
      <h1>Repair Jobs</h1>
      {error && <p style={{ color: '#dc2626' }}>{error}</p>}
      {data === null && !error ? <p>Loading…</p> : (
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr>
            <th>ID</th><th>Repository</th><th>State</th><th>Reason</th><th>Created</th>
          </tr></thead>
          <tbody>
            {data?.items.map((j) => (
              <tr key={j.id}>
                <td><button onClick={() => onOpen(j.id)}>{j.id.slice(0, 8)}</button></td>
                <td>{j.repository}</td>
                <td style={{ color: STATE_COLORS[j.state] ?? '#000' }}>{j.state}</td>
                <td>{j.reason ?? ''}</td>
                <td>{new Date(j.createdAt).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div style={{ marginTop: '0.5rem' }}>
        <button disabled={offset === 0} onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}>Prev</button>
        {' '}{Math.floor(offset / PAGE_SIZE) + 1} / {Math.max(1, Math.ceil(total / PAGE_SIZE))}{' '}
        <button disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset((o) => o + PAGE_SIZE)}>Next</button>
      </div>
    </div>
  );
}
