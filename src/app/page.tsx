import { headers } from 'next/headers';
import { DeliveryShell } from '@/components/DeliveryShell';
import { PublicMenuPage } from '@/components/PublicMenuPage';
import { isCustomerMenuHost } from '@/lib/domain-routing';

export default async function HomePage() {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get('x-forwarded-host') || requestHeaders.get('host');

  if (isCustomerMenuHost(host)) {
    return <PublicMenuPage />;
  }

  return <DeliveryShell />;
}
