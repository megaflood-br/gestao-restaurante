import { getAsaasEnvConfig } from '@/lib/saas-store';
import type {
  AsaasBillingSettings,
  AsaasBillingType,
  SaasBillingCycle,
  SaasPlan,
  SaasTenant,
} from '@/types/saas';

export interface AsaasApiResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

export interface AsaasCommercialInfo {
  name?: string;
  companyName?: string;
  email?: string;
  cpfCnpj?: string;
  site?: string;
}

export interface AsaasCustomerResponse {
  id: string;
  name: string;
  email?: string;
  cpfCnpj?: string;
  mobilePhone?: string;
  externalReference?: string;
}

export interface AsaasSubscriptionResponse {
  id: string;
  customer: string;
  billingType: AsaasBillingType;
  value: number;
  nextDueDate: string;
  cycle: SaasBillingCycle;
  status: string;
  description?: string;
  externalReference?: string;
}

export interface AsaasPaymentResponse {
  id: string;
  subscription?: string;
  customer: string;
  billingType: AsaasBillingType;
  value: number;
  netValue?: number;
  status: string;
  dueDate: string;
  paymentDate?: string;
  confirmedDate?: string;
  invoiceUrl?: string;
  bankSlipUrl?: string;
  description?: string;
  externalReference?: string;
}

export interface AsaasPixQrCodeResponse {
  encodedImage?: string;
  payload?: string;
  expirationDate?: string;
}

function extractAsaasErrorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return fallback;
  const obj = payload as {
    errors?: Array<{ description?: string; code?: string }>;
    message?: string;
  };
  if (Array.isArray(obj.errors) && obj.errors.length > 0) {
    const descriptions = obj.errors
      .map((e) => e.description || e.code)
      .filter(Boolean);
    if (descriptions.length > 0) return descriptions.join(' | ');
  }
  if (typeof obj.message === 'string' && obj.message.trim()) {
    return obj.message.trim();
  }
  return fallback;
}

