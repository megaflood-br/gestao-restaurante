import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { GastrooLandingPage } from '@/components/GastrooLandingPage';
import {
  getLandingConfig,
  getPlatformBranding,
  getSaasStore,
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
  const landing = getLandingConfig();
  const branding = getPlatformBranding();

  return buildLandingMetadata({
    landing,
    branding,
    pathname: '/landing',
    requestHost: host,
  });
}

export default async function LandingRoutePage() {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get('x-forwarded-host') || requestHeaders.get('host');
  const landing = getLandingConfig();
  const branding = getPlatformBranding();
  const plans = structuredClone(getSaasStore().plans);
  const jsonLd = buildLandingJsonLdGraph({
    landing,
    branding,
    plans,
    pathname: '/landing',
    requestHost: host,
  });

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
        sourcePath="/landing"
      />
    </>
  );
}
