import { useEffect, useRef, useState } from 'react';

export type LiveEvent =
  | { type: 'job_updated'; job: { id: string; status: string } }
  | { type: 'queue_updated'; depth: number }
  | { type: 'connected' }
  | { type: 'disconnected' };

export function useLiveUpdates(
  url: string,
  onEvent: (e: LiveEvent) => void
) {
  const esRef = useRef<EventSource | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    // Server-Sent Events — connect to the API when it is running
    const es = new EventSource(url);
    esRef.current = es;

    es.onopen = () => {
      setConnected(true);
      onEvent({ type: 'connected' });
    };
    es.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data) as LiveEvent;
        onEvent(data);
      } catch {
        // ignore malformed frames
      }
    };
    es.onerror = () => {
      setConnected(false);
      onEvent({ type: 'disconnected' });
    };

    return () => {
      es.close();
      esRef.current = null;
    };
  }, [url]); // eslint-disable-line react-hooks/exhaustive-deps

  return { connected };
}
