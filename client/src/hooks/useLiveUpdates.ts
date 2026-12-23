import { useEffect, useRef, useState } from 'react';
import { BASE } from '../api/client';
import { backoffMs, streamEvents } from '../api/sse';
import type { JobUpdatedEventDto } from '../types';

export type LiveStatus = 'connected' | 'connecting' | 'disconnected';

// Streams GET /api/events with the bearer header. Reconnects with backoff while a token is set,
// and aborts the request on unmount or when the token changes.
export function useLiveUpdates(token: string | null, onJobUpdated: (event: JobUpdatedEventDto) => void) {
  const [status, setStatus] = useState<LiveStatus>('disconnected');
  const handler = useRef(onJobUpdated);
  handler.current = onJobUpdated;

  useEffect(() => {
    if (token === null || token === '') {
      setStatus('disconnected');
      return;
    }
    const controller = new AbortController();
    let failures = 0;

    const run = async () => {
      while (!controller.signal.aborted) {
        setStatus('connecting');
        try {
          await streamEvents({
            url: `${BASE}/api/events`,
            token,
            signal: controller.signal,
            onOpen: () => {
              failures = 0;
              setStatus('connected');
            },
            onFrame: (frame) => {
              if (frame.event !== 'job.updated') return;
              try {
                handler.current(JSON.parse(frame.data) as JobUpdatedEventDto);
              } catch {
                // ignore a malformed frame
              }
            },
          });
        } catch {
          if (controller.signal.aborted) return;
        }
        setStatus('disconnected');
        await new Promise((resolve) => setTimeout(resolve, backoffMs(failures)));
        failures += 1;
      }
    };
    void run();

    return () => controller.abort();
  }, [token]);

  return { status };
}
