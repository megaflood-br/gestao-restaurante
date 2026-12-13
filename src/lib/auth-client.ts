'use client';

const DEFAULT_TENANT_SLUG = 'default';
const TENANT_HEADER_NAME = 'X-Tenant-Slug';
const TENANT_COOKIE_NAME = 'gastroo_tenant';

let inMemoryBearerToken: string | null = null;
let activeTenantSlug: string = DEFAULT_TENANT_SLUG;

export function setActiveTenantSlug(slug?: string | null): string {
  const clean = (slug ?? '').trim().toLowerCase() || DEFAULT_TENANT_SLUG;
  if (clean !== activeTenantSlug) {
    // Clear in-memory bearer token when switching tenants so tokens never leak across tenants
    inMemoryBearerToken = null;
  }
  activeTenantSlug = clean;
  if (typeof document !== 'undefined') {
    try {
      document.cookie = `${TENANT_COOKIE_NAME}=${encodeURIComponent(clean)}; Path=/; SameSite=Lax`;
    } catch {
      // Ignore cookie write errors in restricted iframes
    }
  }
  return activeTenantSlug;
}

export function getActiveTenantSlug(): string {
  return activeTenantSlug;
}

export function setMemoryAuthToken(token: string | null): void {
  inMemoryBearerToken = token && token.trim() ? token.trim() : null;
}

export function getMemoryAuthToken(): string | null {
  return inMemoryBearerToken;
}

export function clearMemoryAuthToken(): void {
  inMemoryBearerToken = null;
}

export function buildAuthHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }
  if (!headers.has(TENANT_HEADER_NAME)) {
    headers.set(TENANT_HEADER_NAME, activeTenantSlug);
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
