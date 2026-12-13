import { NextResponse } from 'next/server';
import { sanitizeHexColor } from '@/lib/brand-theme';
import { getPlatformBranding } from '@/lib/saas-store';

export const dynamic = 'force-dynamic';

const ALLOWED_DATA_MIMES = new Set([
  'image/png',
  'image/x-icon',
  'image/vnd.microsoft.icon',
  'image/webp',
  'image/jpeg',
  'image/jpg',
  'image/svg+xml',
]);

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildFallbackSvgFavicon(primaryHex: string, letter: string): string {
  const safeHex = sanitizeHexColor(primaryHex, '#d93818');
  const safeChar = escapeXml((letter || 'G').slice(0, 1).toUpperCase());
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="16" fill="${safeHex}"/>
  <text x="32" y="43" text-anchor="middle" font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif" font-size="34" font-weight="800" fill="#ffffff">${safeChar}</text>
</svg>`;
}

export async function GET(request: Request) {
  const branding = getPlatformBranding();
  const favicon = branding.faviconImage?.trim();

  if (favicon) {
    // 1. Inline base64 or UTF-8 data URI uploaded in Admin Geral
    if (favicon.startsWith('data:image/')) {
      const match = /^data:(image\/[a-z0-9.+-]+)(;base64)?,([\s\S]+)$/i.exec(
        favicon,
      );
      if (match) {
        const mime = match[1].toLowerCase();
        const isBase64 = Boolean(match[2]);
        const payload = match[3];
        if (ALLOWED_DATA_MIMES.has(mime)) {
          try {
            const buffer = isBase64
              ? Buffer.from(payload, 'base64')
              : Buffer.from(decodeURIComponent(payload), 'utf8');

            if (mime === 'image/svg+xml') {
              const svgText = buffer.toString('utf8').toLowerCase();
              if (
                svgText.includes('<script') ||
                svgText.includes('onload=') ||
                svgText.includes('onerror=')
              ) {
                // Fall through to safe generated SVG
              } else {
                return new NextResponse(buffer, {
                  status: 200,
                  headers: {
                    'Content-Type': 'image/svg+xml; charset=utf-8',
                    'Cache-Control': 'public, max-age=300, must-revalidate',
                    'X-Content-Type-Options': 'nosniff',
                  },
                });
              }
            } else {
              return new NextResponse(buffer, {
                status: 200,
                headers: {
                  'Content-Type': mime === 'image/jpg' ? 'image/jpeg' : mime,
                  'Cache-Control': 'public, max-age=300, must-revalidate',
                  'X-Content-Type-Options': 'nosniff',
                },
              });
            }
          } catch {
            // Fall through to generated SVG
          }
        }
      }
    }

    // 2. External HTTPS URL or local relative path (redirect safely without server-side SSRF)
    if (
      favicon.startsWith('https://') ||
      favicon.startsWith('http://') ||
      (favicon.startsWith('/') && !favicon.startsWith('//'))
    ) {
      const targetUrl = favicon.startsWith('/')
        ? new URL(favicon, request.url)
        : new URL(favicon);
      return NextResponse.redirect(targetUrl, 302);
    }
  }

  // 3. Branded dynamic SVG fallback using platform primaryColor & initial
  const svg = buildFallbackSvgFavicon(
    branding.primaryColor,
    branding.platformName || 'G',
  );
  return new NextResponse(svg, {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
