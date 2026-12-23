// Request helper for the dashboard API. No browser-only imports, so node:test can load it.

import type { ApiErrorBody } from '../../../src/api/contract.js';

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
  }
}

export interface HttpConfig {
  baseUrl: string;
  getToken: () => string | null;
  fetchImpl?: typeof fetch;
}

export function buildHeaders(token: string | null, hasBody: boolean): Record<string, string> {
  const headers: Record<string, string> = {};
  if (token !== null && token !== '') headers.Authorization = `Bearer ${token}`;
  if (hasBody) headers['Content-Type'] = 'application/json';
  return headers;
}

export function buildQuery(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, String(value));
  }
  const text = search.toString();
  return text === '' ? '' : `?${text}`;
}

// Sends the request with the bearer token. A non-2xx reply becomes an ApiRequestError that
// carries the server's error code and message.
export function createRequester(config: HttpConfig) {
  return async function request<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const doFetch = config.fetchImpl ?? fetch;
    const hasBody = init.body !== undefined;
    const response = await doFetch(`${config.baseUrl}${path}`, {
      method: init.method ?? 'GET',
      headers: buildHeaders(config.getToken(), hasBody),
      body: hasBody ? JSON.stringify(init.body) : undefined,
    });
    const text = await response.text();
    let parsed: unknown = null;
    try {
      parsed = text === '' ? null : JSON.parse(text);
    } catch {
      parsed = null;
    }
    if (!response.ok) {
      const error = (parsed as Partial<ApiErrorBody> | null)?.error;
      throw new ApiRequestError(
        response.status,
        error?.code ?? 'http_error',
        error?.message ?? `HTTP ${response.status}`,
      );
    }
    return parsed as T;
  };
}
