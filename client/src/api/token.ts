// The bearer token lives in sessionStorage: cleared when the tab closes, never in the bundle.
const KEY = 'agentic-cicd.token';

// Matches the server rule in src/config/api.config.ts (16 or more characters, no commas, no line breaks).
// Control characters are refused too, so a pasted value cannot carry them into storage. Also capped at 512.
const TOKEN_PATTERN = /^[^\x00-\x1f\x7f,\u2028\u2029]{16,512}$/;

// Trims and validates a token entered by the user. Throws when the value is not a valid key.
export function normalizeToken(raw: string): string {
  const value = raw.trim();
  if (!TOKEN_PATTERN.test(value)) {
    throw new Error('The API key must be 16 to 512 characters and must not contain commas or control characters.');
  }
  return value;
}

export function loadToken(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function saveToken(token: string): void {
  sessionStorage.setItem(KEY, normalizeToken(token));
}

export function clearToken(): void {
  sessionStorage.removeItem(KEY);
}