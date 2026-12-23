import { useState } from 'react';
import { JobsPage } from './pages/JobsPage';
import { JobDetailPage } from './pages/JobDetailPage';
import { QueuePage } from './pages/QueuePage';
import { RepositoriesPage } from './pages/RepositoriesPage';
import { AuditPage } from './pages/AuditPage';
import { useLiveUpdates } from './hooks/useWebSocket';

type Route = 'jobs' | 'job-detail' | 'queue' | 'repositories' | 'audit';

export default function App() {
  const [route, setRoute] = useState<Route>('jobs');
  const [selectedJobId, setSelectedJobId] = useState<string>('');
  const [liveStatus, setLiveStatus] = useState('disconnected');

  const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';
  useLiveUpdates(`${API_URL}/api/events`, (e) => {
    if (e.type === 'connected') setLiveStatus('connected');
    if (e.type === 'disconnected') setLiveStatus('disconnected');
  });

  const nav = (r: Route) => setRoute(r);

  return (
    <div style={{fontFamily: 'sans-serif', minHeight: '100vh'}}>
      <nav style={{background: '#1e293b', color: '#fff', padding: '0.5rem 1rem', display: 'flex', gap: '1rem', alignItems: 'center'}}>
        <strong>Agentic CI/CD</strong>
        <button onClick={() => nav('jobs')} style={{background: 'none', color: '#fff', border: 'none', cursor: 'pointer'}}>Jobs</button>
        <button onClick={() => nav('queue')} style={{background: 'none', color: '#fff', border: 'none', cursor: 'pointer'}}>Queue</button>
        <button onClick={() => nav('repositories')} style={{background: 'none', color: '#fff', border: 'none', cursor: 'pointer'}}>Repositories</button>
        <button onClick={() => nav('audit')} style={{background: 'none', color: '#fff', border: 'none', cursor: 'pointer'}}>Audit</button>
        <span style={{marginLeft: 'auto', fontSize: '0.75rem', color: liveStatus === 'connected' ? '#4ade80' : '#f87171'}}>
          ● {liveStatus}
        </span>
      </nav>
      <main>
        {route === 'jobs' && <JobsPage />}
        {route === 'job-detail' && <JobDetailPage jobId={selectedJobId} />}
        {route === 'queue' && <QueuePage />}
        {route === 'repositories' && <RepositoriesPage />}
        {route === 'audit' && <AuditPage />}
      </main>
    </div>
  );
}
