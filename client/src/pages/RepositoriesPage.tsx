import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Page, RepositoryDto } from '../types';

export function RepositoriesPage() {
  const [data, setData] = useState<Page<RepositoryDto> | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.getRepositories()
      .then((page) => { setData(page); setError(''); })
      .catch((e: Error) => setError(e.message));
  }, []);

  return (
    <div style={{ padding: '1rem' }}>
      <h1>Repositories</h1>
      {error && <p style={{ color: '#dc2626' }}>{error}</p>}
      <ul>
        {data?.items.map((r) => <li key={r.id}>{r.fullName} (registered {new Date(r.createdAt).toLocaleString()})</li>)}
      </ul>
      {data !== null && data.items.length === 0 && <p>No repositories registered.</p>}
    </div>
  );
}
