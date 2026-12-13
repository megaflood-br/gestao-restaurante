import { headers } from 'next/headers';
import { DeliveryShell } from '@/components/DeliveryShell';
import { PublicMenuPage } from '@/components/PublicMenuPage';
import { isCustomerMenuHost } from '@/lib/domain-routing';
import { findTenantByHost } from '@/lib/saas-store';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get('x-forwarded-host') || requestHeaders.get('host');

  const hostTenant = findTenantByHost(host);
  if (hostTenant) {
    if (hostTenant.isPublicMenuHost) {
      return <PublicMenuPage tenantSlug={hostTenant.tenant.slug} />;
    }
    return <DeliveryShell tenantSlug={hostTenant.tenant.slug} />;
  }

  if (isCustomerMenuHost(host)) {
    return <PublicMenuPage tenantSlug="default" />;
  }

  return <DeliveryShell tenantSlug="default" />;
}
