import { NextRequest, NextResponse } from 'next/server';
import {
  cancelAsaasSubscription,
  createAsaasSubscription,
  fetchAsaasPaymentPixQrCode,
  fetchAsaasSubscriptionPayments,
  testAsaasConnection,
  upsertAsaasCustomer,
} from '@/lib/asaas-client';
import {
  appendAsaasWebhookLog,
  getAsaasEnvConfig,
  getSaasStore,
  getTenantById,
  recordSaasInvoice,
  requireSuperAdmin,
  updateAsaasBillingSettings,
  updateSaasTenant,
} from '@/lib/saas-store';
import type {
  AsaasBillingSettings,
  AsaasBillingType,
  SaasInvoiceRecord,
} from '@/types/saas';

export const dynamic = 'force-dynamic';

function mapPaymentStatus(raw?: string): SaasInvoiceRecord['status'] {
  const s = (raw ?? '').toUpperCase();
  if (s === 'RECEIVED' || s === 'RECEIVED_IN_CASH') return 'RECEIVED';
  if (s === 'CONFIRMED') return 'CONFIRMED';
  if (s === 'OVERDUE') return 'OVERDUE';
  if (s === 'REFUNDED' || s === 'REFUND_REQUESTED') return 'REFUNDED';
  if (s === 'DELETED') return 'CANCELED';
  return 'PENDING';
}

