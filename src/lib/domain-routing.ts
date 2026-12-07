const DEFAULT_CUSTOMER_HOSTS = new Set([
  'bellabistro.com.br',
  'www.bellabistro.com.br',
]);

const LOCAL_OR_PREVIEW_HOST_PATTERN =
  /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|.*\.run\.app|.*\.vercel\.app)$/i;

function parseSafeOrigin(raw: string | null | undefined): URL | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (/MY_APP_URL|pedidofacil\.local|example\.com/i.test(parsed.hostname)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function normalizeHostname(rawHost: string | null | undefined): string {
  if (!rawHost) return '';
  const first = rawHost.split(',')[0]?.trim().toLowerCase() ?? '';
  if (!first) return '';
  // Handle IPv6 bracketed host or standard host:port
  if (first.startsWith('[')) {
    const endBracket = first.indexOf(']');
    return endBracket > 0 ? first.slice(0, endBracket + 1) : first;
  }
  return first.split(':')[0] ?? '';
}

export function stripPanelSubdomainFromOrigin(
  rawOrigin: string | null | undefined,
): string | null {
  const parsed = parseSafeOrigin(rawOrigin);
  if (!parsed) return null;
  const host = parsed.hostname.toLowerCase();
  if (!host.startsWith('painel.')) return null;
  const rootHost = host.slice('painel.'.length);
  if (!rootHost || !rootHost.includes('.')) return null;
  const portPart = parsed.port ? `:${parsed.port}` : '';
  return `${parsed.protocol}//${rootHost}${portPart}`;
}

export function getConfiguredCustomerMenuUrl(): string | null {
  const configured =
    parseSafeOrigin(process.env.NEXT_PUBLIC_MENU_URL) ??
    parseSafeOrigin(process.env.PUBLIC_MENU_URL);
  if (!configured) return null;
  return configured.origin;
}

export function isCustomerMenuHost(rawHost: string | null | undefined): boolean {
  const hostname = normalizeHostname(rawHost);
  if (!hostname) return false;
  if (hostname.startsWith('painel.')) return false;
  if (LOCAL_OR_PREVIEW_HOST_PATTERN.test(hostname)) return false;

  const configured =
    parseSafeOrigin(process.env.NEXT_PUBLIC_MENU_URL) ??
    parseSafeOrigin(process.env.PUBLIC_MENU_URL);
  if (configured) {
    const configuredHost = configured.hostname.toLowerCase();
    const bareConfigured = configuredHost.startsWith('www.')
      ? configuredHost.slice(4)
      : configuredHost;
    if (hostname === bareConfigured || hostname === `www.${bareConfigured}`) {
      return true;
    }
  }

  return DEFAULT_CUSTOMER_HOSTS.has(hostname);
}

/**
 * Resolves the public customer menu URL for UI links/copy buttons.
 * - Uses NEXT_PUBLIC_MENU_URL when explicitly configured (e.g. https://bellabistro.com.br)
 * - Automatically derives https://bellabistro.com.br when accessed via https://painel.bellabistro.com.br
 * - Falls back to `${origin}/cardapio` on localhost or preview environments
 */
export function resolveClientCustomerMenuUrl(currentOrigin?: string): string {
  const configured = getConfiguredCustomerMenuUrl();
  if (configured) return configured;

  if (currentOrigin) {
    const stripped = stripPanelSubdomainFromOrigin(currentOrigin);
    if (stripped) return stripped;

    const parsed = parseSafeOrigin(currentOrigin);
    if (parsed && isCustomerMenuHost(parsed.host)) {
      return parsed.origin;
    }
    return `${currentOrigin.replace(/\/$/, '')}/cardapio`;
  }

  return '/cardapio';
}
