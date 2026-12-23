// Server-sent events over fetch, so the Authorization header can be sent (EventSource cannot).
// This module has no browser-only imports, so node:test can load it.

export interface SseFrame {

  event: string;

  data: string;
}

// Incremental frame parser. Feed it text as it arrives. Frames end at a blank line.
// Comment lines (":" prefix) are ignored. A frame without data lines is dropped.
export class SseParser {
  private buffer = '';

  push(chunk: string): SseFrame[] {
    this.buffer += chunk;
    const frames: SseFrame[] = [];
    for (;;) {
      const match = /\r\n\r\n|\n\n|\r\r/.exec(this.buffer);
      if (match === null) break;
      const block = this.buffer.slice(0, match.index);
      this.buffer = this.buffer.slice(match.index + match[0].length);
      const frame = parseBlock(block);
      if (frame !== null) frames.push(frame);
    }
    return frames;
  }
}

function parseBlock(block: string): SseFrame | null {
  let event = 'message';
  const data: string[] = [];
  for (const line of block.split(/\r\n|\n|\r/)) {
    if (line === '' || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
  }
  return data.length === 0 ? null : { event, data: data.join('\n') };
}

// Delay before reconnect attempt n (0-based): 1s, 2s, 4s ... capped at 30s.
export function backoffMs(attempt: number): number {
  return Math.min(30_000, 1000 * 2 ** Math.max(0, attempt));
}

export interface StreamOptions {
  url: string;
  token: string;
  signal: AbortSignal;
  onOpen: () => void;
  onFrame: (frame: SseFrame) => void;
  fetchImpl?: typeof fetch;
}

// Opens one stream and resolves when it ends. Rejects on a non-2xx status or a network error.
// Callers retry with backoffMs. An abort rejects with an AbortError.
export async function streamEvents(options: StreamOptions): Promise<void> {
  const doFetch = options.fetchImpl ?? fetch;
  const response = await doFetch(options.url, {
    headers: { Authorization: `Bearer ${options.token}`, Accept: 'text/event-stream' },
    signal: options.signal,
  });
  if (!response.ok || response.body === null) {
    throw new Error(`Event stream failed: HTTP ${response.status}`);
  }
  options.onOpen();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    for (const frame of parser.push(decoder.decode(value, { stream: true }))) {
      options.onFrame(frame);
    }
  }
}
