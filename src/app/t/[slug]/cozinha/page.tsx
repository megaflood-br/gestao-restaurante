import Link from 'next/link';
import { KitchenWastePortalPage } from '@/components/KitchenWastePortalPage';
import { getPlatformBranding, getTenantBySlug } from '@/lib/saas-store';

export const dynamic = 'force-dynamic';

export default async function TenantKitchenPortalRoute({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const tenant = getTenantBySlug(slug);

  if (!tenant) {
    const branding = getPlatformBranding();
    return (
      <div className="min-h-screen bg-[#f7f7f9] dark:bg-[#0c0d11] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl p-6 text-center space-y-4">
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">
            Portal indisponível
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Não encontramos um restaurante ativo para{' '}
            <code className="font-mono">/t/{slug}/cozinha</code>.
          </p>
          <Link
            href="/"
            className="inline-block px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold"
          >
            Voltar ao {branding.platformName}
          </Link>
        </div>
      </div>
    );
  }

  return <KitchenWastePortalPage tenantSlug={tenant.slug} />;
}
