import { headers } from 'next/headers';
import { CourierAppPage } from '@/components/CourierAppPage';
import { findTenantByHost } from '@/lib/saas-store';

export const dynamic = 'force-dynamic';

export default async function MotoboyPortalRoutePage() {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get('x-forwarded-host') || requestHeaders.get('host');
  const hostTenant = findTenantByHost(host);

  return <CourierAppPage tenantSlug={hostTenant?.tenant.slug ?? 'default'} />;
}
