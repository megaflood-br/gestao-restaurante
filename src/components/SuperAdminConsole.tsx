'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Globe,
  Layers,
  LayoutDashboard,
  Link2,
  Lock,
  LogOut,
  Menu,
  Moon,
  Palette,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { LandingSeoAdminPanel } from '@/components/LandingSeoAdminPanel';
import { usePlatformBranding } from '@/components/PlatformBrandingProvider';
import { BRAND_COLOR_PRESETS, sanitizeHexColor } from '@/lib/brand-theme';
import { readAndCompressImage } from '@/lib/image-upload';
import {
  ALL_DELIVERY_MODULES,
  MODULE_GROUPS_FOR_PERMISSIONS,
  MODULE_LABELS,
} from '@/lib/rbac';
import type { DeliveryModuleId } from '@/types/delivery';
import type {
  AsaasBillingSettings,
  AsaasBillingType,
  LandingPageConfig,
  PlatformBrandingConfig,
  SaasBillingCycle,
  SaasLeadStatus,
  SaasPlatformPublicSummary,
  SaasPlan,
  SaasTenant,
  TenantSubscriptionStatus,
} from '@/types/saas';

type SuperAdminTab =
  | 'overview'
  | 'tenants'
  | 'plans'
  | 'billing'
  | 'branding'
  | 'landing';

interface SuperAdminUser {
  id: string;
  name: string;
  email: string;
  isEnvSuperAdmin?: boolean;
}

interface TenantUsageItem {
  ordersCount: number;
  menuItemsCount: number;
  usersCount: number;
  customersCount: number;
}

interface OverviewPayload extends SaasPlatformPublicSummary {
  ok: boolean;
  tenantUsage: Record<string, TenantUsageItem>;
}

const SUPER_TOKEN_STORAGE_KEY = 'gastroo_super_admin_token';

function formatBrl(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value || 0);
}

function formatDateBr(iso?: string): string {
  if (!iso) return '—';
  const clean = iso.length === 10 ? `${iso}T12:00:00` : iso;
  const d = new Date(clean);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('pt-BR');
}

function slugifyText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

const STATUS_META: Record<
  TenantSubscriptionStatus,
  { label: string; dotClass: string; textClass: string }
> = {
  active: {
    label: 'Ativo',
    dotClass: 'bg-emerald-500',
    textClass: 'text-emerald-700 dark:text-emerald-400',
  },
  trial: {
    label: 'Em Teste',
    dotClass: 'bg-sky-500',
    textClass: 'text-sky-700 dark:text-sky-400',
  },
  overdue: {
    label: 'Em Atraso',
    dotClass: 'bg-amber-500',
    textClass: 'text-amber-700 dark:text-amber-400',
  },
  suspended: {
    label: 'Suspenso',
    dotClass: 'bg-rose-500',
    textClass: 'text-rose-700 dark:text-rose-400',
  },
  canceled: {
    label: 'Cancelado',
    dotClass: 'bg-slate-400',
    textClass: 'text-slate-600 dark:text-slate-400',
  },
};

const BILLING_TYPE_LABELS: Record<AsaasBillingType, string> = {
  UNDEFINED: 'Cliente escolhe (Pix / Boleto / Cartão)',
  PIX: 'PIX',
  BOLETO: 'Boleto Bancário',
  CREDIT_CARD: 'Cartão de Crédito',
};

const CYCLE_LABELS: Record<SaasBillingCycle, string> = {
  MONTHLY: 'Mensal',
  QUARTERLY: 'Trimestral',
  SEMIANNUALLY: 'Semestral',
  YEARLY: 'Anual',
};

