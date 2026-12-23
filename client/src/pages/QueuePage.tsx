import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { QueueStatus } from '../types';

export function QueuePage() {
  const [status, setStatus] = useState<QueueStatus | null>(null);

  useEffect(() => {
    api.getQueueStatus().then(setStatus).catch(console.error);
  }, []);

  return (
    <div style={{padding: '1rem'}}>
      <h1>Queue Status</h1>
      {status ? (
        <>
          <p>Depth: {status.depth}</p>
          <p>Running: {status.running}</p>
          <p>Workers: {status.workers}</p>
        </>
      ) : <p>Loading…</p>}
    </div>
  );
}
