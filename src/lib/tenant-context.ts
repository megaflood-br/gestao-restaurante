import { AsyncLocalStorage } from 'node:async_hooks';

export const DEFAULT_TENANT_SLUG = 'default';
export const TENANT_COOKIE_NAME = 'gastroo_tenant';
export const TENANT_HEADER_NAME = 'x-tenant-slug';

const VALID_TENANT_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;

declare global {
  var __gastrooTenantAls: AsyncLocalStorage<string> | undefined;
}

function getAls(): AsyncLocalStorage<string> {
  if (!globalThis.__gastrooTenantAls) {
    globalThis.__gastrooTenantAls = new AsyncLocalStorage<string>();
  }
  return globalThis.__gastrooTenantAls;
}

export function normalizeTenantSlug(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_TENANT_SLUG;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);

  if (!cleaned || cleaned === DEFAULT_TENANT_SLUG) {
    return DEFAULT_TENANT_SLUG;
  }
  if (!VALID_TENANT_SLUG_RE.test(cleaned)) {
    return DEFAULT_TENANT_SLUG;
  }
  return cleaned;
}

export function isValidCustomTenantSlug(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim().toLowerCase();
  if (
    !trimmed ||
    trimmed === DEFAULT_TENANT_SLUG ||
    trimmed === 'admin' ||
    trimmed === 'api' ||
    trimmed === 'cardapio' ||
    trimmed === 'cozinha' ||
    trimmed === 'equipe' ||
    trimmed === 'motoboy'
  ) {
    return false;
  }
  return VALID_TENANT_SLUG_RE.test(trimmed);
}

export function getCurrentTenantSlug(): string {
  return getAls().getStore() ?? DEFAULT_TENANT_SLUG;
}

export function runWithTenant<T>(tenantSlug: string, fn: () => T): T {
  const safeSlug = normalizeTenantSlug(tenantSlug);
  return getAls().run(safeSlug, fn);
}
