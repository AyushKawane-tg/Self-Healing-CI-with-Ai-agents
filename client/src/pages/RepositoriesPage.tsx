import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Repository } from '../types';

export function RepositoriesPage() {
  const [repos, setRepos] = useState<Repository[]>([]);

  useEffect(() => {
    api.getRepositories().then(setRepos).catch(console.error);
  }, []);

  return (
    <div style={{padding: '1rem'}}>
      <h1>Repositories</h1>
      <ul>
        {repos.map(r => <li key={r.id}>{r.name} — allowlist: {String(r.allowlistEnabled)}</li>)}
      </ul>
      {repos.length === 0 && <p>No repositories configured.</p>}
    </div>
  );
}