function getStoredSuperToken(): string | null {
  try {
    return window.sessionStorage.getItem(SUPER_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function setStoredSuperToken(token: string | null): void {
  try {
    if (token) {
      window.sessionStorage.setItem(SUPER_TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(SUPER_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

async function superFetch(
  input: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  const token = getStoredSuperToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  return fetch(input, {
    ...init,
    headers,
    credentials: 'include',
    cache: 'no-store',
  });
}

export function SuperAdminConsole() {
  const { branding, applyBranding } = usePlatformBranding();

  // Auth state
  const [authLoading, setAuthLoading] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [setupRequired, setSetupRequired] = useState(false);
  const [superUser, setSuperUser] = useState<SuperAdminUser | null>(null);
  const [authName, setAuthName] = useState('Admin Geral');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Shell UI state
  const [activeTab, setActiveTab] = useState<SuperAdminTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [notice, setNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Data state
  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  // Tenants filters & modal
  const [tenantSearch, setTenantSearch] = useState('');
  const [tenantStatusFilter, setTenantStatusFilter] = useState<
    TenantSubscriptionStatus | 'all'
  >('all');
  const [tenantModalOpen, setTenantModalOpen] = useState(false);
  const [editingTenant, setEditingTenant] = useState<SaasTenant | null>(null);
  const [tenantForm, setTenantForm] = useState({
    name: '',
    slug: '',
    ownerName: '',
    ownerEmail: '',
    ownerPhone: '',
    cpfCnpj: '',
    customDomain: '',
    panelDomain: '',
    planId: '',
    status: 'trial' as TenantSubscriptionStatus,
    billingType: 'UNDEFINED' as AsaasBillingType,
    monthlyPriceOverride: '',
    notes: '',
    initialAdminPassword: '',
    seedDemoCatalog: true,
  });
  const [confirmDeleteTenantId, setConfirmDeleteTenantId] = useState<
    string | null
  >(null);

  // Plans modal
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<SaasPlan | null>(null);
  const [planForm, setPlanForm] = useState({
    name: '',
    slug: '',
    audience: '',
    description: '',
    priceMonthly: '149',
    priceYearly: '',
    billingCycle: 'MONTHLY' as SaasBillingCycle,
    trialDays: '7',
    highlighted: false,
    active: true,
    sortOrder: '1',
    allowedModules: [...ALL_DELIVERY_MODULES] as DeliveryModuleId[],
    maxUsers: '',
    maxMenuItems: '',
    maxMonthlyOrders: '',
    whatsappAiEnabled: true,
    customDomainEnabled: true,
    multiPortalEnabled: true,
    highlightsText: '',
  });
  const [confirmDeletePlanId, setConfirmDeletePlanId] = useState<string | null>(
    null,
  );

  // Billing / Asaas settings state
  const [asaasForm, setAsaasForm] = useState<AsaasBillingSettings>({
    defaultBillingType: 'UNDEFINED',
    gracePeriodDays: 5,
    autoSuspendOverdue: true,
    autoReactivateOnPayment: true,
    finePercent: 2,
    interestPercent: 1,
    billingDescriptionPrefix: 'Assinatura Gastroo',
  });
  const [asaasTestResult, setAsaasTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // Branding editor state
  const [brandForm, setBrandForm] = useState<PlatformBrandingConfig>(branding);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const faviconInputRef = useRef<HTMLInputElement | null>(null);

  const showNotice = useCallback((type: 'success' | 'error', text: string) => {
    setNotice({ type, text });
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5500);
    return () => clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    setDarkMode(document.documentElement.classList.contains('dark'));
  }, []);

  const toggleDarkMode = () => {
    const next = !darkMode;
    setDarkMode(next);
    document.documentElement.classList.toggle('dark', next);
    try {
      localStorage.setItem('vertice-theme', next ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  };

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      showNotice('error', 'Não foi possível copiar para a área de transferência.');
    }
  };

  const loadOverview = useCallback(async () => {
    setLoadingData(true);
    try {
      const res = await superFetch('/api/saas/overview');
      if (res.status === 401) {
        setAuthenticated(false);
        setSuperUser(null);
        return;
      }
      const data = (await res.json()) as OverviewPayload & { error?: string };
      if (!res.ok || !data.ok) {
        showNotice('error', data.error || 'Erro ao carregar painel Gastroo.');
        return;
      }
      setOverview(data);
      setAsaasForm(data.asaasSettings);
      setBrandForm(data.branding);
      applyBranding(data.branding);
    } catch {
      showNotice('error', 'Erro de conexão ao carregar dados do SaaS.');
    } finally {
      setLoadingData(false);
    }
  }, [applyBranding, showNotice]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await superFetch('/api/saas/auth');
        const data = (await res.json()) as {
          authenticated?: boolean;
          setupRequired?: boolean;
          user?: SuperAdminUser;
          token?: string;
          branding?: PlatformBrandingConfig;
        };
        if (!active) return;
        if (data.branding) {
          applyBranding(data.branding);
          setBrandForm(data.branding);
        }
        setSetupRequired(Boolean(data.setupRequired));
        if (data.authenticated && data.user) {
          if (data.token) setStoredSuperToken(data.token);
          setAuthenticated(true);
          setSuperUser(data.user);
        } else {
          setAuthenticated(false);
        }
      } catch {
        if (active) setAuthenticated(false);
      } finally {
        if (active) setAuthLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [applyBranding]);

  useEffect(() => {
    if (authenticated) {
      void loadOverview();
    }
  }, [authenticated, loadOverview]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      const res = await superFetch('/api/saas/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          setupRequired
            ? {
                action: 'setup',
                name: authName,
                email: authEmail,
                password: authPassword,
              }
            : {
                action: 'login',
                identifier: authEmail,
                password: authPassword,
              },
        ),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        user?: SuperAdminUser;
        token?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.user) {
        setAuthError(data.error || 'Não foi possível autenticar.');
        return;
      }
      if (data.token) setStoredSuperToken(data.token);
      setSuperUser(data.user);
      setAuthenticated(true);
      setSetupRequired(false);
      setAuthPassword('');
    } catch {
      setAuthError('Falha de comunicação com o servidor.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogout = async () => {
    await superFetch('/api/saas/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'logout' }),
    }).catch(() => {});
    setStoredSuperToken(null);
    setAuthenticated(false);
    setSuperUser(null);
    setOverview(null);
  };

  // Metrics
  const metrics = useMemo(() => {
    if (!overview) {
      return {
        mrr: 0,
        activeCount: 0,
        trialCount: 0,
        riskCount: 0,
        asaasLinkedCount: 0,
      };
    }
    const planMap = new Map(overview.plans.map((p) => [p.id, p]));
    let mrr = 0;
    let activeCount = 0;
    let trialCount = 0;
    let riskCount = 0;
    let asaasLinkedCount = 0;

    for (const t of overview.tenants) {
      const plan = planMap.get(t.planId);
      const price =
        typeof t.monthlyPriceOverride === 'number'
          ? t.monthlyPriceOverride
          : plan?.priceMonthly ?? 0;

      if (t.status === 'active') {
        activeCount += 1;
        if (!t.isPrimary) mrr += price;
      } else if (t.status === 'trial') {
        trialCount += 1;
      } else if (t.status === 'overdue' || t.status === 'suspended') {
        riskCount += 1;
      }
      if (t.asaas.subscriptionId) {
        asaasLinkedCount += 1;
      }
    }
    return { mrr, activeCount, trialCount, riskCount, asaasLinkedCount };
  }, [overview]);

  const planMap = useMemo(() => {
    return new Map((overview?.plans ?? []).map((p) => [p.id, p]));
  }, [overview]);

  const filteredTenants = useMemo(() => {
    const list = overview?.tenants ?? [];
    const q = tenantSearch.trim().toLowerCase();
    return list.filter((t) => {
      if (tenantStatusFilter !== 'all' && t.status !== tenantStatusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q) ||
        t.ownerName.toLowerCase().includes(q) ||
        t.ownerEmail.toLowerCase().includes(q) ||
        (t.customDomain ?? '').toLowerCase().includes(q)
      );
    });
  }, [overview, tenantSearch, tenantStatusFilter]);

  // Tenant CRUD handlers
  const openNewTenantModal = () => {
    const defaultPlanId =
      overview?.plans.find((p) => p.highlighted)?.id ??
      overview?.plans[0]?.id ??
      '';
    setEditingTenant(null);
    setTenantForm({
      name: '',
      slug: '',
      ownerName: '',
      ownerEmail: '',
      ownerPhone: '',
      cpfCnpj: '',
      customDomain: '',
      panelDomain: '',
      planId: defaultPlanId,
      status: 'trial',
      billingType: overview?.asaasSettings.defaultBillingType ?? 'UNDEFINED',
      monthlyPriceOverride: '',
      notes: '',
      initialAdminPassword: '',
      seedDemoCatalog: true,
    });
    setTenantModalOpen(true);
  };

  const openEditTenantModal = (tenant: SaasTenant) => {
    setEditingTenant(tenant);
    setTenantForm({
      name: tenant.name,
      slug: tenant.slug,
      ownerName: tenant.ownerName,
      ownerEmail: tenant.ownerEmail,
      ownerPhone: tenant.ownerPhone,
      cpfCnpj: tenant.cpfCnpj ?? '',
      customDomain: tenant.customDomain ?? '',
      panelDomain: tenant.panelDomain ?? '',
      planId: tenant.planId,
      status: tenant.status,
      billingType: tenant.asaas.billingType ?? 'UNDEFINED',
      monthlyPriceOverride:
        typeof tenant.monthlyPriceOverride === 'number'
          ? String(tenant.monthlyPriceOverride)
          : '',
      notes: tenant.notes ?? '',
      initialAdminPassword: '',
      seedDemoCatalog: false,
    });
    setTenantModalOpen(true);
  };

  const saveTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyActionId('save-tenant');
    try {
      const overrideNum = tenantForm.monthlyPriceOverride.trim()
        ? Number(tenantForm.monthlyPriceOverride.replace(',', '.'))
        : null;
      const payload = editingTenant
        ? {
            id: editingTenant.id,
            name: tenantForm.name,
            ownerName: tenantForm.ownerName,
            ownerEmail: tenantForm.ownerEmail,
            ownerPhone: tenantForm.ownerPhone,
            cpfCnpj: tenantForm.cpfCnpj,
            customDomain: tenantForm.customDomain,
            panelDomain: tenantForm.panelDomain,
            planId: tenantForm.planId,
            status: tenantForm.status,
            billingType: tenantForm.billingType,
            monthlyPriceOverride:
              overrideNum !== null && Number.isFinite(overrideNum)
                ? overrideNum
                : null,
            notes: tenantForm.notes,
          }
        : {
            name: tenantForm.name,
            slug: tenantForm.slug || slugifyText(tenantForm.name),
            ownerName: tenantForm.ownerName,
            ownerEmail: tenantForm.ownerEmail,
            ownerPhone: tenantForm.ownerPhone,
            cpfCnpj: tenantForm.cpfCnpj,
            customDomain: tenantForm.customDomain,
            panelDomain: tenantForm.panelDomain,
            planId: tenantForm.planId,
            status: tenantForm.status,
            billingType: tenantForm.billingType,
            monthlyPriceOverride:
              overrideNum !== null && Number.isFinite(overrideNum)
                ? overrideNum
                : undefined,
            notes: tenantForm.notes,
            initialAdminPassword: tenantForm.initialAdminPassword,
            seedDemoCatalog: tenantForm.seedDemoCatalog,
          };

      const res = await superFetch('/api/saas/tenants', {
        method: editingTenant ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        showNotice('error', data.error || 'Erro ao salvar restaurante.');
        return;
      }
      setTenantModalOpen(false);
      showNotice(
        'success',
        editingTenant
          ? 'Restaurante atualizado com sucesso.'
          : 'Restaurante criado e ambiente isolado provisionado!',
      );
      await loadOverview();
    } finally {
      setBusyActionId(null);
    }
  };

  const quickToggleTenantStatus = async (tenant: SaasTenant) => {
    const nextStatus: TenantSubscriptionStatus =
      tenant.status === 'suspended' ? 'active' : 'suspended';
    setBusyActionId(`status-${tenant.id}`);
    try {
      const res = await superFetch('/api/saas/tenants', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: tenant.id, status: nextStatus }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        showNotice('error', data.error || 'Erro ao atualizar status.');
        return;
      }
      showNotice(
        'success',
        nextStatus === 'suspended'
          ? `Acesso de ${tenant.name} suspenso.`
          : `Acesso de ${tenant.name} reativado.`,
      );
      await loadOverview();
    } finally {
      setBusyActionId(null);
    }
  };

  const deleteTenant = async (tenantId: string) => {
    setBusyActionId(`del-${tenantId}`);
    try {
      const res = await superFetch(
        `/api/saas/tenants?id=${encodeURIComponent(tenantId)}`,
        { method: 'DELETE' },
      );
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        showNotice('error', data.error || 'Não foi possível excluir.');
        return;
      }
      setConfirmDeleteTenantId(null);
      showNotice('success', 'Restaurante removido da plataforma.');
      await loadOverview();
    } finally {
      setBusyActionId(null);
    }
  };

  // Plan CRUD handlers
  const openNewPlanModal = () => {
    setEditingPlan(null);
    setPlanForm({
      name: '',
      slug: '',
      audience: '',
      description: '',
      priceMonthly: '149',
      priceYearly: '',
      billingCycle: 'MONTHLY',
      trialDays: '7',
      highlighted: false,
      active: true,
      sortOrder: String((overview?.plans.length ?? 0) + 1),
      allowedModules: [
        'pedidos',
        'comandas',
        'cardapio',
        'promocoes',
        'vitrine',
        'clientes',
        'usuarios',
        'configuracoes',
      ],
      maxUsers: '5',
      maxMenuItems: '100',
      maxMonthlyOrders: '1000',
      whatsappAiEnabled: true,
      customDomainEnabled: false,
      multiPortalEnabled: true,
      highlightsText:
        'Gestor de pedidos + Comandas 80mm\nCardápio online próprio\nAtendimento WhatsApp integrado',
    });
    setPlanModalOpen(true);
  };

  const openEditPlanModal = (plan: SaasPlan) => {
    setEditingPlan(plan);
    setPlanForm({
      name: plan.name,
      slug: plan.slug,
      audience: plan.audience,
      description: plan.description,
      priceMonthly: String(plan.priceMonthly),
      priceYearly: plan.priceYearly ? String(plan.priceYearly) : '',
      billingCycle: plan.billingCycle,
      trialDays: String(plan.trialDays),
      highlighted: Boolean(plan.highlighted),
      active: plan.active,
      sortOrder: String(plan.sortOrder),
      allowedModules: [...plan.allowedModules],
      maxUsers: plan.limits.maxUsers === null ? '' : String(plan.limits.maxUsers),
      maxMenuItems:
        plan.limits.maxMenuItems === null ? '' : String(plan.limits.maxMenuItems),
      maxMonthlyOrders:
        plan.limits.maxMonthlyOrders === null
          ? ''
          : String(plan.limits.maxMonthlyOrders),
      whatsappAiEnabled: plan.limits.whatsappAiEnabled,
      customDomainEnabled: plan.limits.customDomainEnabled,
      multiPortalEnabled: plan.limits.multiPortalEnabled,
      highlightsText: plan.highlights.join('\n'),
    });
    setPlanModalOpen(true);
  };

  const togglePlanModule = (modId: DeliveryModuleId) => {
    if (modId === 'configuracoes') return; // always required
    setPlanForm((prev) => {
      const exists = prev.allowedModules.includes(modId);
      return {
        ...prev,
        allowedModules: exists
          ? prev.allowedModules.filter((m) => m !== modId)
          : [...prev.allowedModules, modId],
      };
    });
  };

  const savePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyActionId('save-plan');
    try {
      const parseLimit = (val: string) => {
        const t = val.trim();
        if (!t) return null;
        const n = Number(t);
        return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
      };

      const payload = {
        ...(editingPlan ? { id: editingPlan.id } : {}),
        name: planForm.name,
        slug: planForm.slug || slugifyText(planForm.name),
        audience: planForm.audience,
        description: planForm.description,
        priceMonthly: Number(planForm.priceMonthly.replace(',', '.')) || 0,
        priceYearly: planForm.priceYearly.trim()
          ? Number(planForm.priceYearly.replace(',', '.')) || undefined
          : undefined,
        billingCycle: planForm.billingCycle,
        trialDays: Number(planForm.trialDays) || 0,
        highlighted: planForm.highlighted,
        active: planForm.active,
        sortOrder: Number(planForm.sortOrder) || 1,
        allowedModules: planForm.allowedModules,
        limits: {
          maxUsers: parseLimit(planForm.maxUsers),
          maxMenuItems: parseLimit(planForm.maxMenuItems),
          maxMonthlyOrders: parseLimit(planForm.maxMonthlyOrders),
          whatsappAiEnabled: planForm.whatsappAiEnabled,
          customDomainEnabled: planForm.customDomainEnabled,
          multiPortalEnabled: planForm.multiPortalEnabled,
        },
        highlights: planForm.highlightsText
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean),
      };

      const res = await superFetch('/api/saas/plans', {
        method: editingPlan ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        showNotice('error', data.error || 'Erro ao salvar pacote.');
        return;
      }
      setPlanModalOpen(false);
      showNotice(
        'success',
        editingPlan
          ? 'Pacote atualizado com sucesso.'
          : 'Novo pacote criado na plataforma.',
      );
      await loadOverview();
    } finally {
      setBusyActionId(null);
    }
  };

  const deletePlan = async (planId: string) => {
    setBusyActionId(`del-plan-${planId}`);
    try {
      const res = await superFetch(
        `/api/saas/plans?id=${encodeURIComponent(planId)}`,
        { method: 'DELETE' },
      );
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        showNotice('error', data.error || 'Não foi possível excluir o pacote.');
        return;
      }
      setConfirmDeletePlanId(null);
      showNotice('success', 'Pacote removido.');
      await loadOverview();
    } finally {
      setBusyActionId(null);
    }
  };

  // Asaas actions
  const runAsaasAction = async (
    action: string,
    payload: Record<string, unknown> = {},
    busyKey?: string,
  ) => {
    setBusyActionId(busyKey ?? action);
    try {
      const res = await superFetch('/api/saas/asaas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...payload }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        message?: string;
        account?: { name?: string; companyName?: string; email?: string };
        syncedCount?: number;
      };

      if (action === 'test_connection') {
        if (res.ok && data.ok) {
          const accName =
            data.account?.companyName ||
            data.account?.name ||
            data.account?.email ||
            'Conta conectada';
          setAsaasTestResult({
            ok: true,
            message: `Conexão Asaas validada com sucesso (${accName}).`,
          });
          showNotice('success', `Asaas conectado: ${accName}.`);
        } else {
          setAsaasTestResult({
            ok: false,
            message: data.error || 'Falha ao validar conexão com o Asaas.',
          });
          showNotice('error', data.error || 'Falha ao testar conexão Asaas.');
        }
        return;
      }

      if (!res.ok || !data.ok) {
        showNotice('error', data.error || 'Erro ao executar ação no Asaas.');
        return;
      }

      if (action === 'update_settings') {
        showNotice('success', 'Regras de cobrança Asaas salvas.');
      } else if (action === 'create_subscription') {
        showNotice(
          'success',
          data.message || 'Assinatura recorrente criada no Asaas!',
        );
      } else if (action === 'sync_payments') {
        showNotice(
          'success',
          `${data.syncedCount ?? 0} cobrança(s) sincronizada(s) do Asaas.`,
        );
      } else if (action === 'cancel_subscription') {
        showNotice('success', 'Assinatura cancelada.');
      } else if (action === 'simulate_payment') {
        showNotice('success', 'Evento de pagamento simulado aplicado.');
      }
      await loadOverview();
    } finally {
      setBusyActionId(null);
    }
  };

  // Branding actions
  const handleLogoFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await readAndCompressImage(file, {
        maxWidth: 480,
        maxHeight: 480,
        quality: 0.9,
      });
      setBrandForm((prev) => ({ ...prev, logoImage: compressed }));
    } catch {
      showNotice('error', 'Não foi possível processar a imagem selecionada.');
    } finally {
      e.target.value = '';
    }
  };

  const handleFaviconFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const lowerName = file.name.toLowerCase();
      if (
        file.type === 'image/x-icon' ||
        file.type === 'image/vnd.microsoft.icon' ||
        file.type === 'image/svg+xml' ||
        lowerName.endsWith('.ico') ||
        lowerName.endsWith('.svg')
      ) {
        if (file.size > 350_000) {
          showNotice('error', 'Favicon ICO/SVG deve ter no máximo 350 KB.');
          return;
        }
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ''));
          reader.onerror = () => reject(new Error('Falha ao ler arquivo.'));
          reader.readAsDataURL(file);
        });
        setBrandForm((prev) => ({ ...prev, faviconImage: dataUrl }));
      } else {
        const compressed = await readAndCompressImage(file, {
          maxWidth: 128,
          maxHeight: 128,
          quality: 0.92,
        });
        setBrandForm((prev) => ({ ...prev, faviconImage: compressed }));
      }
    } catch {
      showNotice('error', 'Não foi possível processar o arquivo de favicon.');
    } finally {
      e.target.value = '';
    }
  };

  const saveBranding = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyActionId('save-branding');
    try {
      const res = await superFetch('/api/saas/branding', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(brandForm),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        branding?: PlatformBrandingConfig;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.branding) {
        showNotice('error', data.error || 'Erro ao salvar identidade visual.');
        return;
      }
      applyBranding(data.branding);
      setBrandForm(data.branding);
      showNotice(
        'success',
        'Logo, favicon e cores da plataforma salvos e aplicados em tempo real!',
      );
      await loadOverview();
    } finally {
      setBusyActionId(null);
    }
  };

  const saveLandingConfig = async (nextLanding: LandingPageConfig) => {
    setBusyActionId('save-landing');
    try {
      const res = await superFetch('/api/saas/landing', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextLanding),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        showNotice('error', data.error || 'Erro ao salvar Landing Page e SEO.');
        return;
      }
      showNotice(
        'success',
        'Landing Page e configurações de SEO Google publicadas com sucesso!',
      );
      await loadOverview();
    } finally {
      setBusyActionId(null);
    }
  };

  const updateLeadStatus = async (leadId: string, status: SaasLeadStatus) => {
    setBusyActionId(`lead-${leadId}`);
    try {
      const res = await superFetch('/api/saas/leads', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: leadId, status }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        showNotice('error', data.error || 'Erro ao atualizar status do lead.');
        return;
      }
      await loadOverview();
    } finally {
      setBusyActionId(null);
    }
  };

  const deleteLead = async (leadId: string) => {
    setBusyActionId(`lead-${leadId}`);
    try {
      const res = await superFetch(
        `/api/saas/leads?id=${encodeURIComponent(leadId)}`,
        { method: 'DELETE' },
      );
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        showNotice('error', data.error || 'Não foi possível excluir o lead.');
        return;
      }
      showNotice('success', 'Lead removido.');
      await loadOverview();
    } finally {
      setBusyActionId(null);
    }
  };

  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/webhooks/asaas`
      : '/api/webhooks/asaas';

  // --- Loading / Auth Gate ---
  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f7f7f9] dark:bg-[#0c0d11]">
        <div className="flex items-center gap-3 text-sm text-slate-600 dark:text-slate-300">
          <RefreshCw className="w-4 h-4 animate-spin text-brand-600" />
          Carregando console {branding.platformName}...
        </div>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="min-h-screen bg-[#f7f7f9] dark:bg-[#0c0d11] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl p-6 sm:p-8">
          <div className="flex items-center gap-3 mb-6">
            {branding.logoImage ? (
              <img
                src={branding.logoImage}
                alt={branding.platformName}
                className="w-11 h-11 rounded-lg object-contain bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 p-1"
              />
            ) : (
              <div className="w-11 h-11 rounded-lg bg-brand-600 text-white font-bold text-lg flex items-center justify-center">
                {(branding.platformName || 'G').slice(0, 1).toUpperCase()}
              </div>
            )}
            <div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">
                {branding.platformName} — Admin Geral
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {setupRequired
                  ? 'Crie a conta master para gerenciar restaurantes, pacotes e Asaas'
                  : 'Gestão multi-restaurantes, assinaturas e marca'}
              </p>
            </div>
          </div>

          <form onSubmit={handleAuthSubmit} className="space-y-4">
            {setupRequired && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Seu nome
                </label>
                <input
                  type="text"
                  required
                  value={authName}
                  onChange={(e) => setAuthName(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
                  placeholder="Administrador Geral"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                E-mail do Administrador Geral
              </label>
              <input
                type="email"
                required
                autoComplete="username"
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
                placeholder="master@gastroo.com.br"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Senha
              </label>
              <input
                type="password"
                required
                minLength={6}
                autoComplete={setupRequired ? 'new-password' : 'current-password'}
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
                placeholder="••••••••"
              />
            </div>

            {authError && (
              <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-xs text-rose-700 dark:text-rose-300">
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={authSubmitting}
              className="w-full py-2.5 px-4 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
            >
              <Lock className="w-4 h-4" />
              {authSubmitting
                ? 'Validando...'
                : setupRequired
                  ? `Ativar Admin Geral ${branding.platformName}`
                  : 'Entrar no Admin Geral'}
            </button>
          </form>

          <div className="mt-6 pt-4 border-t border-slate-100 dark:border-white/5 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <Link
              href="/"
              className="hover:text-brand-600 dark:hover:text-brand-400 transition-colors"
            >
              ← Voltar ao painel do restaurante
            </Link>
            <button
              type="button"
              onClick={toggleDarkMode}
              className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-white/5"
              title="Alternar tema"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const navItems: Array<{
    id: SuperAdminTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string;
  }> = [
    { id: 'overview', label: 'Visão Geral', icon: LayoutDashboard },
    {
      id: 'tenants',
      label: 'Restaurantes',
      icon: Building2,
      badge: overview ? String(overview.tenants.length) : undefined,
    },
    {
      id: 'plans',
      label: 'Pacotes & Benefícios',
      icon: Layers,
      badge: overview ? String(overview.plans.length) : undefined,
    },
    {
      id: 'billing',
      label: 'Assinaturas & Asaas',
      icon: CreditCard,
    },
    { id: 'branding', label: 'Marca, Favicon & Cores', icon: Palette },
    {
      id: 'landing',
      label: 'Landing & SEO Google',
      icon: Globe,
      badge:
        overview && overview.leads.filter((l) => l.status === 'new').length > 0
          ? String(overview.leads.filter((l) => l.status === 'new').length)
          : undefined,
    },
  ];

  const activeNavMeta = navItems.find((i) => i.id === activeTab) ?? navItems[0];

  return (
    <div className="min-h-screen bg-[#f7f7f9] dark:bg-[#0c0d11] text-slate-900 dark:text-slate-100 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* 256px Fixed Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen w-64 shrink-0 bg-white dark:bg-[#111217] border-r border-slate-200 dark:border-white/10 flex flex-col transition-transform duration-200 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-16 px-5 border-b border-slate-200 dark:border-white/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {branding.logoImage ? (
              <img
                src={branding.logoImage}
                alt={branding.platformName}
                className="w-8 h-8 rounded-lg object-contain bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 p-0.5 shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-lg bg-brand-600 text-white font-bold text-sm flex items-center justify-center shrink-0">
                {(branding.platformName || 'G').slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {branding.platformName}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Admin Geral Multi-Tenant
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Plataforma SaaS
          </div>
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-brand-50 dark:bg-brand-600/15 text-brand-700 dark:text-brand-300'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isActive ? 'text-brand-600 dark:text-brand-400' : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge && (
                  <span className="font-mono-tabular text-xs text-slate-500 dark:text-slate-400">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-white/10 space-y-2">
          <Link
            href="/landing"
            target="_blank"
            className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors"
          >
            <span>Ver Landing Page (/landing)</span>
            <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
          </Link>
          <Link
            href="/"
            className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors"
          >
            <span>Abrir Restaurante Principal</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
          </Link>
          <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                {superUser?.name}
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                {superUser?.email}
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              title="Sair"
              className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Breadcrumb Header */}
        <header className="sticky top-0 z-30 h-16 bg-white/95 dark:bg-[#111217]/95 backdrop-blur border-b border-slate-200 dark:border-white/10 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 dark:text-slate-500 hidden sm:inline">
                {branding.platformName}
              </span>
              <span className="text-slate-300 dark:text-slate-600 hidden sm:inline">
                /
              </span>
              <h1 className="font-semibold text-slate-900 dark:text-white truncate">
                {activeNavMeta.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadOverview()}
              disabled={loadingData}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5 flex items-center gap-1.5"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`}
              />
              <span className="hidden sm:inline">Atualizar</span>
            </button>
            <button
              type="button"
              onClick={toggleDarkMode}
              className="p-2 rounded-lg border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5"
              title="Alternar tema"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            {activeTab === 'tenants' && (
              <button
                type="button"
                onClick={openNewTenantModal}
                className="px-3.5 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Novo Restaurante</span>
              </button>
            )}
            {activeTab === 'plans' && (
              <button
                type="button"
                onClick={openNewPlanModal}
                className="px-3.5 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Novo Pacote</span>
              </button>
            )}
          </div>
        </header>

        {/* Inline Toast Banner */}
        {notice && (
          <div className="px-4 sm:px-6 pt-4">
            <div
              className={`px-4 py-3 rounded-lg border text-sm flex items-center justify-between gap-3 ${
                notice.type === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/20 text-emerald-800 dark:text-emerald-200'
                  : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/20 text-rose-800 dark:text-rose-200'
              }`}
            >
              <span className="flex items-center gap-2">
                {notice.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                )}
                <span>{notice.text}</span>
              </span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="opacity-70 hover:opacity-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Active Tab Content */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto space-y-6">
          {/* ================= OVERVIEW TAB ================= */}
          {activeTab === 'overview' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl p-5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    MRR Estimado (Assinaturas Ativas)
                  </div>
                  <div className="mt-2 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                    {formatBrl(metrics.mrr)}
                  </div>
                  <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                    {overview?.asaasEnvStatus.configured
                      ? `Asaas ${overview.asaasEnvStatus.environment === 'production' ? 'Produção' : 'Sandbox'} ativo`
                      : 'Asaas em modo prévia (defina ASAAS_API_KEY)'}
                  </div>
                </div>

                <div className="bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl p-5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Restaurantes Cadastrados
                  </div>
                  <div className="mt-2 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                    {overview?.tenants.length ?? 0}
                  </div>
                  <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                    {metrics.activeCount} ativos · {metrics.trialCount} em teste
                  </div>
                </div>

                <div className="bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl p-5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Assinaturas Vinculadas no Asaas
                  </div>
                  <div className="mt-2 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                    {metrics.asaasLinkedCount}
                  </div>
                  <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                    {overview?.invoices.length ?? 0} fatura(s) registradas
                  </div>
                </div>

                <div className="bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl p-5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Inadimplentes / Suspensos
                  </div>
                  <div className="mt-2 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                    {metrics.riskCount}
                  </div>
                  <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                    Bloqueio automático:{' '}
                    {overview?.asaasSettings.autoSuspendOverdue ? 'Ligado' : 'Desligado'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Recent Tenants */}
                <div className="lg:col-span-7 bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Restaurantes na Plataforma
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Ambientes isolados com painel e cardápio próprios
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('tenants');
                        openNewTenantModal();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Novo
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-white/5">
                    {(overview?.tenants ?? []).slice(0, 6).map((t) => {
                      const plan = planMap.get(t.planId);
                      const usage = overview?.tenantUsage?.[t.id];
                      const statusInfo = STATUS_META[t.status];
                      const panelHref = t.isPrimary ? '/' : `/t/${t.slug}`;
                      return (
                        <div
                          key={t.id}
                          className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-white/[0.02]"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                                {t.name}
                              </span>
                              {t.isPrimary && (
                                <span className="text-[10px] font-semibold uppercase tracking-wider text-brand-700 dark:text-brand-300">
                                  Principal
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular truncate">
                              {panelHref} · {plan?.name ?? 'Sem pacote'} ·{' '}
                              {usage?.ordersCount ?? 0} pedidos
                            </div>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span
                              className={`inline-flex items-center gap-1.5 text-xs font-medium ${statusInfo.textClass}`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${statusInfo.dotClass}`}
                              />
                              {statusInfo.label}
                            </span>
                            <Link
                              href={panelHref}
                              className="p-1.5 rounded-md border border-slate-200 dark:border-white/10 text-slate-500 hover:text-brand-600"
                              title="Abrir painel do restaurante"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </Link>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Plans & Quick Config */}
                <div className="lg:col-span-5 space-y-6">
                  <div className="bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl p-5">
                    <div className="flex items-center justify-between mb-4">
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Pacotes Ativos
                      </h2>
                      <button
                        type="button"
                        onClick={() => setActiveTab('plans')}
                        className="text-xs font-medium text-brand-600 hover:underline"
                      >
                        Gerenciar pacotes →
                      </button>
                    </div>
                    <div className="space-y-3">
                      {(overview?.plans ?? []).map((p) => {
                        const count = (overview?.tenants ?? []).filter(
                          (t) => t.planId === p.id,
                        ).length;
                        return (
                          <div
                            key={p.id}
                            className="p-3 rounded-lg border border-slate-200 dark:border-white/10 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                                {p.name}
                              </div>
                              <div className="text-xs text-slate-500 dark:text-slate-400">
                                {p.allowedModules.length} módulos · {count}{' '}
                                restaurante(s)
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="text-sm font-bold font-mono-tabular text-slate-900 dark:text-white">
                                {formatBrl(p.priceMonthly)}
                              </div>
                              <div className="text-[11px] text-slate-400">
                                /{CYCLE_LABELS[p.billingCycle].toLowerCase()}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl p-5">
                    <div className="flex items-center justify-between mb-2">
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Identidade White-Label
                      </h2>
                      <button
                        type="button"
                        onClick={() => setActiveTab('branding')}
                        className="text-xs font-medium text-brand-600 hover:underline"
                      >
                        Personalizar →
                      </button>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
                      Logo e cores principais aplicadas globalmente em todo o{' '}
                      {branding.platformName}.
                    </p>
                    <div className="flex items-center gap-3">
                      <div
                        className="w-8 h-8 rounded-lg border border-black/10"
                        style={{ backgroundColor: branding.primaryColor }}
                        title="Cor primária"
                      />
                      <div
                        className="w-8 h-8 rounded-lg border border-black/10"
                        style={{ backgroundColor: branding.secondaryColor }}
                        title="Cor secundária"
                      />
                      <div className="text-xs font-mono-tabular text-slate-600 dark:text-slate-300">
                        {branding.primaryColor} · {branding.secondaryColor}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* ================= TENANTS TAB ================= */}
          {activeTab === 'tenants' && (
            <div className="bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl overflow-hidden">
              <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={tenantSearch}
                    onChange={(e) => setTenantSearch(e.target.value)}
                    placeholder="Buscar por restaurante, slug, responsável ou domínio..."
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0c0d11] focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                  />
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {(
                    [
                      ['all', 'Todos'],
                      ['active', 'Ativos'],
                      ['trial', 'Em Teste'],
                      ['overdue', 'Em Atraso'],
                      ['suspended', 'Suspensos'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setTenantStatusFilter(val)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        tenantStatusFilter === val
                          ? 'bg-brand-600 text-white border-brand-600'
                          : 'border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-white/10 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-white/[0.02]">
                      <th className="py-3 px-4">Restaurante & Endereços</th>
                      <th className="py-3 px-4">Pacote & Valor</th>
                      <th className="py-3 px-4">Uso</th>
                      <th className="py-3 px-4">Status & Asaas</th>
                      <th className="py-3 px-4 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5 text-sm">
                    {filteredTenants.map((tenant) => {
                      const plan = planMap.get(tenant.planId);
                      const usage = overview?.tenantUsage?.[tenant.id];
                      const statusInfo = STATUS_META[tenant.status];
                      const panelPath = tenant.isPrimary
                        ? '/'
                        : `/t/${tenant.slug}`;
                      const menuPath = tenant.isPrimary
                        ? '/cardapio'
                        : `/t/${tenant.slug}/cardapio`;
                      const effectivePrice =
                        typeof tenant.monthlyPriceOverride === 'number'
                          ? tenant.monthlyPriceOverride
                          : plan?.priceMonthly ?? 0;

                      return (
                        <tr
                          key={tenant.id}
                          className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02]"
                        >
                          <td className="py-3.5 px-4 align-top">
                            <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                              <span>{tenant.name}</span>
                              {tenant.isPrimary && (
                                <span className="text-[10px] font-bold uppercase tracking-wider text-brand-600">
                                  Principal
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              {tenant.ownerName} · {tenant.ownerEmail}
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs">
                              <Link
                                href={panelPath}
                                className="text-brand-600 hover:underline font-mono-tabular inline-flex items-center gap-1"
                              >
                                Painel ({panelPath})
                                <ExternalLink className="w-3 h-3" />
                              </Link>
                              <Link
                                href={menuPath}
                                className="text-slate-600 dark:text-slate-300 hover:text-brand-600 font-mono-tabular inline-flex items-center gap-1"
                              >
                                Cardápio ({menuPath})
                                <ExternalLink className="w-3 h-3" />
                              </Link>
                            </div>
                            {(tenant.customDomain || tenant.panelDomain) && (
                              <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500 font-mono-tabular">
                                <Globe className="w-3 h-3 text-slate-400" />
                                <span>
                                  {[tenant.customDomain, tenant.panelDomain]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </span>
                              </div>
                            )}
                          </td>

                          <td className="py-3.5 px-4 align-top">
                            <div className="font-medium text-slate-900 dark:text-white">
                              {plan?.name ?? 'Sem pacote'}
                            </div>
                            <div className="text-xs font-mono-tabular text-slate-600 dark:text-slate-300">
                              {formatBrl(effectivePrice)}/mês
                            </div>
                            <div className="text-[11px] text-slate-400 mt-0.5">
                              {plan?.allowedModules.length ?? 0} módulos liberados
                            </div>
                          </td>

                          <td className="py-3.5 px-4 align-top text-xs font-mono-tabular text-slate-600 dark:text-slate-300">
                            <div>{usage?.ordersCount ?? 0} pedidos</div>
                            <div>{usage?.menuItemsCount ?? 0} itens</div>
                            <div>{usage?.usersCount ?? 0} usuários</div>
                          </td>

                          <td className="py-3.5 px-4 align-top">
                            <div
                              className={`inline-flex items-center gap-1.5 text-xs font-semibold ${statusInfo.textClass}`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${statusInfo.dotClass}`}
                              />
                              {statusInfo.label}
                            </div>
                            {tenant.asaas.subscriptionId ? (
                              <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 space-y-0.5">
                                <div className="font-mono-tabular">
                                  Asaas: {tenant.asaas.subscriptionId.slice(0, 18)}
                                </div>
                                {tenant.asaas.nextDueDate && (
                                  <div>
                                    Próx. venc.:{' '}
                                    {formatDateBr(tenant.asaas.nextDueDate)}
                                  </div>
                                )}
                                {tenant.asaas.lastInvoiceUrl && (
                                  <div className="flex items-center gap-2 pt-0.5">
                                    <a
                                      href={tenant.asaas.lastInvoiceUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="text-brand-600 hover:underline inline-flex items-center gap-1"
                                    >
                                      Fatura <ExternalLink className="w-3 h-3" />
                                    </a>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void copyText(
                                          `inv-${tenant.id}`,
                                          tenant.asaas.lastInvoiceUrl!,
                                        )
                                      }
                                      className="text-slate-500 hover:text-slate-800 dark:hover:text-white inline-flex items-center gap-0.5"
                                    >
                                      {copiedId === `inv-${tenant.id}` ? (
                                        <Check className="w-3 h-3 text-emerald-500" />
                                      ) : (
                                        <Copy className="w-3 h-3" />
                                      )}
                                      Copiar
                                    </button>
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div className="mt-1 text-[11px] text-slate-400">
                                Sem assinatura Asaas
                              </div>
                            )}
                          </td>

                          <td className="py-3.5 px-4 align-top text-right">
                            <div className="flex items-center justify-end gap-1.5 flex-wrap">
                              {!tenant.asaas.subscriptionId ? (
                                <button
                                  type="button"
                                  disabled={busyActionId === `sub-${tenant.id}`}
                                  onClick={() =>
                                    void runAsaasAction(
                                      'create_subscription',
                                      { tenantId: tenant.id },
                                      `sub-${tenant.id}`,
                                    )
                                  }
                                  className="px-2.5 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-medium disabled:opacity-60"
                                >
                                  {busyActionId === `sub-${tenant.id}`
                                    ? 'Gerando...'
                                    : 'Gerar Asaas'}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busyActionId === `sync-${tenant.id}`}
                                  onClick={() =>
                                    void runAsaasAction(
                                      overview?.asaasEnvStatus.configured
                                        ? 'sync_payments'
                                        : 'simulate_payment',
                                      {
                                        tenantId: tenant.id,
                                        simulateOutcome: 'RECEIVED',
                                      },
                                      `sync-${tenant.id}`,
                                    )
                                  }
                                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5"
                                >
                                  {overview?.asaasEnvStatus.configured
                                    ? 'Sincronizar'
                                    : 'Simular Pago'}
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => openEditTenantModal(tenant)}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5"
                              >
                                Editar
                              </button>

                              {!tenant.isPrimary && (
                                <>
                                  <button
                                    type="button"
                                    disabled={
                                      busyActionId === `status-${tenant.id}`
                                    }
                                    onClick={() =>
                                      void quickToggleTenantStatus(tenant)
                                    }
                                    title={
                                      tenant.status === 'suspended'
                                        ? 'Reativar acesso'
                                        : 'Suspender acesso'
                                    }
                                    className="p-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-slate-500 hover:text-amber-600"
                                  >
                                    {tenant.status === 'suspended' ? (
                                      <PlayCircle className="w-4 h-4 text-emerald-600" />
                                    ) : (
                                      <PauseCircle className="w-4 h-4" />
                                    )}
                                  </button>

                                  {confirmDeleteTenantId === tenant.id ? (
                                    <button
                                      type="button"
                                      disabled={
                                        busyActionId === `del-${tenant.id}`
                                      }
                                      onClick={() => void deleteTenant(tenant.id)}
                                      className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold"
                                    >
                                      Confirmar
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setConfirmDeleteTenantId(tenant.id)
                                      }
                                      title="Excluir restaurante"
                                      className="p-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-slate-400 hover:text-rose-600"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredTenants.length === 0 && (
                      <tr>
                        <td
                          colSpan={5}
                          className="py-10 text-center text-sm text-slate-500"
                        >
                          Nenhum restaurante encontrado com os filtros atuais.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ================= PLANS TAB ================= */}
          {activeTab === 'plans' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Pacotes e Benefícios de Revenda
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Defina preços, períodos de teste, limites e quais módulos cada
                    restaurante poderá acessar no {branding.platformName}.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openNewPlanModal}
                  className="px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 self-start"
                >
                  <Plus className="w-4 h-4" />
                  Criar Novo Pacote
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                {(overview?.plans ?? []).map((plan) => {
                  const tenantCount = (overview?.tenants ?? []).filter(
                    (t) => t.planId === plan.id,
                  ).length;
                  return (
                    <div
                      key={plan.id}
                      className={`bg-white dark:bg-[#14151a] rounded-xl border p-5 flex flex-col justify-between ${
                        plan.highlighted
                          ? 'border-brand-600 ring-1 ring-brand-600/20'
                          : 'border-slate-200 dark:border-white/10'
                      }`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                                {plan.name}
                              </h3>
                              {plan.highlighted && (
                                <span className="text-[10px] font-bold uppercase tracking-wider text-brand-600">
                                  Destaque
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                              {plan.audience || 'Pacote personalizado'}
                            </p>
                          </div>
                          <span className="text-xs font-mono-tabular text-slate-500">
                            {tenantCount} loja(s)
                          </span>
                        </div>

                        <div className="mt-4 pb-4 border-b border-slate-100 dark:border-white/5 flex items-baseline gap-1.5">
                          <span className="text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                            {formatBrl(plan.priceMonthly)}
                          </span>
                          <span className="text-xs text-slate-500">
                            /{CYCLE_LABELS[plan.billingCycle].toLowerCase()}
                          </span>
                          {plan.trialDays > 0 && (
                            <span className="ml-auto text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                              {plan.trialDays} dias grátis
                            </span>
                          )}
                        </div>

                        <p className="mt-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                          {plan.description}
                        </p>

                        <div className="mt-4 grid grid-cols-3 gap-2 text-center bg-slate-50 dark:bg-white/[0.03] rounded-lg p-2.5 border border-slate-200/70 dark:border-white/5">
                          <div>
                            <div className="text-[10px] uppercase text-slate-400">
                              Usuários
                            </div>
                            <div className="text-xs font-semibold font-mono-tabular text-slate-800 dark:text-slate-200">
                              {plan.limits.maxUsers ?? 'Ilimitado'}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] uppercase text-slate-400">
                              Pratos
                            </div>
                            <div className="text-xs font-semibold font-mono-tabular text-slate-800 dark:text-slate-200">
                              {plan.limits.maxMenuItems ?? 'Ilimitado'}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] uppercase text-slate-400">
                              Módulos
                            </div>
                            <div className="text-xs font-semibold font-mono-tabular text-slate-800 dark:text-slate-200">
                              {plan.allowedModules.length}/{ALL_DELIVERY_MODULES.length}
                            </div>
                          </div>
                        </div>

                        <ul className="mt-4 space-y-1.5">
                          {plan.highlights.map((h, idx) => (
                            <li
                              key={idx}
                              className="text-xs text-slate-600 dark:text-slate-300 flex items-start gap-2"
                            >
                              <Check className="w-3.5 h-3.5 text-brand-600 shrink-0 mt-0.5" />
                              <span>{h}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div className="mt-5 pt-4 border-t border-slate-100 dark:border-white/5 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => openEditPlanModal(plan)}
                          className="flex-1 py-2 px-3 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5"
                        >
                          Editar Pacote & Módulos
                        </button>
                        {confirmDeletePlanId === plan.id ? (
                          <button
                            type="button"
                            disabled={busyActionId === `del-plan-${plan.id}`}
                            onClick={() => void deletePlan(plan.id)}
                            className="py-2 px-3 rounded-lg bg-rose-600 text-white text-xs font-semibold"
                          >
                            Confirmar
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeletePlanId(plan.id)}
                            className="p-2 rounded-lg border border-slate-200 dark:border-white/10 text-slate-400 hover:text-rose-600"
                            title="Excluir pacote"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ================= BILLING / ASAAS TAB ================= */}
          {activeTab === 'billing' && (
            <div className="space-y-6">
              {/* Connection Status + Env Instructions */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl p-5 space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-brand-600" />
                        Integração Asaas v3 (Assinaturas Recorrentes)
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        A chave da API Asaas é lida exclusivamente das variáveis
                        de ambiente do servidor (.env.local) por segurança.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busyActionId === 'test_connection'}
                      onClick={() =>
                        void runAsaasAction('test_connection', {}, 'test_connection')
                      }
                      className="px-3.5 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold shrink-0 disabled:opacity-60"
                    >
                      {busyActionId === 'test_connection'
                        ? 'Testando...'
                        : 'Testar Conexão'}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/5">
                      <div className="text-slate-400">Chave ASAAS_API_KEY</div>
                      <div
                        className={`mt-1 font-semibold ${
                          overview?.asaasEnvStatus.configured
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {overview?.asaasEnvStatus.configured
                          ? 'Configurada no servidor'
                          : 'Modo Prévia Local'}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/5">
                      <div className="text-slate-400">Ambiente</div>
                      <div className="mt-1 font-semibold font-mono-tabular uppercase">
                        {overview?.asaasEnvStatus.environment ?? 'sandbox'}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/5">
                      <div className="text-slate-400">Token do Webhook</div>
                      <div
                        className={`mt-1 font-semibold ${
                          overview?.asaasEnvStatus.webhookTokenConfigured
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-500'
                        }`}
                      >
                        {overview?.asaasEnvStatus.webhookTokenConfigured
                          ? 'Protegido (validado)'
                          : 'Opcional (recomendado)'}
                      </div>
                    </div>
                  </div>

                  {asaasTestResult && (
                    <div
                      className={`p-3 rounded-lg text-xs border ${
                        asaasTestResult.ok
                          ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/20 text-emerald-800 dark:text-emerald-200'
                          : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/20 text-rose-800 dark:text-rose-200'
                      }`}
                    >
                      {asaasTestResult.message}
                    </div>
                  )}

                  <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#0c0d11] border border-slate-200 dark:border-white/10 space-y-2">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                      <Link2 className="w-3.5 h-3.5 text-brand-600" />
                      URL do Webhook para cadastrar no painel Asaas
                    </div>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 text-xs font-mono-tabular px-2.5 py-1.5 rounded bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 truncate">
                        {webhookUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => void copyText('webhook-url', webhookUrl)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-medium hover:bg-white dark:hover:bg-white/5 flex items-center gap-1"
                      >
                        {copiedId === 'webhook-url' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        Copiar
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Configure no seu <code className="font-mono">.env.local</code>:{' '}
                      <code className="font-mono">ASAAS_API_KEY</code>,{' '}
                      <code className="font-mono">ASAAS_ENVIRONMENT=production</code>{' '}
                      (ou <code className="font-mono">sandbox</code>) e{' '}
                      <code className="font-mono">ASAAS_WEBHOOK_TOKEN</code>.
                    </p>
                  </div>
                </div>

                {/* Billing Policy Form */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runAsaasAction(
                      'update_settings',
                      { settings: asaasForm },
                      'save-asaas-settings',
                    );
                  }}
                  className="lg:col-span-5 bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl p-5 space-y-3.5"
                >
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Regras de Cobrança Automática
                  </h2>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Forma de pagamento padrão
                    </label>
                    <select
                      value={asaasForm.defaultBillingType}
                      onChange={(e) =>
                        setAsaasForm((prev) => ({
                          ...prev,
                          defaultBillingType: e.target.value as AsaasBillingType,
                        }))
                      }
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                    >
                      {Object.entries(BILLING_TYPE_LABELS).map(([k, lbl]) => (
                        <option key={k} value={k}>
                          {lbl}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 mb-1">
                        Carência (dias)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={30}
                        value={asaasForm.gracePeriodDays}
                        onChange={(e) =>
                          setAsaasForm((prev) => ({
                            ...prev,
                            gracePeriodDays: Number(e.target.value) || 0,
                          }))
                        }
                        className="w-full px-2.5 py-1.5 text-sm font-mono-tabular rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 mb-1">
                        Multa (%)
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min={0}
                        max={10}
                        value={asaasForm.finePercent}
                        onChange={(e) =>
                          setAsaasForm((prev) => ({
                            ...prev,
                            finePercent: Number(e.target.value) || 0,
                          }))
                        }
                        className="w-full px-2.5 py-1.5 text-sm font-mono-tabular rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 mb-1">
                        Juros/mês (%)
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min={0}
                        max={10}
                        value={asaasForm.interestPercent}
                        onChange={(e) =>
                          setAsaasForm((prev) => ({
                            ...prev,
                            interestPercent: Number(e.target.value) || 0,
                          }))
                        }
                        className="w-full px-2.5 py-1.5 text-sm font-mono-tabular rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Prefixo na fatura do cliente
                    </label>
                    <input
                      type="text"
                      value={asaasForm.billingDescriptionPrefix}
                      onChange={(e) =>
                        setAsaasForm((prev) => ({
                          ...prev,
                          billingDescriptionPrefix: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                    />
                  </div>

                  <div className="space-y-2 pt-1">
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={asaasForm.autoSuspendOverdue}
                        onChange={(e) =>
                          setAsaasForm((prev) => ({
                            ...prev,
                            autoSuspendOverdue: e.target.checked,
                          }))
                        }
                        className="rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                      />
                      Suspender acesso automaticamente em caso de atraso
                    </label>
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={asaasForm.autoReactivateOnPayment}
                        onChange={(e) =>
                          setAsaasForm((prev) => ({
                            ...prev,
                            autoReactivateOnPayment: e.target.checked,
                          }))
                        }
                        className="rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                      />
                      Reativar restaurante automaticamente ao confirmar pagamento
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={busyActionId === 'save-asaas-settings'}
                    className="w-full py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold disabled:opacity-60"
                  >
                    Salvar Regras Asaas
                  </button>
                </form>
              </div>

              {/* Invoices Table */}
              <div className="bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Faturas & Cobranças de Assinatura
                  </h2>
                  <span className="text-xs font-mono-tabular text-slate-500">
                    {overview?.invoices.length ?? 0} registro(s)
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-white/10 text-[11px] font-semibold uppercase tracking-wider text-slate-500 bg-slate-50/60 dark:bg-white/[0.02]">
                        <th className="py-2.5 px-4">Restaurante</th>
                        <th className="py-2.5 px-4">Pacote</th>
                        <th className="py-2.5 px-4">Valor</th>
                        <th className="py-2.5 px-4">Vencimento</th>
                        <th className="py-2.5 px-4">Status</th>
                        <th className="py-2.5 px-4 text-right">Fatura</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {(overview?.invoices ?? []).map((inv) => (
                        <tr key={inv.id}>
                          <td className="py-3 px-4 font-medium text-slate-900 dark:text-white">
                            {inv.tenantName}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                            {inv.planName}
                          </td>
                          <td className="py-3 px-4 font-mono-tabular font-semibold">
                            {formatBrl(inv.amount)}
                          </td>
                          <td className="py-3 px-4 font-mono-tabular text-xs text-slate-500">
                            {formatDateBr(inv.dueDate)}
                          </td>
                          <td className="py-3 px-4 text-xs font-semibold">
                            <span
                              className={
                                inv.status === 'RECEIVED' ||
                                inv.status === 'CONFIRMED'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : inv.status === 'OVERDUE'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-amber-600 dark:text-amber-400'
                              }
                            >
                              {inv.status}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right text-xs">
                            <div className="inline-flex items-center gap-2">
                              {inv.invoiceUrl && (
                                <a
                                  href={inv.invoiceUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-brand-600 hover:underline inline-flex items-center gap-1"
                                >
                                  Abrir <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                              {inv.pixQrCodePayload && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void copyText(
                                      `pix-${inv.id}`,
                                      inv.pixQrCodePayload!,
                                    )
                                  }
                                  className="text-slate-600 dark:text-slate-300 hover:text-brand-600"
                                >
                                  {copiedId === `pix-${inv.id}`
                                    ? 'Pix copiado!'
                                    : 'Copiar Pix'}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                      {(overview?.invoices.length ?? 0) === 0 && (
                        <tr>
                          <td
                            colSpan={6}
                            className="py-8 text-center text-xs text-slate-500"
                          >
                            Nenhuma fatura gerada ainda. Clique em &ldquo;Gerar
                            Asaas&rdquo; em qualquer restaurante na aba Restaurantes.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Webhook Logs */}
              <div className="bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Eventos Recentes do Webhook Asaas
                  </h2>
                  <span className="text-xs font-mono-tabular text-slate-400">
                    {overview?.webhookLogs.length ?? 0} evento(s)
                  </span>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-white/5 text-xs">
                  {(overview?.webhookLogs ?? []).slice(0, 10).map((log) => (
                    <div
                      key={log.id}
                      className="px-5 py-3 flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <span className="font-mono-tabular font-semibold text-brand-700 dark:text-brand-300 mr-2">
                          {log.event}
                        </span>
                        <span className="text-slate-600 dark:text-slate-300">
                          {log.summary}
                        </span>
                      </div>
                      <span className="font-mono-tabular text-slate-400 shrink-0">
                        {formatDateBr(log.receivedAt)}
                      </span>
                    </div>
                  ))}
                  {(overview?.webhookLogs.length ?? 0) === 0 && (
                    <div className="px-5 py-6 text-center text-slate-500">
                      Nenhum webhook recebido ainda.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ================= BRANDING TAB ================= */}
          {activeTab === 'branding' && (
            <form
              onSubmit={saveBranding}
              className="grid grid-cols-1 lg:grid-cols-12 gap-6"
            >
              <div className="lg:col-span-7 bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl p-5 sm:p-6 space-y-5">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Identidade Visual da Plataforma
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Personalize o nome, logotipo e cores principais do seu sistema
                    SaaS. As alterações são aplicadas em tempo real.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Nome do Sistema
                    </label>
                    <input
                      type="text"
                      required
                      value={brandForm.platformName}
                      onChange={(e) =>
                        setBrandForm((prev) => ({
                          ...prev,
                          platformName: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                      placeholder="Gastroo"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Domínio Base da Plataforma
                    </label>
                    <input
                      type="text"
                      value={brandForm.baseDomain ?? ''}
                      onChange={(e) =>
                        setBrandForm((prev) => ({
                          ...prev,
                          baseDomain: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                      placeholder="gastroo.com.br"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Subtítulo / Slogan
                  </label>
                  <input
                    type="text"
                    value={brandForm.tagline}
                    onChange={(e) =>
                      setBrandForm((prev) => ({
                        ...prev,
                        tagline: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  />
                </div>

                {/* Logo Upload */}
                <div className="pt-2 border-t border-slate-100 dark:border-white/5 space-y-3">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Logotipo do Sistema
                  </label>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                    <div className="w-16 h-16 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0c0d11] flex items-center justify-center overflow-hidden shrink-0">
                      {brandForm.logoImage ? (
                        <img
                          src={brandForm.logoImage}
                          alt="Logo preview"
                          className="w-full h-full object-contain p-1.5"
                        />
                      ) : (
                        <div
                          className="w-10 h-10 rounded-lg text-white font-bold flex items-center justify-center"
                          style={{
                            backgroundColor: sanitizeHexColor(
                              brandForm.primaryColor,
                              '#d93818',
                            ),
                          }}
                        >
                          {(brandForm.platformName || 'G')
                            .slice(0, 1)
                            .toUpperCase()}
                        </div>
                      )}
                    </div>
                    <div className="flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          ref={logoInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/svg+xml"
                          onChange={handleLogoFileChange}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => logoInputRef.current?.click()}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-white/5 inline-flex items-center gap-1.5"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          Enviar Logo (PNG/JPG/WebP)
                        </button>
                        {brandForm.logoImage && (
                          <button
                            type="button"
                            onClick={() =>
                              setBrandForm((prev) => ({
                                ...prev,
                                logoImage: undefined,
                              }))
                            }
                            className="px-3 py-1.5 rounded-lg text-xs text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                          >
                            Remover logo
                          </button>
                        )}
                      </div>
                      <input
                        type="url"
                        value={
                          brandForm.logoImage?.startsWith('data:')
                            ? ''
                            : brandForm.logoImage ?? ''
                        }
                        onChange={(e) =>
                          setBrandForm((prev) => ({
                            ...prev,
                            logoImage: e.target.value || undefined,
                          }))
                        }
                        placeholder="Ou cole uma URL HTTPS da sua logo..."
                        className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                      />
                    </div>
                  </div>
                </div>

                {/* Favicon Upload */}
                <div className="pt-2 border-t border-slate-100 dark:border-white/5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                    Favicon do Sistema (Aba do Navegador e Ícone no Google)
                  </label>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                    <div className="w-12 h-12 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0c0d11] flex items-center justify-center overflow-hidden shrink-0">
                      {brandForm.faviconImage ? (
                        <img
                          src={brandForm.faviconImage}
                          alt="Favicon preview"
                          className="w-8 h-8 object-contain"
                        />
                      ) : (
                        <div
                          className="w-8 h-8 rounded-lg text-white font-bold text-sm flex items-center justify-center"
                          style={{
                            backgroundColor: sanitizeHexColor(
                              brandForm.primaryColor,
                              '#d93818',
                            ),
                          }}
                        >
                          {(brandForm.platformName || 'G')
                            .slice(0, 1)
                            .toUpperCase()}
                        </div>
                      )}
                    </div>
                    <div className="flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          ref={faviconInputRef}
                          type="file"
                          accept="image/png,image/x-icon,image/vnd.microsoft.icon,image/webp,image/svg+xml,.ico"
                          onChange={handleFaviconFileChange}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => faviconInputRef.current?.click()}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-white/5 inline-flex items-center gap-1.5"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          Enviar Favicon (PNG / ICO / SVG)
                        </button>
                        {brandForm.faviconImage && (
                          <button
                            type="button"
                            onClick={() =>
                              setBrandForm((prev) => ({
                                ...prev,
                                faviconImage: undefined,
                              }))
                            }
                            className="px-3 py-1.5 rounded-lg text-xs text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                          >
                            Restaurar ícone padrão
                          </button>
                        )}
                      </div>
                      <input
                        type="url"
                        value={
                          brandForm.faviconImage?.startsWith('data:')
                            ? ''
                            : brandForm.faviconImage ?? ''
                        }
                        onChange={(e) =>
                          setBrandForm((prev) => ({
                            ...prev,
                            faviconImage: e.target.value || undefined,
                          }))
                        }
                        placeholder="Ou cole uma URL HTTPS do favicon (recomendado 64×64 ou 128×128 PNG/ICO)..."
                        className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                      />
                    </div>
                  </div>
                </div>

                {/* Color Pickers & Presets */}
                <div className="pt-2 border-t border-slate-100 dark:border-white/5 space-y-3">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Cores Principais do Sistema
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <span className="block text-xs text-slate-500 mb-1.5">
                        Cor Primária (Botões, links e destaques)
                      </span>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={sanitizeHexColor(
                            brandForm.primaryColor,
                            '#d93818',
                          )}
                          onChange={(e) =>
                            setBrandForm((prev) => ({
                              ...prev,
                              primaryColor: e.target.value,
                            }))
                          }
                          className="w-10 h-9 rounded-lg border border-slate-200 dark:border-white/10 cursor-pointer bg-transparent"
                        />
                        <input
                          type="text"
                          value={brandForm.primaryColor}
                          onChange={(e) =>
                            setBrandForm((prev) => ({
                              ...prev,
                              primaryColor: e.target.value,
                            }))
                          }
                          className="flex-1 px-3 py-2 text-sm font-mono-tabular rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                        />
                      </div>
                    </div>

                    <div>
                      <span className="block text-xs text-slate-500 mb-1.5">
                        Cor Secundária (Detalhes e acentos)
                      </span>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={sanitizeHexColor(
                            brandForm.secondaryColor,
                            '#0f766e',
                          )}
                          onChange={(e) =>
                            setBrandForm((prev) => ({
                              ...prev,
                              secondaryColor: e.target.value,
                            }))
                          }
                          className="w-10 h-9 rounded-lg border border-slate-200 dark:border-white/10 cursor-pointer bg-transparent"
                        />
                        <input
                          type="text"
                          value={brandForm.secondaryColor}
                          onChange={(e) =>
                            setBrandForm((prev) => ({
                              ...prev,
                              secondaryColor: e.target.value,
                            }))
                          }
                          className="flex-1 px-3 py-2 text-sm font-mono-tabular rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                        />
                      </div>
                    </div>
                  </div>

                  <div>
                    <span className="block text-[11px] text-slate-500 mb-2">
                      Paletas prontas
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {BRAND_COLOR_PRESETS.map((preset) => (
                        <button
                          key={preset.name}
                          type="button"
                          onClick={() =>
                            setBrandForm((prev) => ({
                              ...prev,
                              primaryColor: preset.primary,
                              secondaryColor: preset.secondary,
                            }))
                          }
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-white/5 text-xs flex items-center gap-2"
                        >
                          <span className="flex items-center -space-x-1">
                            <span
                              className="w-3.5 h-3.5 rounded-full border border-white dark:border-black"
                              style={{ backgroundColor: preset.primary }}
                            />
                            <span
                              className="w-3.5 h-3.5 rounded-full border border-white dark:border-black"
                              style={{ backgroundColor: preset.secondary }}
                            />
                          </span>
                          <span>{preset.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Support Contacts */}
                <div className="pt-2 border-t border-slate-100 dark:border-white/5 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      E-mail de Suporte (exibido em avisos)
                    </label>
                    <input
                      type="email"
                      value={brandForm.supportEmail ?? ''}
                      onChange={(e) =>
                        setBrandForm((prev) => ({
                          ...prev,
                          supportEmail: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                      placeholder="suporte@gastroo.com.br"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      WhatsApp de Suporte
                    </label>
                    <input
                      type="text"
                      value={brandForm.supportWhatsapp ?? ''}
                      onChange={(e) =>
                        setBrandForm((prev) => ({
                          ...prev,
                          supportWhatsapp: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                      placeholder="5511999999999"
                    />
                  </div>
                </div>

                <div className="pt-2 flex items-center justify-end gap-3">
                  <button
                    type="submit"
                    disabled={busyActionId === 'save-branding'}
                    className="px-5 py-2.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold disabled:opacity-60"
                  >
                    {busyActionId === 'save-branding'
                      ? 'Salvando...'
                      : 'Salvar e Aplicar Identidade'}
                  </button>
                </div>
              </div>

              {/* Live Brand Preview */}
              <div className="lg:col-span-5 space-y-4">
                <div className="bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl p-5 space-y-4 sticky top-24">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Pré-visualização em Tempo Real
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-white/10 overflow-hidden bg-[#f7f7f9] dark:bg-[#0c0d11]">
                    <div className="px-4 py-3 bg-white dark:bg-[#111217] border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        {brandForm.logoImage ? (
                          <img
                            src={brandForm.logoImage}
                            alt="Preview"
                            className="w-7 h-7 rounded-md object-contain"
                          />
                        ) : (
                          <div
                            className="w-7 h-7 rounded-md text-white font-bold text-xs flex items-center justify-center"
                            style={{
                              backgroundColor: sanitizeHexColor(
                                brandForm.primaryColor,
                                '#d93818',
                              ),
                            }}
                          >
                            {(brandForm.platformName || 'G')
                              .slice(0, 1)
                              .toUpperCase()}
                          </div>
                        )}
                        <div>
                          <div className="text-sm font-bold text-slate-900 dark:text-white leading-tight">
                            {brandForm.platformName || 'Gastroo'}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {brandForm.baseDomain || 'gastroo.com.br'}
                          </div>
                        </div>
                      </div>
                      <span
                        className="px-2.5 py-1 rounded-md text-[11px] font-semibold text-white"
                        style={{
                          backgroundColor: sanitizeHexColor(
                            brandForm.primaryColor,
                            '#d93818',
                          ),
                        }}
                      >
                        Novo Pedido
                      </span>
                    </div>

                    <div className="p-4 space-y-3">
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        {brandForm.tagline ||
                          'Plataforma Multi-Restaurantes, Delivery & WhatsApp IA'}
                      </p>
                      <div className="flex items-center gap-2">
                        <span
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white"
                          style={{
                            backgroundColor: sanitizeHexColor(
                              brandForm.primaryColor,
                              '#d93818',
                            ),
                          }}
                        >
                          Botão Primário
                        </span>
                        <span
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white"
                          style={{
                            backgroundColor: sanitizeHexColor(
                              brandForm.secondaryColor,
                              '#0f766e',
                            ),
                          }}
                        >
                          Destaque Secundário
                        </span>
                      </div>
                      <div className="pt-3 border-t border-slate-200/80 dark:border-white/10">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                          Prévia da Aba do Navegador (Favicon)
                        </div>
                        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-t-lg bg-white dark:bg-[#1a1b22] border border-b-0 border-slate-200 dark:border-white/10 text-xs text-slate-700 dark:text-slate-200 max-w-full">
                          {brandForm.faviconImage ? (
                            <img
                              src={brandForm.faviconImage}
                              alt="Favicon tab"
                              className="w-4 h-4 rounded-sm object-contain shrink-0"
                            />
                          ) : (
                            <span
                              className="w-4 h-4 rounded-sm text-white text-[10px] font-bold flex items-center justify-center shrink-0"
                              style={{
                                backgroundColor: sanitizeHexColor(
                                  brandForm.primaryColor,
                                  '#d93818',
                                ),
                              }}
                            >
                              {(brandForm.platformName || 'G')
                                .slice(0, 1)
                                .toUpperCase()}
                            </span>
                          )}
                          <span className="truncate font-medium">
                            {brandForm.platformName || 'Gastroo'} — Painel
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </form>
          )}

          {/* ================= LANDING PAGE & SEO TAB ================= */}
          {activeTab === 'landing' && overview && (
            <LandingSeoAdminPanel
              landing={overview.landing}
              branding={overview.branding}
              leads={overview.leads}
              busyActionId={busyActionId}
              onSaveLanding={saveLandingConfig}
              onUpdateLeadStatus={updateLeadStatus}
              onDeleteLead={deleteLead}
              onCopy={(id, text) => void copyText(id, text)}
              copiedId={copiedId}
              onNotify={showNotice}
            />
          )}
        </main>
      </div>

      {/* ================= MODAL: CREATE / EDIT TENANT ================= */}
      {tenantModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-white/10 flex items-center justify-between sticky top-0 bg-white dark:bg-[#14151a]">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editingTenant
                  ? `Editar Restaurante — ${editingTenant.name}`
                  : 'Cadastrar Novo Restaurante (Tenant)'}
              </h3>
              <button
                type="button"
                onClick={() => setTenantModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={saveTenant} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Nome do Restaurante *
                  </label>
                  <input
                    type="text"
                    required
                    value={tenantForm.name}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTenantForm((prev) => ({
                        ...prev,
                        name: val,
                        slug:
                          !editingTenant && !prev.slug
                            ? slugifyText(val)
                            : prev.slug,
                      }));
                    }}
                    placeholder="Ex.: Cantina do Porto"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Slug da URL (/t/slug) *
                  </label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editingTenant)}
                    value={tenantForm.slug}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        slug: slugifyText(e.target.value),
                      }))
                    }
                    placeholder="cantina-do-porto"
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11] disabled:opacity-60"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Nome do Responsável *
                  </label>
                  <input
                    type="text"
                    required
                    value={tenantForm.ownerName}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        ownerName: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    E-mail do Responsável *
                  </label>
                  <input
                    type="email"
                    required
                    value={tenantForm.ownerEmail}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        ownerEmail: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    WhatsApp / Telefone
                  </label>
                  <input
                    type="text"
                    value={tenantForm.ownerPhone}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        ownerPhone: e.target.value,
                      }))
                    }
                    placeholder="(11) 99999-9999"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    CPF ou CNPJ (para emissão Asaas)
                  </label>
                  <input
                    type="text"
                    value={tenantForm.cpfCnpj}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        cpfCnpj: e.target.value,
                      }))
                    }
                    placeholder="Somente números"
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Pacote Contratado *
                  </label>
                  <select
                    required
                    value={tenantForm.planId}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        planId: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  >
                    {(overview?.plans ?? []).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({formatBrl(p.priceMonthly)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Status da Assinatura
                  </label>
                  <select
                    value={tenantForm.status}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        status: e.target.value as TenantSubscriptionStatus,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  >
                    <option value="trial">Em Teste (Trial)</option>
                    <option value="active">Ativo</option>
                    <option value="overdue">Em Atraso</option>
                    <option value="suspended">Suspenso</option>
                    <option value="canceled">Cancelado</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Valor Negociado (opcional)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={tenantForm.monthlyPriceOverride}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        monthlyPriceOverride: e.target.value,
                      }))
                    }
                    placeholder="Usa valor do pacote"
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Domínio do Cardápio (opcional)
                  </label>
                  <input
                    type="text"
                    value={tenantForm.customDomain}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        customDomain: e.target.value,
                      }))
                    }
                    placeholder="ex.: cantinadoporto.com.br"
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Domínio do Painel (opcional)
                  </label>
                  <input
                    type="text"
                    value={tenantForm.panelDomain}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        panelDomain: e.target.value,
                      }))
                    }
                    placeholder="ex.: painel.cantinadoporto.com.br"
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  />
                </div>
              </div>

              {!editingTenant && (
                <div className="p-4 rounded-lg bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Senha inicial do Administrador do Restaurante (opcional)
                    </label>
                    <input
                      type="password"
                      minLength={6}
                      value={tenantForm.initialAdminPassword}
                      onChange={(e) =>
                        setTenantForm((prev) => ({
                          ...prev,
                          initialAdminPassword: e.target.value,
                        }))
                      }
                      placeholder="Se deixar vazio, o cliente define no primeiro acesso"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={tenantForm.seedDemoCatalog}
                      onChange={(e) =>
                        setTenantForm((prev) => ({
                          ...prev,
                          seedDemoCatalog: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                    />
                    Iniciar com cardápio modelo editável (sem pedidos fictícios)
                  </label>
                </div>
              )}

              <div className="pt-3 border-t border-slate-100 dark:border-white/5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTenantModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-600 dark:text-slate-300"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busyActionId === 'save-tenant'}
                  className="px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold disabled:opacity-60"
                >
                  {busyActionId === 'save-tenant'
                    ? 'Salvando...'
                    : editingTenant
                      ? 'Salvar Alterações'
                      : 'Criar Restaurante'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= MODAL: CREATE / EDIT PLAN ================= */}
      {planModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl w-full max-w-3xl max-h-[92vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-white/10 flex items-center justify-between sticky top-0 bg-white dark:bg-[#14151a] z-10">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editingPlan
                  ? `Editar Pacote — ${editingPlan.name}`
                  : 'Criar Novo Pacote / Plano'}
              </h3>
              <button
                type="button"
                onClick={() => setPlanModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={savePlan} className="p-6 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Nome do Pacote *
                  </label>
                  <input
                    type="text"
                    required
                    value={planForm.name}
                    onChange={(e) =>
                      setPlanForm((prev) => ({ ...prev, name: e.target.value }))
                    }
                    placeholder="Ex.: Gastroo Profissional"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Público-alvo (Subtítulo)
                  </label>
                  <input
                    type="text"
                    value={planForm.audience}
                    onChange={(e) =>
                      setPlanForm((prev) => ({
                        ...prev,
                        audience: e.target.value,
                      }))
                    }
                    placeholder="Ex.: Para restaurantes com delivery ativo"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Descrição
                </label>
                <textarea
                  rows={2}
                  value={planForm.description}
                  onChange={(e) =>
                    setPlanForm((prev) => ({
                      ...prev,
                      description: e.target.value,
                    }))
                  }
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Preço (R$) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={planForm.priceMonthly}
                    onChange={(e) =>
                      setPlanForm((prev) => ({
                        ...prev,
                        priceMonthly: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Ciclo Asaas
                  </label>
                  <select
                    value={planForm.billingCycle}
                    onChange={(e) =>
                      setPlanForm((prev) => ({
                        ...prev,
                        billingCycle: e.target.value as SaasBillingCycle,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  >
                    {Object.entries(CYCLE_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Dias Grátis (Trial)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="90"
                    value={planForm.trialDays}
                    onChange={(e) =>
                      setPlanForm((prev) => ({
                        ...prev,
                        trialDays: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Ordem
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={planForm.sortOrder}
                    onChange={(e) =>
                      setPlanForm((prev) => ({
                        ...prev,
                        sortOrder: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  />
                </div>
              </div>

              {/* Limits */}
              <div className="p-4 rounded-lg bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 space-y-3">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Limites & Recursos (deixe numérico em branco para ilimitado)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
                      Máx. Usuários
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={planForm.maxUsers}
                      onChange={(e) =>
                        setPlanForm((prev) => ({
                          ...prev,
                          maxUsers: e.target.value,
                        }))
                      }
                      placeholder="Ilimitado"
                      className="w-full px-2.5 py-1.5 text-sm font-mono-tabular rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
                      Máx. Pratos no Cardápio
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={planForm.maxMenuItems}
                      onChange={(e) =>
                        setPlanForm((prev) => ({
                          ...prev,
                          maxMenuItems: e.target.value,
                        }))
                      }
                      placeholder="Ilimitado"
                      className="w-full px-2.5 py-1.5 text-sm font-mono-tabular rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
                      Máx. Pedidos/Mês
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={planForm.maxMonthlyOrders}
                      onChange={(e) =>
                        setPlanForm((prev) => ({
                          ...prev,
                          maxMonthlyOrders: e.target.value,
                        }))
                      }
                      placeholder="Ilimitado"
                      className="w-full px-2.5 py-1.5 text-sm font-mono-tabular rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-4 pt-1">
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={planForm.whatsappAiEnabled}
                      onChange={(e) =>
                        setPlanForm((prev) => ({
                          ...prev,
                          whatsappAiEnabled: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-300 text-brand-600"
                    />
                    WhatsApp IA liberado
                  </label>
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={planForm.customDomainEnabled}
                      onChange={(e) =>
                        setPlanForm((prev) => ({
                          ...prev,
                          customDomainEnabled: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-300 text-brand-600"
                    />
                    Domínio próprio liberado
                  </label>
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={planForm.multiPortalEnabled}
                      onChange={(e) =>
                        setPlanForm((prev) => ({
                          ...prev,
                          multiPortalEnabled: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-300 text-brand-600"
                    />
                    Portais Cozinha/Entregador
                  </label>
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={planForm.highlighted}
                      onChange={(e) =>
                        setPlanForm((prev) => ({
                          ...prev,
                          highlighted: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-300 text-brand-600"
                    />
                    Destacar como mais popular
                  </label>
                </div>
              </div>

              {/* Modules Matrix */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Módulos Liberados Neste Pacote ({planForm.allowedModules.length}
                    /{ALL_DELIVERY_MODULES.length})
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setPlanForm((prev) => ({
                        ...prev,
                        allowedModules: [...ALL_DELIVERY_MODULES],
                      }))
                    }
                    className="text-xs text-brand-600 hover:underline"
                  >
                    Selecionar todos
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {MODULE_GROUPS_FOR_PERMISSIONS.map((group) => (
                    <div
                      key={group.groupLabel}
                      className="p-3 rounded-lg border border-slate-200 dark:border-white/10 space-y-2"
                    >
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        {group.groupLabel}
                      </div>
                      {group.modules.map((modId) => {
                        const checked = planForm.allowedModules.includes(modId);
                        return (
                          <label
                            key={modId}
                            className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={modId === 'configuracoes'}
                              onChange={() => togglePlanModule(modId)}
                              className="rounded border-slate-300 text-brand-600"
                            />
                            <span>{MODULE_LABELS[modId]}</span>
                          </label>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Lista de Benefícios (um benefício por linha)
                </label>
                <textarea
                  rows={4}
                  value={planForm.highlightsText}
                  onChange={(e) =>
                    setPlanForm((prev) => ({
                      ...prev,
                      highlightsText: e.target.value,
                    }))
                  }
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                />
              </div>

              <div className="pt-3 border-t border-slate-100 dark:border-white/5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPlanModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-600 dark:text-slate-300"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busyActionId === 'save-plan'}
                  className="px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold disabled:opacity-60"
                >
                  {busyActionId === 'save-plan'
                    ? 'Salvando...'
                    : editingPlan
                      ? 'Salvar Pacote'
                      : 'Criar Pacote'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
