import { NextRequest, NextResponse } from 'next/server';
import {
  getPlatformBranding,
  requireSuperAdmin,
  updatePlatformBranding,
} from '@/lib/saas-store';
import type { PlatformBrandingConfig } from '@/types/saas';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({
    ok: true,
    branding: getPlatformBranding(),
  });
}

export async function PATCH(req: NextRequest) {
  const guard = requireSuperAdmin(req);
  if (!guard.ok) return guard.response;

  let body: Partial<PlatformBrandingConfig>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Payload inválido.' },
      { status: 400 },
    );
  }

  // Validate logoImage is either empty, an HTTPS/HTTP/relative URL, or a safe image data URL
  if (typeof body.logoImage === 'string' && body.logoImage.trim()) {
    const trimmed = body.logoImage.trim();
    const isSafeUrl =
      trimmed.startsWith('data:image/') ||
      trimmed.startsWith('https://') ||
      trimmed.startsWith('http://') ||
      trimmed.startsWith('/');
    if (!isSafeUrl || trimmed.length > 2_000_000) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Logo inválida. Envie uma imagem PNG/JPG/WebP ou URL HTTPS válida.',
        },
        { status: 400 },
      );
    }
  }

  const branding = updatePlatformBranding(body);
  return NextResponse.json({ ok: true, branding });
}
