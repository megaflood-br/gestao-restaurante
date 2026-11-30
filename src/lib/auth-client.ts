'use client';

let inMemoryBearerToken: string | null = null;

export function setMemoryAuthToken(token: string | null): void {
  inMemoryBearerToken = token && token.trim() ? token.trim() : null;
}

export function getMemoryAuthToken(): string | null {
  return inMemoryBearerToken;
}

export function clearMemoryAuthToken(): void {
  inMemoryBearerToken = null;
}

export function buildAuthHeaders(
  extra?: HeadersInit,
): Headers {
  const headers = new Headers(extra);
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }
  if (inMemoryBearerToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryBearerToken}`);
  }
  return headers;
}

export function authFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  return fetch(input, {
    ...init,
    credentials: 'include',
    headers: buildAuthHeaders(init?.headers),
  });
}
