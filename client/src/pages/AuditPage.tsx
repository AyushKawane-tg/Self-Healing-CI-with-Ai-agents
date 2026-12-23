import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { AuditEntry } from '../types';

export function AuditPage() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);

  useEffect(() => {
    api.getAuditLog().then(setEntries).catch(console.error);
  }, []);

  return (
    <div style={{padding: '1rem'}}>
      <h1>Audit History</h1>
      <table style={{width: '100%', borderCollapse: 'collapse'}}>
        <thead><tr><th>Time</th><th>Action</th><th>Actor</th><th>Job</th><th>Details</th></tr></thead>
        <tbody>
          {entries.map(e => (
            <tr key={e.id}>
              <td>{new Date(e.timestamp).toLocaleString()}</td>
              <td>{e.action}</td>
              <td>{e.actor}</td>
              <td>{e.jobId.slice(0, 8)}</td>
              <td>{e.details ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {entries.length === 0 && <p>No audit entries.</p>}
    </div>
  );
}
