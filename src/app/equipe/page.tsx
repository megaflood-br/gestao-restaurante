import { headers } from 'next/headers';
import { StaffPortalPage } from '@/components/StaffPortalPage';
import { findTenantByHost } from '@/lib/saas-store';

export const dynamic = 'force-dynamic';

export default async function EquipePortalRoutePage() {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get('x-forwarded-host') || requestHeaders.get('host');
  const hostTenant = findTenantByHost(host);

  return <StaffPortalPage tenantSlug={hostTenant?.tenant.slug ?? 'default'} />;
}
