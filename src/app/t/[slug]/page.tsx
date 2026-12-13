import Link from 'next/link';
import { DeliveryShell } from '@/components/DeliveryShell';
import { getPlatformBranding, getTenantBySlug } from '@/lib/saas-store';

export const dynamic = 'force-dynamic';

export default async function TenantPanelPage({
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
          <div className="w-11 h-11 rounded-lg bg-brand-600 text-white font-bold text-lg mx-auto flex items-center justify-center">
            {(branding.platformName || 'G').slice(0, 1).toUpperCase()}
          </div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">
            Restaurante não encontrado
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            O endereço <code className="font-mono">/t/{slug}</code> não está
            cadastrado na plataforma {branding.platformName}.
          </p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <Link
              href="/admin"
              className="px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold"
            >
              Ir ao Admin Geral
            </Link>
            <Link
              href="/"
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              Painel Principal
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return <DeliveryShell tenantSlug={tenant.slug} />;
}
