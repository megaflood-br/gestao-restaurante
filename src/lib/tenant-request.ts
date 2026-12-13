import type { NextRequest } from 'next/server';
import {
  DEFAULT_TENANT_SLUG,
  normalizeTenantSlug,
  runWithTenant,
  TENANT_COOKIE_NAME,
  TENANT_HEADER_NAME,
} from '@/lib/tenant-context';
import { findTenantByHost, getTenantBySlug } from '@/lib/saas-store';

/**
 * Resolves the active tenant slug for any incoming Next.js API Request.
 * Priority:
 * 1. Explicit header `x-tenant-slug` (sent automatically by client pages on /t/[slug])
 * 2. Explicit query param `?tenant=<slug>`
 * 3. Custom domain match on `x-forwarded-host` / `host`
 * 4. Cookie `gastroo_tenant`
 * 5. Fallback to `default` (primary installation restaurant)
 */
export function resolveTenantSlugFromRequest(req: NextRequest): string {
  const headerSlug = req.headers.get(TENANT_HEADER_NAME);
  if (headerSlug && headerSlug.trim()) {
    const normalized = normalizeTenantSlug(headerSlug);
    if (normalized === DEFAULT_TENANT_SLUG || getTenantBySlug(normalized)) {
      return normalized;
    }
  }

  const querySlug = req.nextUrl?.searchParams?.get('tenant');
  if (querySlug && querySlug.trim()) {
    const normalized = normalizeTenantSlug(querySlug);
    if (normalized === DEFAULT_TENANT_SLUG || getTenantBySlug(normalized)) {
      return normalized;
    }
  }

  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  const hostMatch = findTenantByHost(host);
  if (hostMatch) {
    return hostMatch.tenant.slug;
  }

  const cookieSlug = req.cookies.get(TENANT_COOKIE_NAME)?.value;
  if (cookieSlug && cookieSlug.trim()) {
    const normalized = normalizeTenantSlug(cookieSlug);
    if (normalized === DEFAULT_TENANT_SLUG || getTenantBySlug(normalized)) {
      return normalized;
    }
  }

  return DEFAULT_TENANT_SLUG;
}

export function withTenantRequest<T>(
  req: NextRequest,
  handler: (tenantSlug: string) => T,
): T {
  const slug = resolveTenantSlugFromRequest(req);
  return runWithTenant(slug, () => handler(slug));
}

export function withTenantHandler<Args extends unknown[], R>(
  fn: (req: NextRequest, ...args: Args) => R,
): (req: NextRequest, ...args: Args) => R {
  return (req: NextRequest, ...args: Args) =>
    withTenantRequest(req, () => fn(req, ...args));
}

