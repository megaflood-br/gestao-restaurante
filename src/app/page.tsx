import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { isCustomerMenuHost } from '@/lib/domain-routing';
import {
  findTenantByHost,
  getLandingConfig,
  getPlatformBranding,
  getSaasStore,
  isLandingBaseDomainHost,
} from '@/lib/saas-store';
import {
  buildLandingJsonLdGraph,
  buildLandingMetadata,
} from '@/lib/seo-helpers';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get('x-forwarded-host') || requestHeaders.get('host');

  const hostTenant = findTenantByHost(host);
  if (!hostTenant && isLandingBaseDomainHost(host)) {
    const landing = getLandingConfig();
    const branding = getPlatformBranding();
    return buildLandingMetadata({
      landing,
      branding,
      pathname: '/',
      requestHost: host,
    });
  }

  const branding = getPlatformBranding();
  const iconVersion = encodeURIComponent(branding.updatedAt || '1');
  const faviconUrl = `/api/saas/favicon?v=${iconVersion}`;
  return {
    title: hostTenant ? hostTenant.tenant.name : branding.platformName || 'Gastroo',
    description: branding.tagline,
    icons: {
      icon: [{ url: faviconUrl }],
      shortcut: [{ url: faviconUrl }],
      apple: [{ url: faviconUrl }],
    },
  };
}

export default async function HomePage() {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get('x-forwarded-host') || requestHeaders.get('host');

  const hostTenant = findTenantByHost(host);
  if (hostTenant) {
    if (hostTenant.isPublicMenuHost) {
      const { PublicMenuPage } = await import('@/components/PublicMenuPage');
      return <PublicMenuPage tenantSlug={hostTenant.tenant.slug} />;
    }
    const { DeliveryShell } = await import('@/components/DeliveryShell');
    return <DeliveryShell tenantSlug={hostTenant.tenant.slug} />;
  }

  if (isLandingBaseDomainHost(host)) {
    const landing = getLandingConfig();
    const branding = getPlatformBranding();
    const plans = structuredClone(getSaasStore().plans);
    const jsonLd = buildLandingJsonLdGraph({
      landing,
      branding,
      plans,
      pathname: '/',
      requestHost: host,
    });
    const { GastrooLandingPage } = await import(
      '@/components/GastrooLandingPage'
    );

    return (
      <>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLd }}
        />
        <GastrooLandingPage
          landing={landing}
          branding={branding}
          plans={plans}
          sourcePath="/"
        />
      </>
    );
  }

  if (isCustomerMenuHost(host)) {
    const { PublicMenuPage } = await import('@/components/PublicMenuPage');
    return <PublicMenuPage tenantSlug="default" />;
  }

  const { DeliveryShell } = await import('@/components/DeliveryShell');
  return <DeliveryShell tenantSlug="default" />;
}
