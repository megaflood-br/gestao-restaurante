import { headers } from 'next/headers';
import { PublicMenuPage } from '@/components/PublicMenuPage';
import { findTenantByHost } from '@/lib/saas-store';

export const dynamic = 'force-dynamic';

export default async function CardapioClientePage() {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get('x-forwarded-host') || requestHeaders.get('host');
  const hostTenant = findTenantByHost(host);

  return <PublicMenuPage tenantSlug={hostTenant?.tenant.slug ?? 'default'} />;
}
