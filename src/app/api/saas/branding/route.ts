import { NextRequest, NextResponse } from 'next/server';
import {
  getPlatformBranding,
  requireSuperAdmin,
  updatePlatformBranding,
} from '@/lib/saas-store';
import type { PlatformBrandingConfig } from '@/types/saas';

export const dynamic = 'force-dynamic';

function isSafeMediaValue(val: string, maxLen: number): boolean {
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > maxLen) return false;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('data:image/')) {
    if (lower.includes('data:image/svg+xml')) {
      try {
        const decoded = lower.includes(';base64,')
          ? Buffer.from(trimmed.split(',')[1] ?? '', 'base64')
              .toString('utf8')
              .toLowerCase()
          : decodeURIComponent(trimmed).toLowerCase();
        if (
          decoded.includes('<script') ||
          decoded.includes('onload=') ||
          decoded.includes('onerror=') ||
          decoded.includes('javascript:')
        ) {
          return false;
        }
      } catch {
        return false;
      }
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

  if (typeof body.logoImage === 'string' && body.logoImage.trim()) {
    if (!isSafeMediaValue(body.logoImage, 2_000_000)) {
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

  if (typeof body.faviconImage === 'string' && body.faviconImage.trim()) {
    if (!isSafeMediaValue(body.faviconImage, 600_000)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Favicon inválido. Envie uma imagem PNG/ICO/WebP/SVG (até 500 KB) ou URL HTTPS válida.',
        },
        { status: 400 },
      );
    }
  }

  const branding = updatePlatformBranding(body);
  return NextResponse.json({ ok: true, branding });
}
