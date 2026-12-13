import { NextRequest, NextResponse } from 'next/server';
import { getSaasPlatformSummary, requireSuperAdmin } from '@/lib/saas-store';
import { getDeliveryStore } from '@/lib/server-store';
import { listAllUsersPublic } from '@/lib/auth-server';
import { runWithTenant } from '@/lib/tenant-context';

export const dynamic = 'force-dynamic';

export interface TenantLiveUsage {
  ordersCount: number;
  menuItemsCount: number;
  usersCount: number;
  customersCount: number;
}

export async function GET(req: NextRequest) {
  const guard = requireSuperAdmin(req);
  if (!guard.ok) return guard.response;

  const summary = getSaasPlatformSummary();
  const tenantUsage: Record<string, TenantLiveUsage> = {};

  for (const tenant of summary.tenants) {
    try {
      const usage = runWithTenant(tenant.slug, () => {
        const delivery = getDeliveryStore(tenant.slug);
        const users = listAllUsersPublic();
        return {
          ordersCount: delivery.orders.length,
          menuItemsCount: delivery.menuItems.length,
          usersCount: users.filter((u) => u.active).length,
          customersCount: delivery.customers.length,
        };
      });
      tenantUsage[tenant.id] = usage;
    } catch {
      tenantUsage[tenant.id] = {
        ordersCount: 0,
        menuItemsCount: 0,
        usersCount: 0,
        customersCount: 0,
      };
    }
  }

  return NextResponse.json({
    ok: true,
    ...summary,
    tenantUsage,
  });
}
