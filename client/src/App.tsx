import { useState } from 'react';
import { clearToken, loadToken, saveToken } from './api/token';
import { useLiveUpdates } from './hooks/useLiveUpdates';
import { AuditPage } from './pages/AuditPage';
import { JobDetailPage } from './pages/JobDetailPage';
import { JobsPage } from './pages/JobsPage';
import { QueuePage } from './pages/QueuePage';
import { RepositoriesPage } from './pages/RepositoriesPage';

type Route = 'jobs' | 'job-detail' | 'queue' | 'repositories' | 'audit';

const navButton = { background: 'none', color: '#fff', border: 'none', cursor: 'pointer' } as const;

function TokenForm({ onSave }: { onSave: (token: string) => void }) {
  const [value, setValue] = useState('');
  return (
    <form
      style={{ padding: '1rem', maxWidth: '32rem' }}
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim() !== '') onSave(value.trim());
      }}
    >
      <h1>Sign in</h1>
      <p>Enter an API key. It is kept in this tab's session storage and sent as a bearer token.</p>
      <input
        type="password"
        autoComplete="off"
        style={{ width: '100%' }}
        placeholder="API key"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <button type="submit" style={{ marginTop: '0.5rem' }}>Use key</button>
    </form>
  );
}

export default function App() {
  const [token, setToken] = useState<string | null>(loadToken());
  const [route, setRoute] = useState<Route>('jobs');
  const [selectedJobId, setSelectedJobId] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  const { status } = useLiveUpdates(token, () => setRefreshKey((k) => k + 1));

  const openJob = (id: string) => {
    setSelectedJobId(id);
    setRoute('job-detail');
  };

  return (
    <div style={{ fontFamily: 'sans-serif', minHeight: '100vh' }}>
      <nav style={{ background: '#1e293b', color: '#fff', padding: '0.5rem 1rem', display: 'flex', gap: '1rem', alignItems: 'center' }}>
        <strong>Agentic CI/CD</strong>
        <button onClick={() => setRoute('jobs')} style={navButton}>Jobs</button>
        <button onClick={() => setRoute('queue')} style={navButton}>Queue</button>
        <button onClick={() => setRoute('repositories')} style={navButton}>Repositories</button>
        <button onClick={() => setRoute('audit')} style={navButton}>Audit</button>
        <span style={{ marginLeft: 'auto', fontSize: '0.75rem', color: status === 'connected' ? '#4ade80' : '#f87171' }}>
          ● {status}
        </span>
        {token !== null && (
          <button
            style={navButton}
            onClick={() => {
              clearToken();
              setToken(null);
            }}
          >
            Sign out
          </button>
        )}
      </nav>
      <main>
        {token === null ? (
          <TokenForm
            onSave={(t) => {
              saveToken(t);
              setToken(t);
            }}
          />
        ) : (
          <>
            {route === 'jobs' && <JobsPage refreshKey={refreshKey} onOpen={openJob} />}
            {route === 'job-detail' && <JobDetailPage jobId={selectedJobId} refreshKey={refreshKey} />}
            {route === 'queue' && <QueuePage refreshKey={refreshKey} />}
            {route === 'repositories' && <RepositoriesPage />}
            {route === 'audit' && <AuditPage refreshKey={refreshKey} />}
          </>
        )}
      </main>
    </div>
  );
}
