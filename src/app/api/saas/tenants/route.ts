import { NextRequest, NextResponse } from 'next/server';
import {
  createSaasTenant,
  deleteSaasTenant,
  getSaasPlatformSummary,
  requireSuperAdmin,
  updateSaasTenant,
} from '@/lib/saas-store';
import { provisionTenantDeliveryStore } from '@/lib/server-store';
import { provisionTenantInitialAdmin } from '@/lib/auth-server';
import type {
  AsaasBillingType,
  TenantSubscriptionStatus,
} from '@/types/saas';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const guard = requireSuperAdmin(req);
  if (!guard.ok) return guard.response;
  return NextResponse.json({
    ok: true,
    tenants: getSaasPlatformSummary().tenants,
  });
}

export async function POST(req: NextRequest) {
  const guard = requireSuperAdmin(req);
  if (!guard.ok) return guard.response;

  let body: {
    name?: string;
    slug?: string;
    ownerName?: string;
    ownerEmail?: string;
    ownerPhone?: string;
    cpfCnpj?: string;
    customDomain?: string;
    panelDomain?: string;
    planId?: string;
    status?: TenantSubscriptionStatus;
    billingType?: AsaasBillingType;
    monthlyPriceOverride?: number;
    notes?: string;
    initialAdminPassword?: string;
    seedDemoCatalog?: boolean;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Payload inválido.' },
      { status: 400 },
    );
  }

  const created = createSaasTenant({
    name: String(body.name ?? ''),
    slug: String(body.slug ?? ''),
    ownerName: String(body.ownerName ?? ''),
    ownerEmail: String(body.ownerEmail ?? ''),
    ownerPhone: body.ownerPhone,
    cpfCnpj: body.cpfCnpj,
    customDomain: body.customDomain,
    panelDomain: body.panelDomain,
    planId: String(body.planId ?? ''),
    status: body.status,
    billingType: body.billingType,
    monthlyPriceOverride:
      typeof body.monthlyPriceOverride === 'number'
        ? body.monthlyPriceOverride
        : undefined,
    notes: body.notes,
  });

  if (!created.ok) {
    return NextResponse.json(
      { ok: false, error: created.error },
      { status: 400 },
    );
  }

  // Provision isolated delivery store for the new restaurant
  provisionTenantDeliveryStore({
    tenantSlug: created.tenant.slug,
    storeName: created.tenant.name,
    phone: created.tenant.ownerPhone,
    seedDemoCatalog: body.seedDemoCatalog !== false,
  });

  // Optionally provision initial restaurant admin account
  const initialPassword =
    typeof body.initialAdminPassword === 'string'
      ? body.initialAdminPassword.trim()
      : '';
  if (initialPassword.length >= 6) {
    provisionTenantInitialAdmin(created.tenant.slug, {
      name: created.tenant.ownerName,
      email: created.tenant.ownerEmail,
      password: initialPassword,
      phone: created.tenant.ownerPhone,
    });
  }

  return NextResponse.json(
    { ok: true, tenant: created.tenant },
    { status: 201 },
  );
}

export async function PATCH(req: NextRequest) {
  const guard = requireSuperAdmin(req);
  if (!guard.ok) return guard.response;

  let body: {
    id?: string;
    name?: string;
    ownerName?: string;
    ownerEmail?: string;
    ownerPhone?: string;
    cpfCnpj?: string;
    customDomain?: string;
    panelDomain?: string;
    planId?: string;
    status?: TenantSubscriptionStatus;
    monthlyPriceOverride?: number | null;
    notes?: string;
    billingType?: AsaasBillingType;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Payload inválido.' },
      { status: 400 },
    );
  }

  if (!body.id) {
    return NextResponse.json(
      { ok: false, error: 'Informe o ID do restaurante.' },
      { status: 400 },
    );
  }

  const updated = updateSaasTenant(body.id, {
    name: body.name,
    ownerName: body.ownerName,
    ownerEmail: body.ownerEmail,
    ownerPhone: body.ownerPhone,
    cpfCnpj: body.cpfCnpj,
    customDomain: body.customDomain,
    panelDomain: body.panelDomain,
    planId: body.planId,
    status: body.status,
    monthlyPriceOverride: body.monthlyPriceOverride,
    notes: body.notes,
    ...(body.billingType ? { asaas: { billingType: body.billingType } } : {}),
  });

  if (!updated.ok) {
    return NextResponse.json(
      { ok: false, error: updated.error },
      { status: 400 },
    );
  }

  return NextResponse.json({ ok: true, tenant: updated.tenant });
}

export async function DELETE(req: NextRequest) {
  const guard = requireSuperAdmin(req);
  if (!guard.ok) return guard.response;

  const tenantId = req.nextUrl.searchParams.get('id')?.trim() ?? '';
  if (!tenantId) {
    return NextResponse.json(
      { ok: false, error: 'Informe o ID do restaurante.' },
      { status: 400 },
    );
  }

  const result = deleteSaasTenant(tenantId);
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: 400 },
    );
  }

  return NextResponse.json({ ok: true });
}
