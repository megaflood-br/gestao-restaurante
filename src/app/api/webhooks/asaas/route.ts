import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  appendAsaasWebhookLog,
  getAsaasEnvConfig,
  getSaasStore,
  recordSaasInvoice,
  updateSaasTenant,
} from '@/lib/saas-store';
import type {
  AsaasBillingType,
  SaasInvoiceRecord,
  TenantSubscriptionStatus,
} from '@/types/saas';

export const dynamic = 'force-dynamic';

interface AsaasWebhookPayload {
  event?: string;
  payment?: {
    id?: string;
    customer?: string;
    subscription?: string;
    billingType?: string;
    value?: number;
    status?: string;
    dueDate?: string;
    paymentDate?: string;
    confirmedDate?: string;
    invoiceUrl?: string;
    bankSlipUrl?: string;
    description?: string;
    externalReference?: string;
  };
  subscription?: {
    id?: string;
    customer?: string;
    status?: string;
    nextDueDate?: string;
    externalReference?: string;
  };
}

function verifyWebhookToken(received: string, expected: string): boolean {
  const a = Buffer.from(received, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function mapInvoiceStatus(
  rawStatus?: string,
  event?: string,
): SaasInvoiceRecord['status'] {
  const s = (rawStatus ?? '').toUpperCase();
  if (s === 'RECEIVED' || s === 'RECEIVED_IN_CASH' || event === 'PAYMENT_RECEIVED') {
    return 'RECEIVED';
  }
  if (s === 'CONFIRMED' || event === 'PAYMENT_CONFIRMED') {
    return 'CONFIRMED';
  }
  if (s === 'OVERDUE' || event === 'PAYMENT_OVERDUE') {
    return 'OVERDUE';
  }
  if (s === 'REFUNDED' || s === 'REFUND_REQUESTED' || event === 'PAYMENT_REFUNDED') {
    return 'REFUNDED';
  }
  if (s === 'DELETED' || event === 'PAYMENT_DELETED') {
    return 'CANCELED';
  }
  return 'PENDING';
}

function mapBillingType(raw?: string): AsaasBillingType {
  if (raw === 'PIX' || raw === 'BOLETO' || raw === 'CREDIT_CARD') return raw;
  return 'UNDEFINED';
}

export async function POST(req: NextRequest) {
  const cfg = getAsaasEnvConfig();
  if (cfg.webhookTokenConfigured) {
    const receivedToken = (req.headers.get('asaas-access-token') ?? '').trim();
    if (!receivedToken || !verifyWebhookToken(receivedToken, cfg.webhookToken)) {
      return NextResponse.json(
        { ok: false, error: 'Token de webhook Asaas inválido.' },
        { status: 401 },
      );
    }
  }

  let body: AsaasWebhookPayload;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'JSON inválido.' },
      { status: 400 },
    );
  }

  const event = String(body.event ?? 'UNKNOWN').trim().toUpperCase();
  const payment = body.payment;
  const subscription = body.subscription;

  const store = getSaasStore();
  const extRef =
    payment?.externalReference || subscription?.externalReference || '';
  const subId = payment?.subscription || subscription?.id || '';
  const custId = payment?.customer || subscription?.customer || '';

  const tenant = store.tenants.find(
    (t) =>
      (extRef && t.id === extRef) ||
      (subId && t.asaas.subscriptionId === subId) ||
      (custId && t.asaas.customerId === custId),
  );

  if (!tenant) {
    appendAsaasWebhookLog({
      id: `wh-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      event,
      paymentId: payment?.id,
      subscriptionId: subId || undefined,
      summary: `Evento ${event} recebido sem restaurante correspondente (ref: ${extRef || subId || custId || 'N/A'}).`,
      receivedAt: new Date().toISOString(),
    });
    return NextResponse.json({ ok: true, matched: false });
  }

  const plan = store.plans.find((p) => p.id === tenant.planId);
  const nowIso = new Date().toISOString();

  let nextStatus: TenantSubscriptionStatus = tenant.status;
  let summary = `Evento ${event} processado para ${tenant.name}.`;

  if (
    event === 'PAYMENT_CONFIRMED' ||
    event === 'PAYMENT_RECEIVED' ||
    event === 'PAYMENT_RESTORED'
  ) {
    if (store.asaasSettings.autoReactivateOnPayment) {
      nextStatus = 'active';
    }
    summary = `Pagamento confirmado via Asaas para ${tenant.name}. Assinatura ativa.`;
  } else if (event === 'PAYMENT_OVERDUE') {
    nextStatus = store.asaasSettings.autoSuspendOverdue ? 'suspended' : 'overdue';
    summary = `Cobrança em atraso no Asaas para ${tenant.name}. Status atualizado para ${nextStatus}.`;
  } else if (
    event === 'SUBSCRIPTION_DELETED' ||
    event === 'SUBSCRIPTION_INACTIVATED'
  ) {
    nextStatus = 'canceled';
    summary = `Assinatura encerrada no Asaas para ${tenant.name}.`;
  } else if (event === 'PAYMENT_REFUNDED') {
    summary = `Pagamento estornado no Asaas para ${tenant.name}.`;
  }

  if (payment?.id) {
    recordSaasInvoice({
      id: `inv-${payment.id}`,
      tenantId: tenant.id,
      tenantName: tenant.name,
      planId: tenant.planId,
      planName: plan?.name ?? 'Plano Gastroo',
      asaasPaymentId: payment.id,
      asaasSubscriptionId: subId || tenant.asaas.subscriptionId,
      amount: Number(payment.value ?? plan?.priceMonthly ?? 0),
      billingType: mapBillingType(payment.billingType),
      status: mapInvoiceStatus(payment.status, event),
      dueDate: payment.dueDate ?? nowIso.slice(0, 10),
      paidAt:
        event === 'PAYMENT_CONFIRMED' || event === 'PAYMENT_RECEIVED'
          ? payment.paymentDate || payment.confirmedDate || nowIso
          : undefined,
      invoiceUrl: payment.invoiceUrl,
      bankSlipUrl: payment.bankSlipUrl,
      description:
        payment.description ||
        `${store.asaasSettings.billingDescriptionPrefix} — ${plan?.name ?? ''}`,
      createdAt: nowIso,
    });
  }

  updateSaasTenant(tenant.id, {
    status: nextStatus,
    asaas: {
      customerId: custId || tenant.asaas.customerId,
      subscriptionId: subId || tenant.asaas.subscriptionId,
      lastPaymentId: payment?.id || tenant.asaas.lastPaymentId,
      lastInvoiceUrl: payment?.invoiceUrl || tenant.asaas.lastInvoiceUrl,
      lastPaymentStatus: payment?.status || event,
      nextDueDate: subscription?.nextDueDate || payment?.dueDate || tenant.asaas.nextDueDate,
      lastSyncedAt: nowIso,
    },
  });

  appendAsaasWebhookLog({
    id: `wh-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    event,
    paymentId: payment?.id,
    subscriptionId: subId || undefined,
    tenantId: tenant.id,
    tenantName: tenant.name,
    summary,
    receivedAt: nowIso,
  });

  return NextResponse.json({
    ok: true,
    matched: true,
    tenantId: tenant.id,
    status: nextStatus,
  });
}
