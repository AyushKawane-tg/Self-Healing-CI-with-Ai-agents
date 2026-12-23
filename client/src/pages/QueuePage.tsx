import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { MetricsSummaryDto, QueueStatusDto } from '../types';

export function QueuePage({ refreshKey }: { refreshKey: number }) {
  const [status, setStatus] = useState<QueueStatusDto | null>(null);
  const [metrics, setMetrics] = useState<MetricsSummaryDto | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([api.getQueueStatus(), api.getMetrics()])
      .then(([s, m]) => { setStatus(s); setMetrics(m); setError(''); })
      .catch((e: Error) => setError(e.message));
  }, [refreshKey]);

  return (
    <div style={{ padding: '1rem' }}>
      <h1>Queue Status</h1>
      {error && <p style={{ color: '#dc2626' }}>{error}</p>}
      {status ? (
        <>
          <p>Waiting: {status.depth.waiting}</p>
          <p>Active: {status.depth.active}</p>
          <p>Dead letter: {status.depth.deadLetter}</p>
          <p>Workers: {status.workers ?? `unknown (${status.workersReason ?? 'no reason given'})`}</p>
        </>
      ) : !error && <p>Loading…</p>}
      {metrics && (
        <>
          <h2>Summary</h2>
          <p>Total failures: {metrics.totalFailures}</p>
          <p>Successful repairs: {metrics.successfulRepairs}</p>
          <p>Pending approvals: {metrics.pendingApprovals}</p>
          <p>Success rate: {metrics.successRate === null ? 'n/a' : `${(metrics.successRate * 100).toFixed(0)}%`}</p>
          <p>Average attempt: {metrics.averageDurationMs === null ? 'n/a' : `${Math.round(metrics.averageDurationMs)} ms`}</p>
        </>
      )}
    </div>
  );
}
