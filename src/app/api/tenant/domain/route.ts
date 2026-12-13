import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-server';
import { getCurrentTenantSlug } from '@/lib/tenant-context';
import { withTenantHandler } from '@/lib/tenant-request';
import {
  getPlatformBranding,
  getTenantRuntimeContext,
  updateTenantOwnDomains,
} from '@/lib/saas-store';

export const dynamic = 'force-dynamic';

export const GET = withTenantHandler(async (req: NextRequest) => {
  const auth = requireAuth(req, ['admin']);
  if (!auth.ok) return auth.response;

  const tenantSlug = getCurrentTenantSlug();
  const tenant = getTenantRuntimeContext(tenantSlug);
  const branding = getPlatformBranding();

  return NextResponse.json({
    ok: true,
    tenant,
    platformBaseDomain: branding.baseDomain || 'gastroo.com.br',
  });
});

export const PATCH = withTenantHandler(async (req: NextRequest) => {
  const auth = requireAuth(req, ['admin']);
  if (!auth.ok) return auth.response;

  const body = (await req.json().catch(() => ({}))) as {
    customDomain?: unknown;
    panelDomain?: unknown;
  };

  if (
    body.customDomain !== undefined &&
    typeof body.customDomain !== 'string'
  ) {
    return NextResponse.json(
      { ok: false, error: 'Domínio do cardápio deve ser texto.' },
      { status: 400 },
    );
  }
  if (
    body.panelDomain !== undefined &&
    typeof body.panelDomain !== 'string'
  ) {
    return NextResponse.json(
      { ok: false, error: 'Domínio do painel deve ser texto.' },
      { status: 400 },
    );
  }

  const tenantSlug = getCurrentTenantSlug();
  const result = updateTenantOwnDomains(tenantSlug, {
    customDomain: body.customDomain as string | undefined,
    panelDomain: body.panelDomain as string | undefined,
  });

  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: result.status ?? 400 },
    );
  }

  return NextResponse.json({
    ok: true,
    tenant: result.context,
  });
});
