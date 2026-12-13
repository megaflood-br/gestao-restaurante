import type { Metadata } from 'next';
import { IBM_Plex_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import { PlatformBrandingProvider } from '@/components/PlatformBrandingProvider';
import { buildBrandCssString } from '@/lib/brand-theme';
import { getPlatformBranding } from '@/lib/saas-store';
import './globals.css';

export const dynamic = 'force-dynamic';

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-jakarta',
  display: 'swap',
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-plex-mono',
  display: 'swap',
});

export async function generateMetadata(): Promise<Metadata> {
  const branding = getPlatformBranding();
  const title = branding.platformName || 'Gastroo';
  const description =
    branding.tagline ||
    'Plataforma Multi-Restaurantes, Delivery, Comandas e WhatsApp IA.';
  const iconVersion = encodeURIComponent(branding.updatedAt || '1');
  const faviconUrl = `/api/saas/favicon?v=${iconVersion}`;

  return {
    title,
    description,
    icons: {
      icon: [{ url: faviconUrl }],
      shortcut: [{ url: faviconUrl }],
      apple: [{ url: faviconUrl }],
    },
    openGraph: {
      title,
      description,
      type: 'website',
      locale: 'pt_BR',
      siteName: title,
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
    },
  };
}

const themeInitScript = `
  (function () {
    try {
      var saved = localStorage.getItem('vertice-theme');
      if (saved === 'dark' || (!saved && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
        document.documentElement.classList.add('dark');
      }
    } catch (e) {}
  })();
`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const branding = getPlatformBranding();
  // buildBrandCssString strictly sanitizes values to validated #rrggbb hex literals
  const brandCss = buildBrandCssString(
    branding.primaryColor,
    branding.secondaryColor,
  );

  return (
    <html
      lang="pt-BR"
      suppressHydrationWarning
      className={`${plusJakartaSans.variable} ${ibmPlexMono.variable}`}
    >
      <head>
        <style id="gastroo-brand-theme">{brandCss}</style>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-screen bg-[#f7f7f9] text-slate-900 dark:bg-[#0c0d11] dark:text-slate-100 antialiased">
        <PlatformBrandingProvider initialBranding={branding}>
          {children}
        </PlatformBrandingProvider>
      </body>
    </html>
  );
}
