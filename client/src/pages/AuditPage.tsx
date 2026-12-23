import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { AuditDto, Page } from '../types';

const PAGE_SIZE = 50;

export function AuditPage({ refreshKey }: { refreshKey: number }) {
  const [data, setData] = useState<Page<AuditDto> | null>(null);
  const [error, setError] = useState('');
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    api.getAuditLog(offset, PAGE_SIZE)
      .then((page) => { setData(page); setError(''); })
      .catch((e: Error) => setError(e.message));
  }, [offset, refreshKey]);

  const total = data?.total ?? 0;

  return (
    <div style={{ padding: '1rem' }}>
      <h1>Audit History</h1>
      {error && <p style={{ color: '#dc2626' }}>{error}</p>}
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr><th>Time</th><th>Action</th><th>Actor</th><th>Job</th><th>Details</th></tr></thead>
        <tbody>
          {data?.items.map((e) => (
            <tr key={e.id}>
              <td>{new Date(e.at).toLocaleString()}</td>
              <td>{e.action}</td>
              <td>{e.actor}</td>
              <td>{e.jobId?.slice(0, 8) ?? ''}</td>
              <td>{e.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {data !== null && data.items.length === 0 && <p>No audit entries.</p>}
      <div style={{ marginTop: '0.5rem' }}>
        <button disabled={offset === 0} onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}>Prev</button>
        {' '}<button disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset((o) => o + PAGE_SIZE)}>Next</button>
      </div>
    </div>
  );
}
