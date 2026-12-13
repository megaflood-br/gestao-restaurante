import type { Metadata } from 'next';
import type {
  LandingPageConfig,
  PlatformBrandingConfig,
  SaasPlan,
} from '@/types/saas';

export function resolveCanonicalBaseUrl(
  landing: LandingPageConfig,
  branding: PlatformBrandingConfig,
  requestHost?: string | null,
): string {
  const explicit = landing.canonicalBaseUrl?.trim().replace(/\/+$/, '');
  if (explicit && (explicit.startsWith('https://') || explicit.startsWith('http://'))) {
    return explicit;
  }
  const baseDomain = branding.baseDomain?.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  if (baseDomain && baseDomain.includes('.')) {
    return `https://${baseDomain}`;
  }
  if (requestHost && requestHost.trim()) {
    const cleanHost = requestHost.trim();
    const protocol = cleanHost.includes('localhost') || cleanHost.startsWith('127.') ? 'http' : 'https';
    return `${protocol}://${cleanHost}`;
  }
  return 'https://gastroo.com.br';
}

export function toAbsoluteAssetUrl(
  assetUrl: string | undefined,
  baseUrl: string,
  fallbackPath: string,
): string {
  const raw = (assetUrl || '').trim();
  if (!raw || raw.startsWith('data:')) {
    return `${baseUrl}${fallbackPath}`;
  }
  if (raw.startsWith('https://') || raw.startsWith('http://')) {
    return raw;
  }
  if (raw.startsWith('/')) {
    return `${baseUrl}${raw}`;
  }
  return `${baseUrl}${fallbackPath}`;
}

export function buildLandingMetadata(input: {
  landing: LandingPageConfig;
  branding: PlatformBrandingConfig;
  pathname: '/' | '/landing';
  requestHost?: string | null;
}): Metadata {
  const { landing, branding, pathname, requestHost } = input;
  const baseUrl = resolveCanonicalBaseUrl(landing, branding, requestHost);
  const canonicalUrl = pathname === '/' ? baseUrl : `${baseUrl}${pathname}`;
  const title = landing.seoTitle || `${branding.platformName} | Sistema para Restaurantes`;
  const description = landing.seoDescription || branding.tagline;
  const ogTitle = landing.ogTitle || title;
  const ogDescription = landing.ogDescription || description;
  const ogImageUrl = toAbsoluteAssetUrl(
    landing.ogImage || landing.heroImage,
    baseUrl,
    '/assets/landing/gastroo-hero.jpg',
  );
  const iconVersion = encodeURIComponent(branding.updatedAt || '1');
  const faviconUrl = `/api/saas/favicon?v=${iconVersion}`;

  return {
    metadataBase: new URL(baseUrl),
    title,
    description,
    keywords: landing.seoKeywords,
    alternates: {
      canonical: canonicalUrl,
    },
    icons: {
      icon: [{ url: faviconUrl }],
      shortcut: [{ url: faviconUrl }],
      apple: [{ url: faviconUrl }],
    },
    robots: landing.robotsIndex
      ? {
          index: true,
          follow: true,
          googleBot: {
            index: true,
            follow: true,
            'max-image-preview': 'large',
            'max-snippet': -1,
            'max-video-preview': -1,
          },
        }
      : {
          index: false,
          follow: false,
        },
    verification: landing.googleSiteVerification
      ? { google: landing.googleSiteVerification }
      : undefined,
    openGraph: {
      type: 'website',
      locale: 'pt_BR',
      url: canonicalUrl,
      siteName: branding.platformName || 'Gastroo',
      title: ogTitle,
      description: ogDescription,
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: ogTitle,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      site: landing.twitterHandle || undefined,
      creator: landing.twitterHandle || undefined,
      title: ogTitle,
      description: ogDescription,
      images: [ogImageUrl],
    },
  };
}

export function buildLandingJsonLdGraph(input: {
  landing: LandingPageConfig;
  branding: PlatformBrandingConfig;
  plans: SaasPlan[];
  pathname: '/' | '/landing';
  requestHost?: string | null;
}): string {
  const { landing, branding, plans, pathname, requestHost } = input;
  const baseUrl = resolveCanonicalBaseUrl(landing, branding, requestHost);
  const pageUrl = pathname === '/' ? baseUrl : `${baseUrl}${pathname}`;
  const activePlans = plans.filter((p) => p.active);
  const prices = activePlans
    .map((p) => p.priceMonthly)
    .filter((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0);

  const lowPrice = prices.length > 0 ? Math.min(...prices) : 97;
  const highPrice = prices.length > 0 ? Math.max(...prices) : 347;

  const orgName = landing.organizationName || branding.platformName || 'Gastroo';
  const heroImageUrl = toAbsoluteAssetUrl(
    landing.ogImage || landing.heroImage,
    baseUrl,
    '/assets/landing/gastroo-hero.jpg',
  );
  const logoUrl = `${baseUrl}/api/saas/favicon?v=${encodeURIComponent(branding.updatedAt || '1')}`;

  const graph: Record<string, unknown>[] = [
    {
      '@type': 'Organization',
      '@id': `${baseUrl}/#organization`,
      name: orgName,
      url: baseUrl,
      logo: logoUrl,
      ...(branding.supportEmail ? { email: branding.supportEmail } : {}),
      ...(landing.organizationPhone || branding.supportWhatsapp
        ? {
            contactPoint: {
              '@type': 'ContactPoint',
              contactType: 'sales',
              telephone: landing.organizationPhone || branding.supportWhatsapp,
              availableLanguage: ['Portuguese'],
            },
          }
        : {}),
    },
    {
      '@type': 'WebSite',
      '@id': `${baseUrl}/#website`,
      url: baseUrl,
      name: branding.platformName || 'Gastroo',
      inLanguage: 'pt-BR',
      publisher: { '@id': `${baseUrl}/#organization` },
    },
    {
      '@type': 'SoftwareApplication',
      '@id': `${pageUrl}#software`,
      name: branding.platformName || 'Gastroo',
      applicationCategory: 'BusinessApplication',
      applicationSubCategory: 'Restaurant Management & Delivery SaaS',
      operatingSystem: 'Web, Android, iOS',
      inLanguage: 'pt-BR',
      url: pageUrl,
      image: heroImageUrl,
      description: landing.seoDescription,
      featureList: landing.features.map((f) => f.title),
      publisher: { '@id': `${baseUrl}/#organization` },
      offers: {
        '@type': 'AggregateOffer',
        priceCurrency: 'BRL',
        lowPrice: lowPrice.toFixed(2),
        highPrice: highPrice.toFixed(2),
        offerCount: Math.max(1, activePlans.length),
      },
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: branding.platformName || 'Gastroo',
          item: baseUrl,
        },
        ...(pathname === '/landing'
          ? [
              {
                '@type': 'ListItem',
                position: 2,
                name: 'Sistema para Restaurantes',
                item: pageUrl,
              },
            ]
          : []),
      ],
    },
  ];

  if (landing.faqs.length > 0) {
    graph.push({
      '@type': 'FAQPage',
      '@id': `${pageUrl}#faq`,
      mainEntity: landing.faqs.map((faq) => ({
        '@type': 'Question',
        name: faq.question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: faq.answer,
        },
      })),
    });
  }

  // Safely escape '<' to prevent HTML script-tag breakout
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': graph,
  }).replace(/</g, '\\u003c');
}
