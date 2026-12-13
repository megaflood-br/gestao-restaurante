import type { MetadataRoute } from 'next';
import { getLandingConfig, getPlatformBranding, getSaasStore } from '@/lib/saas-store';
import { resolveCanonicalBaseUrl } from '@/lib/seo-helpers';

export const dynamic = 'force-dynamic';

export default function sitemap(): MetadataRoute.Sitemap {
  const store = getSaasStore();
  const landing = getLandingConfig();
  const branding = getPlatformBranding();
  const baseUrl = resolveCanonicalBaseUrl(landing, branding);
  const landingUpdated = new Date(landing.updatedAt || Date.now());

  const entries: MetadataRoute.Sitemap = [
    {
      url: `${baseUrl}/landing`,
      lastModified: landingUpdated,
      changeFrequency: 'weekly',
      priority: 1.0,
    },
  ];

  if (landing.serveOnBaseDomain) {
    entries.unshift({
      url: baseUrl,
      lastModified: landingUpdated,
      changeFrequency: 'weekly',
      priority: 1.0,
    });
  }

  for (const tenant of store.tenants) {
    if (tenant.status === 'active' || tenant.status === 'trial') {
      const updated = new Date(tenant.updatedAt || Date.now());
      if (tenant.slug === 'default') {
        entries.push({
          url: `${baseUrl}/cardapio`,
          lastModified: updated,
          changeFrequency: 'daily',
          priority: 0.8,
        });
      } else {
        entries.push({
          url: `${baseUrl}/t/${encodeURIComponent(tenant.slug)}/cardapio`,
          lastModified: updated,
          changeFrequency: 'daily',
          priority: 0.7,
        });
      }
    }
  }

  return entries;
}