async function asaasRequest<T>(
  endpoint: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    body?: Record<string, unknown>;
  } = {},
): Promise<AsaasApiResult<T>> {
  const cfg = getAsaasEnvConfig();
  if (!cfg.configured) {
    return {
      ok: false,
      status: 503,
      error:
        'ASAAS_API_KEY não configurada nas variáveis de ambiente do servidor (.env.local).',
    };
  }

  const url = `${cfg.baseUrl}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(url, {
      method: options.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        access_token: cfg.apiKey,
        'User-Agent': 'Gastroo-SaaS-Platform/1.0',
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
      cache: 'no-store',
    });

    const rawText = await res.text();
    let parsed: unknown = undefined;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = { message: rawText.slice(0, 220) };
      }
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extractAsaasErrorMessage(
          parsed,
          `Asaas retornou HTTP ${res.status}.`,
        ),
      };
    }

    return {
      ok: true,
      status: res.status,
      data: parsed as T,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: 504,
      error: isAbort
        ? 'Tempo limite excedido ao comunicar com a API do Asaas.'
        : 'Falha de rede ao comunicar com a API do Asaas.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function testAsaasConnection(): Promise<
  AsaasApiResult<AsaasCommercialInfo>
> {
  return asaasRequest<AsaasCommercialInfo>('/myAccount/commercialInfo', {
    method: 'GET',
  });
}

export async function upsertAsaasCustomer(
  tenant: SaasTenant,
): Promise<AsaasApiResult<AsaasCustomerResponse>> {
  const digitsPhone = tenant.ownerPhone.replace(/\D/g, '');
  const cpfCnpj = (tenant.cpfCnpj ?? '').replace(/\D/g, '');

  const payload: Record<string, unknown> = {
    name: `${tenant.name} (${tenant.ownerName})`.slice(0, 100),
    email: tenant.ownerEmail,
    externalReference: tenant.id,
    notificationDisabled: false,
  };
  if (cpfCnpj.length === 11 || cpfCnpj.length === 14) {
    payload.cpfCnpj = cpfCnpj;
  }
  if (digitsPhone.length >= 10) {
    payload.mobilePhone = digitsPhone.slice(-11);
  }

  if (tenant.asaas.customerId) {
    const updated = await asaasRequest<AsaasCustomerResponse>(
      `/customers/${encodeURIComponent(tenant.asaas.customerId)}`,
      { method: 'PUT', body: payload },
    );
    if (updated.ok) return updated;
  }

  // Try locating existing customer by externalReference first
  const lookup = await asaasRequest<{ data?: AsaasCustomerResponse[] }>(
    `/customers?externalReference=${encodeURIComponent(tenant.id)}`,
    { method: 'GET' },
  );
  if (lookup.ok && lookup.data?.data && lookup.data.data.length > 0) {
    const existing = lookup.data.data[0];
    return { ok: true, status: 200, data: existing };
  }

  return asaasRequest<AsaasCustomerResponse>('/customers', {
    method: 'POST',
    body: payload,
  });
}

export async function createAsaasSubscription(input: {
  customerId: string;
  tenant: SaasTenant;
  plan: SaasPlan;
  settings: AsaasBillingSettings;
  billingType?: AsaasBillingType;
  nextDueDate?: string;
}): Promise<AsaasApiResult<AsaasSubscriptionResponse>> {
  const amount =
    typeof input.tenant.monthlyPriceOverride === 'number'
      ? input.tenant.monthlyPriceOverride
      : input.plan.priceMonthly;

  const billingType =
    input.billingType ??
    input.tenant.asaas.billingType ??
    input.settings.defaultBillingType;

  const dueDate =
    input.nextDueDate ||
    (() => {
      const baseDays =
        input.tenant.status === 'trial' && input.plan.trialDays > 0
          ? input.plan.trialDays
          : 3;
      const d = new Date(Date.now() + baseDays * 86400000);
      return d.toISOString().slice(0, 10);
    })();

  const body: Record<string, unknown> = {
    customer: input.customerId,
    billingType,
    value: Number(Math.max(5, amount).toFixed(2)),
    nextDueDate: dueDate,
    cycle: input.plan.billingCycle || 'MONTHLY',
    description: `${input.settings.billingDescriptionPrefix} — ${input.plan.name} (${input.tenant.name})`.slice(
      0,
      250,
    ),
    externalReference: input.tenant.id,
  };

  if (input.settings.finePercent > 0) {
    body.fine = { value: input.settings.finePercent, type: 'PERCENTAGE' };
  }
  if (input.settings.interestPercent > 0) {
    body.interest = { value: input.settings.interestPercent };
  }

  return asaasRequest<AsaasSubscriptionResponse>('/subscriptions', {
    method: 'POST',
    body,
  });
}

export async function cancelAsaasSubscription(
  subscriptionId: string,
): Promise<AsaasApiResult<{ deleted: boolean; id: string }>> {
  return asaasRequest<{ deleted: boolean; id: string }>(
    `/subscriptions/${encodeURIComponent(subscriptionId)}`,
    { method: 'DELETE' },
  );
}

export async function fetchAsaasSubscriptionPayments(
  subscriptionId: string,
): Promise<AsaasApiResult<{ data: AsaasPaymentResponse[] }>> {
  return asaasRequest<{ data: AsaasPaymentResponse[] }>(
    `/subscriptions/${encodeURIComponent(subscriptionId)}/payments?limit=20`,
    { method: 'GET' },
  );
}

export async function fetchAsaasPaymentPixQrCode(
  paymentId: string,
): Promise<AsaasApiResult<AsaasPixQrCodeResponse>> {
  return asaasRequest<AsaasPixQrCodeResponse>(
    `/payments/${encodeURIComponent(paymentId)}/pixQrCode`,
    { method: 'GET' },
  );
}
