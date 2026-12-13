import { NextRequest, NextResponse } from 'next/server';
import {
  getLandingConfig,
  getPlatformBranding,
  getSaasStore,
  requireSuperAdmin,
  updateLandingConfig,
} from '@/lib/saas-store';
import type { LandingPageConfig } from '@/types/saas';

export const dynamic = 'force-dynamic';

function isSafeImageInput(val: string, maxLen: number): boolean {
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > maxLen) return false;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('data:image/')) {
    if (lower.includes('data:image/svg+xml')) {
      return false; // Block inline SVG scripts on marketing banners
    }
    return true;
  }
  return (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    (trimmed.startsWith('/') && !trimmed.startsWith('//'))
  );
}

export async function GET() {
  const store = getSaasStore();
  const activePlans = store.plans
    .filter((p) => p.active)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  return NextResponse.json({
    ok: true,
    landing: getLandingConfig(),
    branding: getPlatformBranding(),
    plans: activePlans,
  });
}

export async function PATCH(req: NextRequest) {
  const guard = requireSuperAdmin(req);
  if (!guard.ok) return guard.response;

  let body: Partial<LandingPageConfig>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Payload inválido.' },
      { status: 400 },
    );
  }

  for (const field of ['heroImage', 'secondaryImage', 'ogImage'] as const) {
    const val = body[field];
    if (typeof val === 'string' && val.trim()) {
      if (!isSafeImageInput(val, 2_500_000)) {
        return NextResponse.json(
          {
            ok: false,
            error: `Imagem inválida em "${field}". Envie PNG/JPG/WebP ou informe uma URL HTTPS válida.`,
          },
          { status: 400 },
        );
      }
    }
  }

  const landing = updateLandingConfig(body);
  return NextResponse.json({ ok: true, landing });
}
