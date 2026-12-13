import { headers } from 'next/headers';
import { KitchenWastePortalPage } from '@/components/KitchenWastePortalPage';
import { findTenantByHost } from '@/lib/saas-store';

export const dynamic = 'force-dynamic';

export default async function CozinhaPortalRoutePage() {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get('x-forwarded-host') || requestHeaders.get('host');
  const hostTenant = findTenantByHost(host);

  return (
    <KitchenWastePortalPage tenantSlug={hostTenant?.tenant.slug ?? 'default'} />
  );
}
