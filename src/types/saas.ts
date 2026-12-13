import type { DeliveryModuleId } from '@/types/delivery';

export type SaasBillingCycle = 'MONTHLY' | 'QUARTERLY' | 'SEMIANNUALLY' | 'YEARLY';

export type AsaasBillingType = 'UNDEFINED' | 'PIX' | 'BOLETO' | 'CREDIT_CARD';

export type TenantSubscriptionStatus =
  | 'trial'
  | 'active'
  | 'overdue'
  | 'suspended'
  | 'canceled';

export type AsaasEnvironment = 'sandbox' | 'production';

export interface PlatformBrandingConfig {
  platformName: string;
  tagline: string;
  logoImage?: string;
  primaryColor: string;
  secondaryColor: string;
  baseDomain?: string;
  supportEmail?: string;
  supportWhatsapp?: string;
  updatedAt: string;
}

export interface SaasPlanLimits {
  maxUsers: number | null;
  maxMenuItems: number | null;
  maxMonthlyOrders: number | null;
  whatsappAiEnabled: boolean;
  customDomainEnabled: boolean;
  multiPortalEnabled: boolean;
}

export interface SaasPlan {
  id: string;
  name: string;
  slug: string;
  audience: string;
  description: string;
  priceMonthly: number;
  priceYearly?: number;
  billingCycle: SaasBillingCycle;
  trialDays: number;
  highlighted?: boolean;
  active: boolean;
  allowedModules: DeliveryModuleId[];
  limits: SaasPlanLimits;
  highlights: string[];
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface TenantAsaasInfo {
  customerId?: string;
  subscriptionId?: string;
  billingType: AsaasBillingType;
  nextDueDate?: string;
  lastPaymentId?: string;
  lastInvoiceUrl?: string;
  lastPaymentStatus?: string;
  lastSyncedAt?: string;
}

export interface SaasTenant {
  id: string;
  slug: string;
  name: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string;
  cpfCnpj?: string;
  customDomain?: string;
  panelDomain?: string;
  planId: string;
  status: TenantSubscriptionStatus;
  trialEndsAt?: string;
  monthlyPriceOverride?: number;
  asaas: TenantAsaasInfo;
  notes?: string;
  isPrimary?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SaasInvoiceRecord {
  id: string;
  tenantId: string;
  tenantName: string;
  planId: string;
  planName: string;
  asaasPaymentId?: string;
  asaasSubscriptionId?: string;
  amount: number;
  billingType: AsaasBillingType;
  status: 'PENDING' | 'CONFIRMED' | 'RECEIVED' | 'OVERDUE' | 'REFUNDED' | 'CANCELED';
  dueDate: string;
  paidAt?: string;
  invoiceUrl?: string;
  bankSlipUrl?: string;
  pixQrCodePayload?: string;
  description: string;
  createdAt: string;
}

export interface AsaasWebhookEventLog {
  id: string;
  event: string;
  paymentId?: string;
  subscriptionId?: string;
  tenantId?: string;
  tenantName?: string;
  summary: string;
  receivedAt: string;
}

export interface AsaasBillingSettings {
  defaultBillingType: AsaasBillingType;
  gracePeriodDays: number;
  autoSuspendOverdue: boolean;
  autoReactivateOnPayment: boolean;
  finePercent: number;
  interestPercent: number;
  billingDescriptionPrefix: string;
}

export interface SaasPlatformPublicSummary {
  branding: PlatformBrandingConfig;
  plans: SaasPlan[];
  tenants: SaasTenant[];
  invoices: SaasInvoiceRecord[];
  webhookLogs: AsaasWebhookEventLog[];
  asaasSettings: AsaasBillingSettings;
  asaasEnvStatus: {
    configured: boolean;
    environment: AsaasEnvironment;
    webhookTokenConfigured: boolean;
    baseUrl: string;
  };
}

export interface TenantRuntimeContextInfo {
  tenantId: string;
  slug: string;
  name: string;
  status: TenantSubscriptionStatus;
  planId: string;
  planName: string;
  allowedModules: DeliveryModuleId[];
  limits: SaasPlanLimits;
  trialEndsAt?: string;
  lastInvoiceUrl?: string;
  nextDueDate?: string;
  isSuspended: boolean;
  customDomain?: string;
  panelDomain?: string;
}
