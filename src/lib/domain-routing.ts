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

const VALID_CUSTOM_DOMAIN_REGEX =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const IPV4_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;

export function sanitizeCustomDomainInput(
  raw: string | null | undefined,
): { ok: true; hostname: string | undefined } | { ok: false; error: string } {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return { ok: true, hostname: undefined };
  }

  let candidate = trimmed;
  if (/^https?:\/\//i.test(candidate)) {
    try {
      const parsed = new URL(candidate);
      if (parsed.pathname && parsed.pathname !== '/') {
        return {
          ok: false,
          error:
            'Informe apenas o domínio (ex.: meurestaurante.com.br), sem caminhos extras.',
        };
      }
      candidate = parsed.hostname;
    } catch {
      return {
        ok: false,
        error: 'Formato de domínio inválido. Use algo como meurestaurante.com.br.',
      };
    }
  } else {
    candidate = candidate.replace(/\/+$/, '');
  }

  if (/[\/\s@:?#]/.test(candidate)) {
    return {
      ok: false,
      error:
        'Domínio inválido. Informe apenas o host (ex.: painel.meurestaurante.com.br).',
    };
  }

  const host = candidate.toLowerCase();
  if (
    host.length > 120 ||
    !VALID_CUSTOM_DOMAIN_REGEX.test(host) ||
    IPV4_PATTERN.test(host) ||
    LOCAL_OR_PREVIEW_HOST_PATTERN.test(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return {
      ok: false,
      error:
        'Domínio inválido. Use um domínio público válido (ex.: meurestaurante.com.br).',
    };
  }

  return { ok: true, hostname: host };
}

/**
 * Resolves the public customer menu URL for UI links/copy buttons.
 * - Uses NEXT_PUBLIC_MENU_URL when explicitly configured (e.g. https://bellabistro.com.br)
 * - Automatically derives https://bellabistro.com.br when accessed via https://painel.bellabistro.com.br
 *   EXCEPT when the stripped root domain is the SaaS platform landing domain (e.g. gastroo.com.br)
 * - Falls back to `${origin}/cardapio` otherwise
 */
export function resolveClientCustomerMenuUrl(
  currentOrigin?: string,
  options?: { platformBaseDomain?: string },
): string {
  const configured = getConfiguredCustomerMenuUrl();
  if (configured) return configured;

  const platformBase = normalizeHostname(
    options?.platformBaseDomain || 'gastroo.com.br',
  ).replace(/^www\./, '');

  if (currentOrigin) {
    const stripped = stripPanelSubdomainFromOrigin(currentOrigin);
    if (stripped) {
      const strippedHost = normalizeHostname(
        parseSafeOrigin(stripped)?.hostname,
      ).replace(/^www\./, '');
      if (strippedHost && strippedHost !== platformBase) {
        return stripped;
      }
    }

    const parsed = parseSafeOrigin(currentOrigin);
    if (parsed && isCustomerMenuHost(parsed.host)) {
      const hostBare = normalizeHostname(parsed.hostname).replace(/^www\./, '');
      if (hostBare !== platformBase) {
        return parsed.origin;
      }
    }
    return `${currentOrigin.replace(/\/$/, '')}/cardapio`;
  }

  return '/cardapio';
}

export interface TenantPortalUrls {
  customerMenuUrl: string;
  panelUrl: string;
  courierPortalUrl: string;
  kitchenPortalUrl: string;
  staffPortalUrl: string;
  usingCustomMenuDomain: boolean;
  usingCustomPanelDomain: boolean;
}

export function resolveTenantPortalUrls(options: {
  origin?: string;
  tenantSlug?: string | null;
  customDomain?: string | null;
  panelDomain?: string | null;
  platformBaseDomain?: string | null;
}): TenantPortalUrls {
  const cleanOrigin = (options.origin ?? '').replace(/\/$/, '');
  const slug = (options.tenantSlug ?? 'default').trim().toLowerCase() || 'default';
  const isCustomSlug = slug !== 'default';
  const customMenuHost = normalizeHostname(options.customDomain);
  const customPanelHost = normalizeHostname(options.panelDomain);
  const platformBase =
    normalizeHostname(options.platformBaseDomain || 'gastroo.com.br').replace(
      /^www\./,
      '',
    ) || 'gastroo.com.br';

  const validMenuHost =
    customMenuHost && customMenuHost.includes('.') ? customMenuHost : '';
  const validPanelHost =
    customPanelHost && customPanelHost.includes('.') ? customPanelHost : '';

  const customerMenuUrl = validMenuHost
    ? `https://${validMenuHost}`
    : validPanelHost
      ? `https://${validPanelHost}/cardapio`
      : isCustomSlug
        ? `${cleanOrigin}/t/${slug}/cardapio`
        : resolveClientCustomerMenuUrl(cleanOrigin, {
            platformBaseDomain: platformBase,
          });

  const panelUrl = validPanelHost
    ? `https://${validPanelHost}`
    : isCustomSlug
      ? `${cleanOrigin}/t/${slug}`
      : cleanOrigin || '/';

  const portalBase = validPanelHost
    ? `https://${validPanelHost}`
    : isCustomSlug
      ? `${cleanOrigin}/t/${slug}`
      : cleanOrigin;

  return {
    customerMenuUrl,
    panelUrl,
    courierPortalUrl: `${portalBase}/motoboy`,
    kitchenPortalUrl: `${portalBase}/cozinha`,
    staffPortalUrl: `${portalBase}/equipe`,
    usingCustomMenuDomain: Boolean(validMenuHost),
    usingCustomPanelDomain: Boolean(validPanelHost),
  };
}