export async function POST(req: NextRequest) {
  const guard = requireSuperAdmin(req);
  if (!guard.ok) return guard.response;

  let body: {
    action?: string;
    tenantId?: string;
    billingType?: AsaasBillingType;
    nextDueDate?: string;
    settings?: Partial<AsaasBillingSettings>;
    simulateOutcome?: 'RECEIVED' | 'OVERDUE';
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Payload inválido.' },
      { status: 400 },
    );
  }

  const action = (body.action ?? '').trim();

  if (action === 'update_settings') {
    const updated = updateAsaasBillingSettings(body.settings ?? {});
    return NextResponse.json({ ok: true, asaasSettings: updated });
  }

  if (action === 'test_connection') {
    const cfg = getAsaasEnvConfig();
    if (!cfg.configured) {
      return NextResponse.json(
        {
          ok: false,
          configured: false,
          environment: cfg.environment,
          error:
            'ASAAS_API_KEY não configurada no servidor (.env.local). Defina a variável e reinicie o processo para ativar cobranças reais.',
        },
        { status: 400 },
      );
    }
    const result = await testAsaasConnection();
    if (!result.ok) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          environment: cfg.environment,
          error: result.error,
        },
        { status: 502 },
      );
    }
    return NextResponse.json({
      ok: true,
      configured: true,
      environment: cfg.environment,
      account: result.data,
    });
  }

  const tenantId = (body.tenantId ?? '').trim();
  const tenant = tenantId ? getTenantById(tenantId) : null;
  if (!tenant) {
    return NextResponse.json(
      { ok: false, error: 'Restaurante não encontrado.' },
      { status: 404 },
    );
  }

  const store = getSaasStore();
  const plan = store.plans.find((p) => p.id === tenant.planId);
  if (!plan) {
    return NextResponse.json(
      { ok: false, error: 'Pacote vinculado ao restaurante não encontrado.' },
      { status: 400 },
    );
  }

  const envCfg = getAsaasEnvConfig();

  if (action === 'sync_customer') {
    if (!envCfg.configured) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Configure ASAAS_API_KEY no servidor (.env.local) para sincronizar clientes com o Asaas.',
        },
        { status: 400 },
      );
    }
    const customerRes = await upsertAsaasCustomer(tenant);
    if (!customerRes.ok || !customerRes.data) {
      return NextResponse.json(
        { ok: false, error: customerRes.error ?? 'Erro ao cadastrar cliente no Asaas.' },
        { status: 502 },
      );
    }
    const updated = updateSaasTenant(tenant.id, {
      asaas: {
        customerId: customerRes.data.id,
        lastSyncedAt: new Date().toISOString(),
      },
    });
    return NextResponse.json({
      ok: true,
      customer: customerRes.data,
      tenant: updated.ok ? updated.tenant : tenant,
    });
  }

  if (action === 'create_subscription') {
    const billingType =
      body.billingType ??
      tenant.asaas.billingType ??
      store.asaasSettings.defaultBillingType;

    // Preview sandbox fallback when ASAAS_API_KEY is not yet set on server
    if (!envCfg.configured) {
      const nowIso = new Date().toISOString();
      const dueDate =
        body.nextDueDate ||
        new Date(Date.now() + Math.max(1, plan.trialDays || 3) * 86400000)
          .toISOString()
          .slice(0, 10);
      const amount =
        typeof tenant.monthlyPriceOverride === 'number'
          ? tenant.monthlyPriceOverride
          : plan.priceMonthly;
      const simCustomerId = tenant.asaas.customerId || `cus_preview_${tenant.slug}`;
      const simSubId = `sub_preview_${Date.now()}`;
      const simPayId = `pay_preview_${Date.now()}`;
      const invoiceUrl = `https://sandbox.asaas.com/i/${simPayId}`;

      recordSaasInvoice({
        id: `inv-${simPayId}`,
        tenantId: tenant.id,
        tenantName: tenant.name,
        planId: plan.id,
        planName: plan.name,
        asaasPaymentId: simPayId,
        asaasSubscriptionId: simSubId,
        amount,
        billingType,
        status: 'PENDING',
        dueDate,
        invoiceUrl,
        description: `[Prévia Local] ${store.asaasSettings.billingDescriptionPrefix} — ${plan.name}`,
        createdAt: nowIso,
      });

      const updated = updateSaasTenant(tenant.id, {
        asaas: {
          customerId: simCustomerId,
          subscriptionId: simSubId,
          billingType,
          nextDueDate: dueDate,
          lastPaymentId: simPayId,
          lastInvoiceUrl: invoiceUrl,
          lastPaymentStatus: 'PENDING',
          lastSyncedAt: nowIso,
        },
      });

      return NextResponse.json({
        ok: true,
        previewMode: true,
        message:
          'Assinatura criada em modo de prévia local (ASAAS_API_KEY não configurada no servidor). Ao configurar ASAAS_API_KEY no .env.local, as cobranças serão emitidas diretamente no Asaas.',
        tenant: updated.ok ? updated.tenant : tenant,
      });
    }

    // Real Asaas API flow
    let customerId = tenant.asaas.customerId;
    if (!customerId) {
      const custRes = await upsertAsaasCustomer(tenant);
      if (!custRes.ok || !custRes.data) {
        return NextResponse.json(
          {
            ok: false,
            error:
              custRes.error ??
              'Não foi possível criar o cliente no Asaas. Verifique CPF/CNPJ e e-mail.',
          },
          { status: 502 },
        );
      }
      customerId = custRes.data.id;
    }

    const subRes = await createAsaasSubscription({
      customerId,
      tenant,
      plan,
      settings: store.asaasSettings,
      billingType,
      nextDueDate: body.nextDueDate,
    });

    if (!subRes.ok || !subRes.data) {
      return NextResponse.json(
        { ok: false, error: subRes.error ?? 'Erro ao criar assinatura no Asaas.' },
        { status: 502 },
      );
    }

    const nowIso = new Date().toISOString();
    let latestPaymentId: string | undefined;
    let latestInvoiceUrl: string | undefined;
    let latestStatus: string | undefined = 'PENDING';

    // Immediately fetch first payment generated by Asaas to grab invoiceUrl & Pix payload
    const paymentsRes = await fetchAsaasSubscriptionPayments(subRes.data.id);
    if (paymentsRes.ok && paymentsRes.data?.data?.length) {
      const first = paymentsRes.data.data[0];
      latestPaymentId = first.id;
      latestInvoiceUrl = first.invoiceUrl;
      latestStatus = first.status;

      let pixPayload: string | undefined;
      if (first.billingType === 'PIX' || first.billingType === 'UNDEFINED') {
        const pixRes = await fetchAsaasPaymentPixQrCode(first.id);
        if (pixRes.ok && pixRes.data?.payload) {
          pixPayload = pixRes.data.payload;
        }
      }

      recordSaasInvoice({
        id: `inv-${first.id}`,
        tenantId: tenant.id,
        tenantName: tenant.name,
        planId: plan.id,
        planName: plan.name,
        asaasPaymentId: first.id,
        asaasSubscriptionId: subRes.data.id,
        amount: Number(first.value ?? subRes.data.value),
        billingType: first.billingType ?? billingType,
        status: mapPaymentStatus(first.status),
        dueDate: first.dueDate ?? subRes.data.nextDueDate,
        invoiceUrl: first.invoiceUrl,
        bankSlipUrl: first.bankSlipUrl,
        pixQrCodePayload: pixPayload,
        description:
          first.description ||
          `${store.asaasSettings.billingDescriptionPrefix} — ${plan.name}`,
        createdAt: nowIso,
      });
    }

    const updated = updateSaasTenant(tenant.id, {
      asaas: {
        customerId,
        subscriptionId: subRes.data.id,
        billingType: subRes.data.billingType,
        nextDueDate: subRes.data.nextDueDate,
        lastPaymentId: latestPaymentId,
        lastInvoiceUrl: latestInvoiceUrl,
        lastPaymentStatus: latestStatus,
        lastSyncedAt: nowIso,
      },
    });

    return NextResponse.json({
      ok: true,
      previewMode: false,
      subscription: subRes.data,
      tenant: updated.ok ? updated.tenant : tenant,
    });
  }

  if (action === 'sync_payments') {
    if (!tenant.asaas.subscriptionId) {
      return NextResponse.json(
        { ok: false, error: 'Este restaurante ainda não possui assinatura vinculada.' },
        { status: 400 },
      );
    }
    if (!envCfg.configured) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Configure ASAAS_API_KEY no servidor para sincronizar cobranças reais.',
        },
        { status: 400 },
      );
    }
    const paymentsRes = await fetchAsaasSubscriptionPayments(
      tenant.asaas.subscriptionId,
    );
    if (!paymentsRes.ok || !paymentsRes.data) {
      return NextResponse.json(
        { ok: false, error: paymentsRes.error ?? 'Erro ao buscar cobranças no Asaas.' },
        { status: 502 },
      );
    }

    const nowIso = new Date().toISOString();
    const payments = paymentsRes.data.data ?? [];
    for (const p of payments) {
      recordSaasInvoice({
        id: `inv-${p.id}`,
        tenantId: tenant.id,
        tenantName: tenant.name,
        planId: plan.id,
        planName: plan.name,
        asaasPaymentId: p.id,
        asaasSubscriptionId: tenant.asaas.subscriptionId,
        amount: Number(p.value ?? plan.priceMonthly),
        billingType: p.billingType ?? tenant.asaas.billingType,
        status: mapPaymentStatus(p.status),
        dueDate: p.dueDate,
        paidAt: p.paymentDate || p.confirmedDate,
        invoiceUrl: p.invoiceUrl,
        bankSlipUrl: p.bankSlipUrl,
        description:
          p.description ||
          `${store.asaasSettings.billingDescriptionPrefix} — ${plan.name}`,
        createdAt: nowIso,
      });
    }

    const newest = payments[0];
    const updated = updateSaasTenant(tenant.id, {
      asaas: {
        lastPaymentId: newest?.id ?? tenant.asaas.lastPaymentId,
        lastInvoiceUrl: newest?.invoiceUrl ?? tenant.asaas.lastInvoiceUrl,
        lastPaymentStatus: newest?.status ?? tenant.asaas.lastPaymentStatus,
        nextDueDate: newest?.dueDate ?? tenant.asaas.nextDueDate,
        lastSyncedAt: nowIso,
      },
    });

    return NextResponse.json({
      ok: true,
      syncedCount: payments.length,
      tenant: updated.ok ? updated.tenant : tenant,
    });
  }

  if (action === 'cancel_subscription') {
    if (
      envCfg.configured &&
      tenant.asaas.subscriptionId &&
      !tenant.asaas.subscriptionId.startsWith('sub_preview_')
    ) {
      const cancelRes = await cancelAsaasSubscription(tenant.asaas.subscriptionId);
      if (!cancelRes.ok) {
        return NextResponse.json(
          { ok: false, error: cancelRes.error ?? 'Erro ao cancelar assinatura no Asaas.' },
          { status: 502 },
        );
      }
    }

    const updated = updateSaasTenant(tenant.id, {
      status: 'canceled',
      asaas: {
        subscriptionId: undefined,
        lastPaymentStatus: 'CANCELED',
        lastSyncedAt: new Date().toISOString(),
      },
    });

    return NextResponse.json({
      ok: true,
      tenant: updated.ok ? updated.tenant : tenant,
    });
  }

  if (action === 'simulate_payment') {
    if (envCfg.configured) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'A simulação local só fica disponível enquanto ASAAS_API_KEY não está configurada. Com chave ativa, utilize o Sandbox ou Webhook real do Asaas.',
        },
        { status: 400 },
      );
    }
    const outcome = body.simulateOutcome === 'OVERDUE' ? 'OVERDUE' : 'RECEIVED';
    const nowIso = new Date().toISOString();
    const nextStatus =
      outcome === 'RECEIVED'
        ? 'active'
        : store.asaasSettings.autoSuspendOverdue
          ? 'suspended'
          : 'overdue';

    const existingInv = store.invoices.find((i) => i.tenantId === tenant.id);
    if (existingInv) {
      recordSaasInvoice({
        ...existingInv,
        status: outcome,
        paidAt: outcome === 'RECEIVED' ? nowIso : undefined,
      });
    }

    const updated = updateSaasTenant(tenant.id, {
      status: nextStatus,
      asaas: {
        lastPaymentStatus: outcome,
        lastSyncedAt: nowIso,
      },
    });

    appendAsaasWebhookLog({
      id: `wh-sim-${Date.now()}`,
      event: outcome === 'RECEIVED' ? 'PAYMENT_RECEIVED' : 'PAYMENT_OVERDUE',
      paymentId: tenant.asaas.lastPaymentId,
      subscriptionId: tenant.asaas.subscriptionId,
      tenantId: tenant.id,
      tenantName: tenant.name,
      summary: `[Simulação Prévia] ${outcome === 'RECEIVED' ? 'Pagamento confirmado' : 'Cobrança vencida'} para ${tenant.name}.`,
      receivedAt: nowIso,
    });

    return NextResponse.json({
      ok: true,
      tenant: updated.ok ? updated.tenant : tenant,
    });
  }

  return NextResponse.json(
    { ok: false, error: 'Ação Asaas não reconhecida.' },
    { status: 400 },
  );
}
