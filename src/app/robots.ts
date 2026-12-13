import type { MetadataRoute } from 'next';
import { getLandingConfig, getPlatformBranding } from '@/lib/saas-store';
import { resolveCanonicalBaseUrl } from '@/lib/seo-helpers';

export const dynamic = 'force-dynamic';

export default function robots(): MetadataRoute.Robots {
  const landing = getLandingConfig();
  const branding = getPlatformBranding();
  const baseUrl = resolveCanonicalBaseUrl(landing, branding);

  if (!landing.robotsIndex) {
    return {
      rules: {
        userAgent: '*',
        disallow: '/',
      },
    };
  }

  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/landing', '/cardapio', '/t/'],
        disallow: ['/admin', '/api/', '/cozinha', '/entregador'],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
    host: baseUrl,
  };
}
