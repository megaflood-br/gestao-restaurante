import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { ALL_DELIVERY_MODULES, isValidDeliveryModuleId } from '@/lib/rbac';
import {
  DEFAULT_BRAND_PRIMARY,
  DEFAULT_BRAND_SECONDARY,
  sanitizeHexColor,
} from '@/lib/brand-theme';
import {
  DEFAULT_TENANT_SLUG,
  isValidCustomTenantSlug,
  normalizeTenantSlug,
} from '@/lib/tenant-context';
import {
  normalizeHostname,
  sanitizeCustomDomainInput,
} from '@/lib/domain-routing';
import type { DeliveryModuleId } from '@/types/delivery';
import type {
  AsaasBillingSettings,
  AsaasBillingType,
  AsaasEnvironment,
  AsaasWebhookEventLog,
  LandingFaqItem,
  LandingFeatureItem,
  LandingMetricItem,
  LandingPageConfig,
  LandingTestimonialItem,
  PlatformBrandingConfig,
  SaasBillingCycle,
  SaasInvoiceRecord,
  SaasLeadRecord,
  SaasLeadStatus,
  SaasPlan,
  SaasPlanLimits,
  SaasPlatformPublicSummary,
  SaasTenant,
  TenantRuntimeContextInfo,
  TenantSubscriptionStatus,
} from '@/types/saas';

export const SUPER_ADMIN_COOKIE_NAME = 'gastroo_super_admin_session';
const SUPER_ADMIN_SESSION_TTL = 60 * 60 * 12; // 12h
const SAAS_DATA_PATH = path.join(process.cwd(), '.data', 'saas-platform.json');

interface SuperAdminRecord {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  tokenVersion: number;
  createdAt: string;
  lastLoginAt?: string;
}

export interface SuperAdminPublic {
  id: string;
  name: string;
  email: string;
  isEnvSuperAdmin?: boolean;
  createdAt: string;
  lastLoginAt?: string;
}

interface SaasPlatformState {
  branding: PlatformBrandingConfig;
  landing: LandingPageConfig;
  plans: SaasPlan[];
  tenants: SaasTenant[];
  invoices: SaasInvoiceRecord[];
  webhookLogs: AsaasWebhookEventLog[];
  leads: SaasLeadRecord[];
  asaasSettings: AsaasBillingSettings;
  superAdmin: SuperAdminRecord | null;
}

interface SuperAdminTokenPayload {
  sub: string;
  scope: 'gastroo_super_admin';
  ver: number;
  exp: number;
}

declare global {
  var __gastrooSaasStore: SaasPlatformState | undefined;
  var __gastrooSuperSigningSecret: string | undefined;
  var __gastrooEnvSuperHashCache: { raw: string; hash: string } | undefined;
}

function getSuperSigningSecret(): string {
  const fromEnv = (
    process.env.SUPER_ADMIN_SESSION_SECRET ??
    process.env.AUTH_SESSION_SECRET ??
    ''
  ).trim();
  if (fromEnv.length >= 16) return fromEnv;
  if (!globalThis.__gastrooSuperSigningSecret) {
    globalThis.__gastrooSuperSigningSecret = crypto
      .randomBytes(32)
      .toString('hex');
  }
  return globalThis.__gastrooSuperSigningSecret;
}

function hashSuperPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifySuperPassword(plain: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(plain, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function sanitizeEnvSecret(val: string | undefined, placeholders: string[]): string {
  const trimmed = (val ?? '').trim();
  if (!trimmed) return '';
  if (placeholders.some((p) => trimmed.includes(p))) return '';
  return trimmed;
}

export function getEnvSuperAdminConfig(): {
  configured: boolean;
  email: string;
  password: string;
  name: string;
} {
  const password = sanitizeEnvSecret(process.env.SUPER_ADMIN_PASSWORD, [
    'DEFINA_UMA_SENHA',
    'MY_SUPER_ADMIN_PASSWORD',
    'SUA_SENHA',
  ]);
  const rawEmail = sanitizeEnvSecret(process.env.SUPER_ADMIN_EMAIL, [
    'SEU_EMAIL_SUPER_ADMIN',
  ]);
  const email = (rawEmail || 'master@gastroo.com.br').toLowerCase();
  const name = (process.env.SUPER_ADMIN_NAME ?? '').trim() || 'Admin Geral Gastroo';
  return {
    configured: password.length > 0,
    email,
    password,
    name,
  };
}

export function getAsaasEnvConfig(): {
  apiKey: string;
  configured: boolean;
  environment: AsaasEnvironment;
  baseUrl: string;
  webhookToken: string;
  webhookTokenConfigured: boolean;
} {
  const apiKey = sanitizeEnvSecret(process.env.ASAAS_API_KEY, [
    'SUA_CHAVE_ASAAS',
    'MY_ASAAS_API_KEY',
  ]);
  const rawEnv = (process.env.ASAAS_ENVIRONMENT ?? 'sandbox').trim().toLowerCase();
  const environment: AsaasEnvironment =
    rawEnv === 'production' || rawEnv === 'prod' ? 'production' : 'sandbox';
  const baseUrl =
    environment === 'production'
      ? 'https://api.asaas.com/v3'
      : 'https://api-sandbox.asaas.com/v3';
  const webhookToken = sanitizeEnvSecret(process.env.ASAAS_WEBHOOK_TOKEN, [
    'SEU_TOKEN_WEBHOOK_ASAAS',
    'MY_ASAAS_WEBHOOK_TOKEN',
  ]);
  return {
    apiKey,
    configured: apiKey.length > 0,
    environment,
    baseUrl,
    webhookToken,
    webhookTokenConfigured: webhookToken.length > 0,
  };
}

function buildDefaultPlans(): SaasPlan[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'plan-essencial',
      name: 'Gastroo Essencial',
      slug: 'essencial',
      audience: 'Para operações enxutas e lanchonetes',
      description:
        'Gestor de pedidos em tempo real, comandas 80mm, cardápio online próprio e cupons promocionais.',
      priceMonthly: 97,
      priceYearly: 970,
      billingCycle: 'MONTHLY',
      trialDays: 7,
      highlighted: false,
      active: true,
      allowedModules: [
        'pedidos',
        'comandas',
        'cardapio',
        'promocoes',
        'vitrine',
        'usuarios',
        'configuracoes',
      ],
      limits: {
        maxUsers: 3,
        maxMenuItems: 60,
        maxMonthlyOrders: 500,
        whatsappAiEnabled: false,
        customDomainEnabled: false,
        multiPortalEnabled: false,
      },
      highlights: [
        'Gestor de pedidos (Kanban + Lista) e Comandas 80mm',
        'Cardápio digital próprio sem taxas por pedido',
        'Cupons promocionais e controle básico de equipe (até 3 usuários)',
      ],
      sortOrder: 1,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'plan-profissional',
      name: 'Gastroo Profissional',
      slug: 'profissional',
      audience: 'Para restaurantes em crescimento com delivery ativo',
      description:
        'Inclui Atendimento WhatsApp com IA, CRM & Clube Fidelidade, gestão de entregadores e painel da cozinha.',
      priceMonthly: 197,
      priceYearly: 1970,
      billingCycle: 'MONTHLY',
      trialDays: 14,
      highlighted: true,
      active: true,
      allowedModules: [
        'pedidos',
        'comandas',
        'atendimento',
        'clientes',
        'entregadores',
        'cardapio',
        'promocoes',
        'vitrine',
        'desempenho',
        'usuarios',
        'configuracoes',
      ],
      limits: {
        maxUsers: 10,
        maxMenuItems: 250,
        maxMonthlyOrders: 2500,
        whatsappAiEnabled: true,
        customDomainEnabled: true,
        multiPortalEnabled: true,
      },
      highlights: [
        'Atendimento WhatsApp integrado + IA de pedidos automática',
        'CRM de clientes, Clube Fidelidade e histórico de comandas',
        'Gestão de entregadores, portais Cozinha/Motoboy e domínio próprio',
      ],
      sortOrder: 2,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'plan-enterprise',
      name: 'Gastroo Enterprise',
      slug: 'enterprise',
      audience: 'Para operações completas, salão + delivery e alto volume',
      description:
        'Todos os 17 módulos desbloqueados: Estoque com Ficha Técnica/CMV, DRE Financeiro, Checklists, Desperdícios e Usuários ilimitados.',
      priceMonthly: 347,
      priceYearly: 3470,
      billingCycle: 'MONTHLY',
      trialDays: 14,
      highlighted: false,
      active: true,
      allowedModules: [...ALL_DELIVERY_MODULES],
      limits: {
        maxUsers: null,
        maxMenuItems: null,
        maxMonthlyOrders: null,
        whatsappAiEnabled: true,
        customDomainEnabled: true,
        multiPortalEnabled: true,
      },
      highlights: [
        'Todos os 17 módulos liberados sem restrições',
        'Estoque automático por ficha técnica, CMV, DRE e controle de desperdícios',
        'Usuários, pratos e pedidos mensais ilimitados + suporte prioritário',
      ],
      sortOrder: 3,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function buildDefaultLandingConfig(now: string): LandingPageConfig {
  return {
    serveOnBaseDomain: true,
    heroTitle: 'Delivery próprio, WhatsApp com IA e gestão completa para restaurantes',
    heroSubtitle:
      'Reduza taxas de marketplaces, automatize pedidos no WhatsApp 24h e controle salão, comandas 80mm, entregadores, ficha técnica e DRE em uma única plataforma.',
    heroPrimaryCtaText: 'Testar gratuitamente',
    heroPrimaryCtaUrl: '#demonstracao',
    heroSecondaryCtaText: 'Ver planos e benefícios',
    heroSecondaryCtaUrl: '#planos',
    heroImage: '/assets/landing/gastroo-hero.jpg',
    secondaryImage: '/assets/landing/gastroo-kitchen.jpg',
    heroTrustItems: [
      'Zero comissão por pedido no cardápio próprio',
      'Atendimento automático no WhatsApp com IA',
      'Implantação assistida no mesmo dia',
    ],
    metrics: [
      { id: 'm1', value: '0%', label: 'Comissão sobre pedidos do seu cardápio próprio' },
      { id: 'm2', value: '24/7', label: 'Atendimento e fechamento de pedidos no WhatsApp com IA' },
      { id: 'm3', value: '17', label: 'Módulos integrados do salão ao DRE financeiro' },
      { id: 'm4', value: '< 2 min', label: 'Tempo médio para imprimir comanda 80mm e despachar' },
    ],
    capabilitiesHeading: 'Tudo que a operação do seu restaurante precisa no mesmo painel',
    capabilitiesSubheading:
      'Construído para restaurantes, hamburguerias, pizzarias e bistrôs que querem vender mais pelo canal próprio sem depender de planilhas ou vários sistemas.',
    features: [
      {
        id: 'feat-1',
        title: 'WhatsApp com IA que atende e fecha pedidos',
        description:
          'Responde dúvidas do cardápio em segundos, recomenda categorias configuráveis, calcula taxa de entrega por bairro e envia o pedido direto para a cozinha.',
        metricLabel: 'Atendimento 24h sem filas',
      },
      {
        id: 'feat-2',
        title: 'Cardápio Digital Próprio & Domínio Personalizado',
        description:
          'Seu restaurante com endereço próprio, fotos otimizadas, cupons promocionais, adicionais e checkout rápido direto no celular do cliente.',
        metricLabel: '0% de comissão por venda',
      },
      {
        id: 'feat-3',
        title: 'Gestor de Pedidos, Comandas 80mm e Cozinha',
        description:
          'Kanban em tempo real, impressão térmica automática, histórico completo de comandas fechadas ou pendentes e portal dedicado para cozinha e motoboys.',
        metricLabel: 'Operação sincronizada',
      },
      {
        id: 'feat-4',
        title: 'CRM de Clientes e Clube Fidelidade',
        description:
          'Veja todas as comandas, histórico de compras, pratos favoritos e ticket médio de cada cliente para criar campanhas recorrentes que trazem recompra.',
        metricLabel: 'Mais recorrência',
      },
      {
        id: 'feat-5',
        title: 'Estoque por Ficha Técnica, CMV e DRE',
        description:
          'Baixa automática de insumos a cada prato vendido, controle de desperdícios, fechamento de caixa e DRE gerencial para proteger sua margem de lucro.',
        metricLabel: 'Margem sob controle',
      },
    ],
    pricingHeading: 'Pacotes transparentes que acompanham o ritmo da sua cozinha',
    pricingSubheading:
      'Escolha o plano ideal para o momento do seu restaurante. Sem taxa por pedido, sem surpresas e com upgrade instantâneo.',
    testimonialsHeading: 'Quem trocou planilhas e taxas abusivas pela operação no Gastroo',
    testimonials: [
      {
        id: 'test-1',
        authorName: 'Marina Ferraz',
        authorRole: 'Sócia-proprietária',
        restaurantName: 'Bella Bistrô & Grill',
        city: 'São Paulo, SP',
        quote:
          'Em 45 dias migramos mais de 60% dos clientes recorrentes para o cardápio próprio e a IA no WhatsApp segurou o pico de sexta-feira sem perder nenhum pedido.',
        resultMetric: '+38% margem no delivery',
      },
      {
        id: 'test-2',
        authorName: 'Rafael Nogueira',
        authorRole: 'Diretor de Operações',
        restaurantName: 'Forneria Brasa Viva',
        city: 'Curitiba, PR',
        quote:
          'Ter comandas 80mm, histórico de pagamento pendente no CRM e estoque ligado na ficha técnica eliminou o retrabalho no fechamento do turno.',
        resultMetric: '3h economizadas por dia',
      },
      {
        id: 'test-3',
        authorName: 'Camila Duarte',
        authorRole: 'Fundadora',
        restaurantName: 'Casa da Massa Artesanal',
        city: 'Belo Horizonte, MG',
        quote:
          'Nossa equipe aprendeu o painel em uma tarde. Os motoboys acompanham as entregas no celular e o cliente recebe cada atualização automaticamente.',
        resultMetric: '-42% tempo de despacho',
      },
    ],
    faqHeading: 'Perguntas frequentes sobre o sistema Gastroo',
    faqs: [
      {
        id: 'faq-1',
        question: 'O Gastroo cobra comissão sobre os pedidos do meu cardápio digital?',
        answer:
          'Não. Você paga apenas a assinatura fixa do pacote escolhido, com 0% de comissão sobre os pedidos recebidos pelo seu cardápio próprio ou pelo WhatsApp.',
      },
      {
        id: 'faq-2',
        question: 'Como funciona o atendimento por WhatsApp com Inteligência Artificial?',
        answer:
          'A IA lê seu cardápio atualizado, envia apenas as categorias que você autorizar, tira dúvidas sobre ingredientes, calcula frete e registra o pedido direto no seu painel.',
      },
      {
        id: 'faq-3',
        question: 'Posso usar meu próprio domínio e impressora térmica 80mm?',
        answer:
          'Sim. Nos planos com domínio personalizado você conecta seu endereço próprio (ex.: seurestaurante.com.br) e imprime comandas de cozinha e balcão em impressoras térmicas 80mm.',
      },
      {
        id: 'faq-4',
        question: 'Quanto tempo leva para começar a operar no Gastroo?',
        answer:
          'Em poucos minutos seu ambiente isolado já fica no ar. Basta cadastrar seu cardápio ou importar seus itens e começar a receber pedidos imediatamente.',
      },
      {
        id: 'faq-5',
        question: 'Existe fidelidade ou multa para trocar de plano ou cancelar?',
        answer:
          'Não há multa de cancelamento. Você pode fazer upgrade ou ajustar seu pacote conforme o crescimento da sua operação diretamente com o suporte.',
      },
    ],
    finalCtaTitle: 'Pronto para profissionalizar seu delivery e lucrar mais por pedido?',
    finalCtaSubtitle:
      'Solicite uma demonstração personalizada e comece seu período de teste com acompanhamento da nossa equipe.',
    finalCtaButtonText: 'Solicitar demonstração gratuita',
    whatsappCtaNumber: '',
    whatsappCtaMessage:
      'Olá! Quero conhecer os planos do Gastroo para o meu restaurante.',
    footerLegalText:
      'Gastroo Tecnologia para Gastronomia. Todos os direitos reservados.',
    seoTitle: 'Gastroo | Sistema para Restaurantes, Delivery e WhatsApp IA',
    seoDescription:
      'Sistema completo para restaurantes sem comissão por pedido: cardápio digital próprio, WhatsApp com IA, comandas 80mm, CRM fidelidade, estoque e DRE.',
    seoKeywords: [
      'sistema para restaurantes',
      'delivery próprio sem comissão',
      'cardápio digital whatsapp ia',
      'gestor de pedidos restaurante',
      'comanda eletrônica 80mm',
      'controle de estoque ficha técnica cmv',
      'sistema multi restaurantes saas',
      'gastroo',
    ],
    canonicalBaseUrl: 'https://gastroo.com.br',
    ogTitle: 'Gastroo — Sistema Completo para Restaurantes, Delivery & WhatsApp IA',
    ogDescription:
      'Venda sem comissão no cardápio próprio, automatize pedidos no WhatsApp com IA e gerencie cozinha, entregadores, CRM e DRE em um só lugar.',
    ogImage: '/assets/landing/gastroo-hero.jpg',
    twitterHandle: '@gastrooapp',
    googleSiteVerification: '',
    robotsIndex: true,
    organizationName: 'Gastroo',
    organizationCity: 'São Paulo, SP',
    organizationPhone: '',
    updatedAt: now,
  };
}

function buildInitialSaasState(): SaasPlatformState {
  const now = new Date().toISOString();
  const primaryStoreName =
    (process.env.PRIMARY_TENANT_NAME ?? '').trim() || 'Bella Bistrô';
  const primaryMenuDomain = normalizeHostname(
    process.env.NEXT_PUBLIC_MENU_URL || 'bellabistro.com.br',
  );
  const primaryPanelDomain = primaryMenuDomain
    ? `painel.${primaryMenuDomain.replace(/^www\./, '')}`
    : undefined;

  return {
    branding: {
      platformName: 'Gastroo',
      tagline: 'Plataforma Multi-Restaurantes, Delivery & WhatsApp IA',
      primaryColor: DEFAULT_BRAND_PRIMARY,
      secondaryColor: DEFAULT_BRAND_SECONDARY,
      baseDomain: 'gastroo.com.br',
      supportEmail: 'suporte@gastroo.com.br',
      supportWhatsapp: '',
      updatedAt: now,
    },
    landing: buildDefaultLandingConfig(now),
    plans: buildDefaultPlans(),
    tenants: [
      {
        id: 'tenant-default',
        slug: DEFAULT_TENANT_SLUG,
        name: primaryStoreName,
        ownerName: 'Administrador Principal',
        ownerEmail: 'admin@bellabistro.com.br',
        ownerPhone: '',
        customDomain: primaryMenuDomain || 'bellabistro.com.br',
        panelDomain: primaryPanelDomain || 'painel.bellabistro.com.br',
        planId: 'plan-enterprise',
        status: 'active',
        asaas: {
          billingType: 'UNDEFINED',
        },
        notes: 'Restaurante principal da instalação (dados originais preservados).',
        isPrimary: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
    invoices: [],
    webhookLogs: [],
    leads: [],
    asaasSettings: {
      defaultBillingType: 'UNDEFINED',
      gracePeriodDays: 5,
      autoSuspendOverdue: true,
      autoReactivateOnPayment: true,
      finePercent: 2,
      interestPercent: 1,
      billingDescriptionPrefix: 'Assinatura Gastroo',
    },
    superAdmin: null,
  };
}

function loadSaasFromDisk(): SaasPlatformState | null {
  try {
    if (!fs.existsSync(SAAS_DATA_PATH)) return null;
    const raw = fs.readFileSync(SAAS_DATA_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<SaasPlatformState>;
    const defaults = buildInitialSaasState();
    return {
      branding: {
        ...defaults.branding,
        ...(parsed.branding ?? {}),
        primaryColor: sanitizeHexColor(
          parsed.branding?.primaryColor,
          defaults.branding.primaryColor,
        ),
        secondaryColor: sanitizeHexColor(
          parsed.branding?.secondaryColor,
          defaults.branding.secondaryColor,
        ),
      },
      landing: {
        ...defaults.landing,
        ...(parsed.landing ?? {}),
        heroTrustItems:
          Array.isArray(parsed.landing?.heroTrustItems) &&
          parsed.landing.heroTrustItems.length > 0
            ? parsed.landing.heroTrustItems
            : defaults.landing.heroTrustItems,
        metrics:
          Array.isArray(parsed.landing?.metrics) &&
          parsed.landing.metrics.length > 0
            ? parsed.landing.metrics
            : defaults.landing.metrics,
        features:
          Array.isArray(parsed.landing?.features) &&
          parsed.landing.features.length > 0
            ? parsed.landing.features
            : defaults.landing.features,
        testimonials: Array.isArray(parsed.landing?.testimonials)
          ? parsed.landing.testimonials
          : defaults.landing.testimonials,
        faqs: Array.isArray(parsed.landing?.faqs)
          ? parsed.landing.faqs
          : defaults.landing.faqs,
        seoKeywords: Array.isArray(parsed.landing?.seoKeywords)
          ? parsed.landing.seoKeywords
          : defaults.landing.seoKeywords,
      },
      plans:
        Array.isArray(parsed.plans) && parsed.plans.length > 0
          ? parsed.plans
          : defaults.plans,
      tenants:
        Array.isArray(parsed.tenants) && parsed.tenants.length > 0
          ? parsed.tenants
          : defaults.tenants,
      invoices: Array.isArray(parsed.invoices) ? parsed.invoices : [],
      webhookLogs: Array.isArray(parsed.webhookLogs) ? parsed.webhookLogs : [],
      leads: Array.isArray(parsed.leads) ? parsed.leads : [],
      asaasSettings: {
        ...defaults.asaasSettings,
        ...(parsed.asaasSettings ?? {}),
      },
      superAdmin: parsed.superAdmin ?? null,
    };
  } catch {
    return null;
  }
}

export function persistSaasStore(): void {
  if (!globalThis.__gastrooSaasStore) return;
  try {
    const dir = path.dirname(SAAS_DATA_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(
      SAAS_DATA_PATH,
      JSON.stringify(globalThis.__gastrooSaasStore),
      'utf8',
    );
  } catch {
    // Ignore read-only filesystem errors
  }
}

export function getSaasStore(): SaasPlatformState {
  if (!globalThis.__gastrooSaasStore) {
    globalThis.__gastrooSaasStore =
      loadSaasFromDisk() ?? buildInitialSaasState();
  } else {
    if (!globalThis.__gastrooSaasStore.landing) {
      globalThis.__gastrooSaasStore.landing = buildDefaultLandingConfig(
        new Date().toISOString(),
      );
    }
    if (!Array.isArray(globalThis.__gastrooSaasStore.leads)) {
      globalThis.__gastrooSaasStore.leads = [];
    }
  }
  return globalThis.__gastrooSaasStore;
}

export function getPlatformBranding(): PlatformBrandingConfig {
  return structuredClone(getSaasStore().branding);
}

export function updatePlatformBranding(
  updates: Partial<PlatformBrandingConfig>,
): PlatformBrandingConfig {
  const store = getSaasStore();
  const next: PlatformBrandingConfig = {
    ...store.branding,
    platformName:
      typeof updates.platformName === 'string' && updates.platformName.trim()
        ? updates.platformName.trim().slice(0, 60)
        : store.branding.platformName,
    tagline:
      typeof updates.tagline === 'string'
        ? updates.tagline.trim().slice(0, 140)
        : store.branding.tagline,
    logoImage:
      updates.logoImage === undefined
        ? store.branding.logoImage
        : typeof updates.logoImage === 'string' && updates.logoImage.trim()
          ? updates.logoImage.trim()
          : undefined,
    faviconImage:
      updates.faviconImage === undefined
        ? store.branding.faviconImage
        : typeof updates.faviconImage === 'string' && updates.faviconImage.trim()
          ? updates.faviconImage.trim()
          : undefined,
    primaryColor: sanitizeHexColor(
      updates.primaryColor,
      store.branding.primaryColor,
    ),
    secondaryColor: sanitizeHexColor(
      updates.secondaryColor,
      store.branding.secondaryColor,
    ),
    baseDomain:
      typeof updates.baseDomain === 'string'
        ? updates.baseDomain.trim().toLowerCase().slice(0, 120) || undefined
        : store.branding.baseDomain,
    supportEmail:
      typeof updates.supportEmail === 'string'
        ? updates.supportEmail.trim().slice(0, 120) || undefined
        : store.branding.supportEmail,
    supportWhatsapp:
      typeof updates.supportWhatsapp === 'string'
        ? updates.supportWhatsapp.trim().slice(0, 40) || undefined
        : store.branding.supportWhatsapp,
    updatedAt: new Date().toISOString(),
  };
  store.branding = next;
  persistSaasStore();
  return structuredClone(next);
}

// --- Landing Page & SEO Config ---

function sanitizeSafeHref(val: unknown, fallback: string): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim().slice(0, 300);
  if (!trimmed) return fallback;
  if (
    trimmed.startsWith('#') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://')
  ) {
    return trimmed;
  }
  return fallback;
}

export function getLandingConfig(): LandingPageConfig {
  return structuredClone(getSaasStore().landing);
}

export function isLandingBaseDomainHost(rawHost: string | null | undefined): boolean {
  const store = getSaasStore();
  if (!store.landing.serveOnBaseDomain) return false;
  const baseDomain = normalizeHostname(store.branding.baseDomain).replace(/^www\./, '');
  const incoming = normalizeHostname(rawHost).replace(/^www\./, '');
  if (!baseDomain || !incoming) return false;
  return incoming === baseDomain;
}

export function updateLandingConfig(
  updates: Partial<LandingPageConfig>,
): LandingPageConfig {
  const store = getSaasStore();
  const curr = store.landing;

  const sanitizeMetrics = (raw: unknown): LandingMetricItem[] => {
    if (!Array.isArray(raw)) return curr.metrics;
    return raw
      .slice(0, 6)
      .map((item, idx) => {
        const obj = item as Partial<LandingMetricItem>;
        return {
          id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 40) : `m-${idx + 1}`,
          value: String(obj.value ?? '').trim().slice(0, 24),
          label: String(obj.label ?? '').trim().slice(0, 120),
        };
      })
      .filter((m) => m.value && m.label);
  };

  const sanitizeFeatures = (raw: unknown): LandingFeatureItem[] => {
    if (!Array.isArray(raw)) return curr.features;
    return raw
      .slice(0, 12)
      .map((item, idx) => {
        const obj = item as Partial<LandingFeatureItem>;
        return {
          id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 40) : `feat-${idx + 1}`,
          title: String(obj.title ?? '').trim().slice(0, 100),
          description: String(obj.description ?? '').trim().slice(0, 320),
          metricLabel: obj.metricLabel ? String(obj.metricLabel).trim().slice(0, 50) : undefined,
        };
      })
      .filter((f) => f.title && f.description);
  };

  const sanitizeTestimonials = (raw: unknown): LandingTestimonialItem[] => {
    if (!Array.isArray(raw)) return curr.testimonials;
    return raw
      .slice(0, 8)
      .map((item, idx) => {
        const obj = item as Partial<LandingTestimonialItem>;
        return {
          id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 40) : `test-${idx + 1}`,
          authorName: String(obj.authorName ?? '').trim().slice(0, 80),
          authorRole: String(obj.authorRole ?? '').trim().slice(0, 80),
          restaurantName: String(obj.restaurantName ?? '').trim().slice(0, 90),
          city: obj.city ? String(obj.city).trim().slice(0, 60) : undefined,
          quote: String(obj.quote ?? '').trim().slice(0, 420),
          resultMetric: obj.resultMetric ? String(obj.resultMetric).trim().slice(0, 60) : undefined,
        };
      })
      .filter((t) => t.authorName && t.quote);
  };

  const sanitizeFaqs = (raw: unknown): LandingFaqItem[] => {
    if (!Array.isArray(raw)) return curr.faqs;
    return raw
      .slice(0, 15)
      .map((item, idx) => {
        const obj = item as Partial<LandingFaqItem>;
        return {
          id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 40) : `faq-${idx + 1}`,
          question: String(obj.question ?? '').trim().slice(0, 180),
          answer: String(obj.answer ?? '').trim().slice(0, 700),
        };
      })
      .filter((f) => f.question && f.answer);
  };

  const sanitizeCanonical = (raw: unknown): string | undefined => {
    if (typeof raw !== 'string') return curr.canonicalBaseUrl;
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (!trimmed) return undefined;
    try {
      const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return curr.canonicalBaseUrl;
      return `${parsed.protocol}//${parsed.host}`;
    } catch {
      return curr.canonicalBaseUrl;
    }
  };

  const next: LandingPageConfig = {
    ...curr,
    serveOnBaseDomain:
      typeof updates.serveOnBaseDomain === 'boolean'
        ? updates.serveOnBaseDomain
        : curr.serveOnBaseDomain,
    heroTitle:
      typeof updates.heroTitle === 'string' && updates.heroTitle.trim()
        ? updates.heroTitle.trim().slice(0, 140)
        : curr.heroTitle,
    heroSubtitle:
      typeof updates.heroSubtitle === 'string' && updates.heroSubtitle.trim()
        ? updates.heroSubtitle.trim().slice(0, 340)
        : curr.heroSubtitle,
    heroPrimaryCtaText:
      typeof updates.heroPrimaryCtaText === 'string' && updates.heroPrimaryCtaText.trim()
        ? updates.heroPrimaryCtaText.trim().slice(0, 50)
        : curr.heroPrimaryCtaText,
    heroPrimaryCtaUrl:
      updates.heroPrimaryCtaUrl !== undefined
        ? sanitizeSafeHref(updates.heroPrimaryCtaUrl, curr.heroPrimaryCtaUrl)
        : curr.heroPrimaryCtaUrl,
    heroSecondaryCtaText:
      typeof updates.heroSecondaryCtaText === 'string' && updates.heroSecondaryCtaText.trim()
        ? updates.heroSecondaryCtaText.trim().slice(0, 50)
        : curr.heroSecondaryCtaText,
    heroSecondaryCtaUrl:
      updates.heroSecondaryCtaUrl !== undefined
        ? sanitizeSafeHref(updates.heroSecondaryCtaUrl, curr.heroSecondaryCtaUrl)
        : curr.heroSecondaryCtaUrl,
    heroImage:
      updates.heroImage === undefined
        ? curr.heroImage
        : typeof updates.heroImage === 'string' && updates.heroImage.trim()
          ? updates.heroImage.trim()
          : undefined,
    secondaryImage:
      updates.secondaryImage === undefined
        ? curr.secondaryImage
        : typeof updates.secondaryImage === 'string' && updates.secondaryImage.trim()
          ? updates.secondaryImage.trim()
          : undefined,
    heroTrustItems: Array.isArray(updates.heroTrustItems)
      ? updates.heroTrustItems
          .map((t) => String(t).trim().slice(0, 90))
          .filter(Boolean)
          .slice(0, 5)
      : curr.heroTrustItems,
    metrics: updates.metrics !== undefined ? sanitizeMetrics(updates.metrics) : curr.metrics,
    capabilitiesHeading:
      typeof updates.capabilitiesHeading === 'string' && updates.capabilitiesHeading.trim()
        ? updates.capabilitiesHeading.trim().slice(0, 140)
        : curr.capabilitiesHeading,
    capabilitiesSubheading:
      typeof updates.capabilitiesSubheading === 'string'
        ? updates.capabilitiesSubheading.trim().slice(0, 300)
        : curr.capabilitiesSubheading,
    features: updates.features !== undefined ? sanitizeFeatures(updates.features) : curr.features,
    pricingHeading:
      typeof updates.pricingHeading === 'string' && updates.pricingHeading.trim()
        ? updates.pricingHeading.trim().slice(0, 140)
        : curr.pricingHeading,
    pricingSubheading:
      typeof updates.pricingSubheading === 'string'
        ? updates.pricingSubheading.trim().slice(0, 260)
        : curr.pricingSubheading,
    testimonialsHeading:
      typeof updates.testimonialsHeading === 'string' && updates.testimonialsHeading.trim()
        ? updates.testimonialsHeading.trim().slice(0, 140)
        : curr.testimonialsHeading,
    testimonials:
      updates.testimonials !== undefined
        ? sanitizeTestimonials(updates.testimonials)
        : curr.testimonials,
    faqHeading:
      typeof updates.faqHeading === 'string' && updates.faqHeading.trim()
        ? updates.faqHeading.trim().slice(0, 140)
        : curr.faqHeading,
    faqs: updates.faqs !== undefined ? sanitizeFaqs(updates.faqs) : curr.faqs,
    finalCtaTitle:
      typeof updates.finalCtaTitle === 'string' && updates.finalCtaTitle.trim()
        ? updates.finalCtaTitle.trim().slice(0, 140)
        : curr.finalCtaTitle,
    finalCtaSubtitle:
      typeof updates.finalCtaSubtitle === 'string'
        ? updates.finalCtaSubtitle.trim().slice(0, 280)
        : curr.finalCtaSubtitle,
    finalCtaButtonText:
      typeof updates.finalCtaButtonText === 'string' && updates.finalCtaButtonText.trim()
        ? updates.finalCtaButtonText.trim().slice(0, 60)
        : curr.finalCtaButtonText,
    whatsappCtaNumber:
      typeof updates.whatsappCtaNumber === 'string'
        ? updates.whatsappCtaNumber.replace(/\D/g, '').slice(0, 20) || undefined
        : curr.whatsappCtaNumber,
    whatsappCtaMessage:
      typeof updates.whatsappCtaMessage === 'string'
        ? updates.whatsappCtaMessage.trim().slice(0, 220) || undefined
        : curr.whatsappCtaMessage,
    footerLegalText:
      typeof updates.footerLegalText === 'string'
        ? updates.footerLegalText.trim().slice(0, 200) || undefined
        : curr.footerLegalText,
    seoTitle:
      typeof updates.seoTitle === 'string' && updates.seoTitle.trim()
        ? updates.seoTitle.trim().slice(0, 110)
        : curr.seoTitle,
    seoDescription:
      typeof updates.seoDescription === 'string' && updates.seoDescription.trim()
        ? updates.seoDescription.trim().slice(0, 240)
        : curr.seoDescription,
    seoKeywords: Array.isArray(updates.seoKeywords)
      ? updates.seoKeywords
          .map((k) => String(k).trim().slice(0, 60))
          .filter(Boolean)
          .slice(0, 25)
      : curr.seoKeywords,
    canonicalBaseUrl:
      updates.canonicalBaseUrl !== undefined
        ? sanitizeCanonical(updates.canonicalBaseUrl)
        : curr.canonicalBaseUrl,
    ogTitle:
      typeof updates.ogTitle === 'string'
        ? updates.ogTitle.trim().slice(0, 110) || undefined
        : curr.ogTitle,
    ogDescription:
      typeof updates.ogDescription === 'string'
        ? updates.ogDescription.trim().slice(0, 240) || undefined
        : curr.ogDescription,
    ogImage:
      updates.ogImage === undefined
        ? curr.ogImage
        : typeof updates.ogImage === 'string' && updates.ogImage.trim()
          ? updates.ogImage.trim()
          : undefined,
    twitterHandle:
      typeof updates.twitterHandle === 'string'
        ? updates.twitterHandle.trim().slice(0, 40) || undefined
        : curr.twitterHandle,
    googleSiteVerification:
      typeof updates.googleSiteVerification === 'string'
        ? updates.googleSiteVerification.trim().slice(0, 120) || undefined
        : curr.googleSiteVerification,
    robotsIndex:
      typeof updates.robotsIndex === 'boolean'
        ? updates.robotsIndex
        : curr.robotsIndex,
    organizationName:
      typeof updates.organizationName === 'string'
        ? updates.organizationName.trim().slice(0, 80) || undefined
        : curr.organizationName,
    organizationCity:
      typeof updates.organizationCity === 'string'
        ? updates.organizationCity.trim().slice(0, 80) || undefined
        : curr.organizationCity,
    organizationPhone:
      typeof updates.organizationPhone === 'string'
        ? updates.organizationPhone.trim().slice(0, 32) || undefined
        : curr.organizationPhone,
    updatedAt: new Date().toISOString(),
  };

  store.landing = next;
  persistSaasStore();
  return structuredClone(next);
}

// --- SaaS Landing Page Leads ---

export function listSaasLeads(): SaasLeadRecord[] {
  return structuredClone(getSaasStore().leads);
}

export function createSaasLead(input: {
  name: string;
  restaurantName: string;
  email: string;
  whatsapp: string;
  interestedPlan?: string;
  monthlyOrdersRange?: string;
  message?: string;
  sourcePath?: string;
}): { ok: true; lead: SaasLeadRecord } | { ok: false; error: string } {
  const name = (input.name ?? '').trim().slice(0, 80);
  const restaurantName = (input.restaurantName ?? '').trim().slice(0, 90);
  const email = (input.email ?? '').trim().toLowerCase().slice(0, 120);
  const whatsapp = (input.whatsapp ?? '').trim().slice(0, 32);

  if (name.length < 2) {
    return { ok: false, error: 'Informe seu nome.' };
  }
  if (restaurantName.length < 2) {
    return { ok: false, error: 'Informe o nome do seu restaurante.' };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: 'Informe um e-mail válido.' };
  }
  if (whatsapp.replace(/\D/g, '').length < 10) {
    return { ok: false, error: 'Informe um WhatsApp válido com DDD.' };
  }

  const lead: SaasLeadRecord = {
    id: `lead-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    name,
    restaurantName,
    email,
    whatsapp,
    interestedPlan: (input.interestedPlan ?? '').trim().slice(0, 60) || undefined,
    monthlyOrdersRange:
      (input.monthlyOrdersRange ?? '').trim().slice(0, 40) || undefined,
    message: (input.message ?? '').trim().slice(0, 500) || undefined,
    status: 'new',
    sourcePath: (input.sourcePath ?? '/landing').trim().slice(0, 80),
    createdAt: new Date().toISOString(),
  };

  const store = getSaasStore();
  store.leads = [lead, ...store.leads].slice(0, 300);
  persistSaasStore();
  return { ok: true, lead: structuredClone(lead) };
}

export function updateSaasLeadStatus(
  leadId: string,
  status: SaasLeadStatus,
): { ok: true; lead: SaasLeadRecord } | { ok: false; error: string } {
  const valid: SaasLeadStatus[] = ['new', 'contacted', 'converted', 'archived'];
  if (!valid.includes(status)) {
    return { ok: false, error: 'Status inválido.' };
  }
  const store = getSaasStore();
  const target = store.leads.find((l) => l.id === leadId);
  if (!target) {
    return { ok: false, error: 'Lead não encontrado.' };
  }
  target.status = status;
  persistSaasStore();
  return { ok: true, lead: structuredClone(target) };
}

export function deleteSaasLead(
  leadId: string,
): { ok: true } | { ok: false; error: string } {
  const store = getSaasStore();
  const before = store.leads.length;
  store.leads = store.leads.filter((l) => l.id !== leadId);
  if (store.leads.length === before) {
    return { ok: false, error: 'Lead não encontrado.' };
  }
  persistSaasStore();
  return { ok: true };
}

export function updateAsaasBillingSettings(
  updates: Partial<AsaasBillingSettings>,
): AsaasBillingSettings {
  const store = getSaasStore();
  const validTypes: AsaasBillingType[] = [
    'UNDEFINED',
    'PIX',
    'BOLETO',
    'CREDIT_CARD',
  ];
  const next: AsaasBillingSettings = {
    defaultBillingType:
      updates.defaultBillingType &&
      validTypes.includes(updates.defaultBillingType)
        ? updates.defaultBillingType
        : store.asaasSettings.defaultBillingType,
    gracePeriodDays:
      typeof updates.gracePeriodDays === 'number' &&
      Number.isFinite(updates.gracePeriodDays)
        ? Math.max(0, Math.min(30, Math.round(updates.gracePeriodDays)))
        : store.asaasSettings.gracePeriodDays,
    autoSuspendOverdue:
      typeof updates.autoSuspendOverdue === 'boolean'
        ? updates.autoSuspendOverdue
        : store.asaasSettings.autoSuspendOverdue,
    autoReactivateOnPayment:
      typeof updates.autoReactivateOnPayment === 'boolean'
        ? updates.autoReactivateOnPayment
        : store.asaasSettings.autoReactivateOnPayment,
    finePercent:
      typeof updates.finePercent === 'number' &&
      Number.isFinite(updates.finePercent)
        ? Math.max(0, Math.min(10, Number(updates.finePercent.toFixed(2))))
        : store.asaasSettings.finePercent,
    interestPercent:
      typeof updates.interestPercent === 'number' &&
      Number.isFinite(updates.interestPercent)
        ? Math.max(0, Math.min(10, Number(updates.interestPercent.toFixed(2))))
        : store.asaasSettings.interestPercent,
    billingDescriptionPrefix:
      typeof updates.billingDescriptionPrefix === 'string' &&
      updates.billingDescriptionPrefix.trim()
        ? updates.billingDescriptionPrefix.trim().slice(0, 80)
        : store.asaasSettings.billingDescriptionPrefix,
  };
  store.asaasSettings = next;
  persistSaasStore();
  return structuredClone(next);
}

// --- Plans CRUD ---

function sanitizePlanModules(raw: unknown): DeliveryModuleId[] {
  if (!Array.isArray(raw)) return ['pedidos', 'comandas', 'cardapio', 'configuracoes'];
  const valid = new Set<DeliveryModuleId>(raw.filter(isValidDeliveryModuleId));
  valid.add('configuracoes');
  return ALL_DELIVERY_MODULES.filter((m) => valid.has(m));
}

function sanitizePlanLimits(raw: Partial<SaasPlanLimits> | undefined): SaasPlanLimits {
  const parseNullableInt = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return null;
    return Math.round(n);
  };
  return {
    maxUsers: parseNullableInt(raw?.maxUsers),
    maxMenuItems: parseNullableInt(raw?.maxMenuItems),
    maxMonthlyOrders: parseNullableInt(raw?.maxMonthlyOrders),
    whatsappAiEnabled: raw?.whatsappAiEnabled !== false,
    customDomainEnabled: Boolean(raw?.customDomainEnabled),
    multiPortalEnabled: raw?.multiPortalEnabled !== false,
  };
}

export function upsertSaasPlan(
  input: Partial<SaasPlan> & { name: string },
): { ok: true; plan: SaasPlan } | { ok: false; error: string } {
  const name = (input.name ?? '').trim().slice(0, 80);
  if (name.length < 2) {
    return { ok: false, error: 'Informe um nome válido para o pacote.' };
  }
  const priceMonthly = Math.max(0, Number(input.priceMonthly) || 0);
  const validCycles: SaasBillingCycle[] = [
    'MONTHLY',
    'QUARTERLY',
    'SEMIANNUALLY',
    'YEARLY',
  ];
  const billingCycle: SaasBillingCycle =
    input.billingCycle && validCycles.includes(input.billingCycle)
      ? input.billingCycle
      : 'MONTHLY';

  const store = getSaasStore();
  const now = new Date().toISOString();
  const existing = input.id
    ? store.plans.find((p) => p.id === input.id)
    : undefined;

  const baseSlug = normalizeTenantSlug(input.slug || name);
  const plan: SaasPlan = {
    id: existing?.id ?? `plan-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    name,
    slug: baseSlug === DEFAULT_TENANT_SLUG ? `plano-${Date.now()}` : baseSlug,
    audience: (input.audience ?? '').trim().slice(0, 120),
    description: (input.description ?? '').trim().slice(0, 260),
    priceMonthly: Number(priceMonthly.toFixed(2)),
    priceYearly:
      typeof input.priceYearly === 'number' && Number.isFinite(input.priceYearly) && input.priceYearly >= 0
        ? Number(input.priceYearly.toFixed(2))
        : existing?.priceYearly,
    billingCycle,
    trialDays: Math.max(0, Math.min(90, Math.round(Number(input.trialDays) || 0))),
    highlighted: Boolean(input.highlighted),
    active: input.active !== false,
    allowedModules: sanitizePlanModules(
      input.allowedModules ?? existing?.allowedModules,
    ),
    limits: sanitizePlanLimits(input.limits ?? existing?.limits),
    highlights: Array.isArray(input.highlights)
      ? input.highlights
          .map((h) => String(h).trim())
          .filter(Boolean)
          .slice(0, 12)
      : existing?.highlights ?? [],
    sortOrder:
      typeof input.sortOrder === 'number' && Number.isFinite(input.sortOrder)
        ? Math.max(1, Math.round(input.sortOrder))
        : existing?.sortOrder ?? store.plans.length + 1,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  if (existing) {
    store.plans = store.plans
      .map((p) => (p.id === existing.id ? plan : p))
      .sort((a, b) => a.sortOrder - b.sortOrder);
  } else {
    store.plans = [...store.plans, plan].sort((a, b) => a.sortOrder - b.sortOrder);
  }
  persistSaasStore();
  return { ok: true, plan: structuredClone(plan) };
}

export function deleteSaasPlan(
  planId: string,
): { ok: true } | { ok: false; error: string } {
  const store = getSaasStore();
  if (store.plans.length <= 1) {
    return {
      ok: false,
      error: 'Mantenha pelo menos um pacote ativo na plataforma.',
    };
  }
  const linkedTenants = store.tenants.filter((t) => t.planId === planId);
  if (linkedTenants.length > 0) {
    return {
      ok: false,
      error: `Existem ${linkedTenants.length} restaurante(s) vinculados a este pacote. Migre-os para outro pacote antes de excluir.`,
    };
  }
  store.plans = store.plans.filter((p) => p.id !== planId);
  persistSaasStore();
  return { ok: true };
}

// --- Tenants CRUD & Lookup ---

export function getTenantById(tenantId: string): SaasTenant | null {
  const found = getSaasStore().tenants.find((t) => t.id === tenantId);
  return found ? structuredClone(found) : null;
}

export function getTenantBySlug(slug: string): SaasTenant | null {
  const normalized = normalizeTenantSlug(slug);
  const found = getSaasStore().tenants.find((t) => t.slug === normalized);
  return found ? structuredClone(found) : null;
}

export function findTenantByHost(rawHost: string | null | undefined): {
  tenant: SaasTenant;
  isPublicMenuHost: boolean;
} | null {
  const host = normalizeHostname(rawHost);
  if (!host) return null;
  const bare = host.replace(/^www\./, '');
  const store = getSaasStore();

  for (const tenant of store.tenants) {
    if (tenant.panelDomain) {
      const panelHost = normalizeHostname(tenant.panelDomain);
      if (panelHost && (host === panelHost || bare === panelHost)) {
        return { tenant: structuredClone(tenant), isPublicMenuHost: false };
      }
    }
    if (tenant.customDomain) {
      const menuHost = normalizeHostname(tenant.customDomain).replace(/^www\./, '');
      if (menuHost && (bare === menuHost || host === `www.${menuHost}`)) {
        return { tenant: structuredClone(tenant), isPublicMenuHost: true };
      }
    }
  }
  return null;
}

export function getTenantRuntimeContext(
  tenantSlug: string,
): TenantRuntimeContextInfo {
  const store = getSaasStore();
  const normalized = normalizeTenantSlug(tenantSlug);
  const tenant =
    store.tenants.find((t) => t.slug === normalized) ??
    store.tenants.find((t) => t.slug === DEFAULT_TENANT_SLUG) ??
    store.tenants[0];

  const plan =
    store.plans.find((p) => p.id === tenant?.planId) ??
    store.plans[store.plans.length - 1];

  const effectiveModules = plan
    ? [...plan.allowedModules]
    : [...ALL_DELIVERY_MODULES];

  const status: TenantSubscriptionStatus = tenant?.status ?? 'active';
  const isSuspended =
    !tenant?.isPrimary &&
    (status === 'suspended' ||
      status === 'canceled' ||
      (status === 'overdue' && store.asaasSettings.autoSuspendOverdue));

  return {
    tenantId: tenant?.id ?? 'tenant-default',
    slug: tenant?.slug ?? DEFAULT_TENANT_SLUG,
    name: tenant?.name ?? 'Restaurante',
    status,
    planId: plan?.id ?? 'plan-enterprise',
    planName: plan?.name ?? 'Enterprise',
    allowedModules: effectiveModules,
    limits: plan?.limits ?? {
      maxUsers: null,
      maxMenuItems: null,
      maxMonthlyOrders: null,
      whatsappAiEnabled: true,
      customDomainEnabled: true,
      multiPortalEnabled: true,
    },
    trialEndsAt: tenant?.trialEndsAt,
    lastInvoiceUrl: tenant?.asaas?.lastInvoiceUrl,
    nextDueDate: tenant?.asaas?.nextDueDate,
    isSuspended,
    customDomain: tenant?.customDomain,
    panelDomain: tenant?.panelDomain,
  };
}

function validateTenantDomains(input: {
  customDomain?: string;
  panelDomain?: string;
  excludeTenantId?: string;
}):
  | { ok: true; customDomain?: string; panelDomain?: string }
  | { ok: false; error: string } {
  const menuCheck = sanitizeCustomDomainInput(input.customDomain);
  if (!menuCheck.ok) {
    return { ok: false, error: `Domínio do cardápio: ${menuCheck.error}` };
  }
  const panelCheck = sanitizeCustomDomainInput(input.panelDomain);
  if (!panelCheck.ok) {
    return { ok: false, error: `Domínio do painel: ${panelCheck.error}` };
  }

  const customDomain = menuCheck.hostname;
  const panelDomain = panelCheck.hostname;
  const bareMenu = customDomain?.replace(/^www\./, '');
  const barePanel = panelDomain?.replace(/^www\./, '');

  if (bareMenu && barePanel && bareMenu === barePanel) {
    return {
      ok: false,
      error:
        'O domínio do cardápio e o domínio do painel não podem ser idênticos (use por exemplo meurestaurante.com.br para o cardápio e painel.meurestaurante.com.br para o painel).',
    };
  }

  const store = getSaasStore();
  const platformBase = normalizeHostname(
    store.branding.baseDomain || 'gastroo.com.br',
  ).replace(/^www\./, '');
  const reservedPlatformHosts = new Set(
    platformBase
      ? [platformBase, `www.${platformBase}`, `painel.${platformBase}`]
      : [],
  );

  if (
    customDomain &&
    (reservedPlatformHosts.has(customDomain) ||
      (bareMenu && reservedPlatformHosts.has(bareMenu)))
  ) {
    return {
      ok: false,
      error: `O domínio "${customDomain}" é reservado para a plataforma ${store.branding.platformName}. Informe o domínio próprio do restaurante.`,
    };
  }
  if (
    panelDomain &&
    (reservedPlatformHosts.has(panelDomain) ||
      (barePanel && reservedPlatformHosts.has(barePanel)))
  ) {
    return {
      ok: false,
      error: `O domínio "${panelDomain}" é reservado para a plataforma ${store.branding.platformName}. Informe o subdomínio próprio do restaurante.`,
    };
  }

  for (const existing of store.tenants) {
    if (input.excludeTenantId && existing.id === input.excludeTenantId) {
      continue;
    }
    const existingMenu = existing.customDomain
      ? normalizeHostname(existing.customDomain).replace(/^www\./, '')
      : '';
    const existingPanel = existing.panelDomain
      ? normalizeHostname(existing.panelDomain).replace(/^www\./, '')
      : '';

    if (bareMenu && (bareMenu === existingMenu || bareMenu === existingPanel)) {
      return {
        ok: false,
        error: `O domínio "${customDomain}" já está em uso por outro restaurante.`,
      };
    }
    if (
      barePanel &&
      (barePanel === existingMenu || barePanel === existingPanel)
    ) {
      return {
        ok: false,
        error: `O domínio "${panelDomain}" já está em uso por outro restaurante.`,
      };
    }
  }

  return { ok: true, customDomain, panelDomain };
}

export function updateTenantOwnDomains(
  tenantSlug: string,
  input: {
    customDomain?: string;
    panelDomain?: string;
  },
):
  | { ok: true; tenant: SaasTenant; context: TenantRuntimeContextInfo }
  | { ok: false; error: string; status?: number } {
  const store = getSaasStore();
  const normalized = normalizeTenantSlug(tenantSlug);
  const target = store.tenants.find((t) => t.slug === normalized);
  if (!target) {
    return { ok: false, error: 'Restaurante não encontrado.', status: 404 };
  }

  const plan = store.plans.find((p) => p.id === target.planId);
  const canUseCustomDomain =
    Boolean(target.isPrimary) || Boolean(plan?.limits.customDomainEnabled);
  const wantsAnyDomain = Boolean(
    (input.customDomain ?? '').trim() || (input.panelDomain ?? '').trim(),
  );

  if (wantsAnyDomain && !canUseCustomDomain) {
    return {
      ok: false,
      error: `O pacote atual (${plan?.name ?? 'básico'}) não inclui domínio próprio. Faça upgrade de pacote ou solicite ao administrador da plataforma.`,
      status: 403,
    };
  }

  const result = updateSaasTenant(target.id, {
    customDomain: input.customDomain ?? '',
    panelDomain: input.panelDomain ?? '',
  });
  if (!result.ok) {
    return { ok: false, error: result.error, status: 400 };
  }

  return {
    ok: true,
    tenant: result.tenant,
    context: getTenantRuntimeContext(result.tenant.slug),
  };
}

export function createSaasTenant(input: {
  name: string;
  slug: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone?: string;
  cpfCnpj?: string;
  customDomain?: string;
  panelDomain?: string;
  planId: string;
  status?: TenantSubscriptionStatus;
  billingType?: AsaasBillingType;
  monthlyPriceOverride?: number;
  notes?: string;
}): { ok: true; tenant: SaasTenant } | { ok: false; error: string } {
  const store = getSaasStore();
  const name = (input.name ?? '').trim().slice(0, 80);
  if (name.length < 2) {
    return { ok: false, error: 'Informe o nome do restaurante.' };
  }

  const normalizedSlug = normalizeTenantSlug(input.slug || name);
  if (!isValidCustomTenantSlug(normalizedSlug)) {
    return {
      ok: false,
      error:
        'Slug inválido. Use apenas letras minúsculas, números e hífen (ex.: sabor-real).',
    };
  }
  if (store.tenants.some((t) => t.slug === normalizedSlug)) {
    return {
      ok: false,
      error: `Já existe um restaurante cadastrado com o endereço "${normalizedSlug}".`,
    };
  }

  const ownerName = (input.ownerName ?? '').trim().slice(0, 80);
  const ownerEmail = (input.ownerEmail ?? '').trim().toLowerCase().slice(0, 120);
  if (ownerName.length < 2 || ownerEmail.length < 4) {
    return {
      ok: false,
      error: 'Informe o nome e o e-mail do responsável pelo restaurante.',
    };
  }

  const plan = store.plans.find((p) => p.id === input.planId) ?? store.plans[0];
  if (!plan) {
    return { ok: false, error: 'Pacote selecionado não encontrado.' };
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const status: TenantSubscriptionStatus =
    input.status ?? (plan.trialDays > 0 ? 'trial' : 'active');

  const trialEndsAt =
    status === 'trial' && plan.trialDays > 0
      ? new Date(now.getTime() + plan.trialDays * 86400000).toISOString()
      : undefined;

  const validatedDomains = validateTenantDomains({
    customDomain: input.customDomain,
    panelDomain: input.panelDomain,
  });
  if (!validatedDomains.ok) {
    return validatedDomains;
  }

  const tenant: SaasTenant = {
    id: `tenant-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    slug: normalizedSlug,
    name,
    ownerName,
    ownerEmail,
    ownerPhone: (input.ownerPhone ?? '').trim().slice(0, 32),
    cpfCnpj: (input.cpfCnpj ?? '').replace(/\D/g, '').slice(0, 18) || undefined,
    customDomain: validatedDomains.customDomain,
    panelDomain: validatedDomains.panelDomain,
    planId: plan.id,
    status,
    trialEndsAt,
    monthlyPriceOverride:
      typeof input.monthlyPriceOverride === 'number' &&
      Number.isFinite(input.monthlyPriceOverride) &&
      input.monthlyPriceOverride >= 0
        ? Number(input.monthlyPriceOverride.toFixed(2))
        : undefined,
    asaas: {
      billingType: input.billingType ?? store.asaasSettings.defaultBillingType,
    },
    notes: (input.notes ?? '').trim().slice(0, 300) || undefined,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  store.tenants = [tenant, ...store.tenants];
  persistSaasStore();
  return { ok: true, tenant: structuredClone(tenant) };
}

export function updateSaasTenant(
  tenantId: string,
  updates: Partial<{
    name: string;
    ownerName: string;
    ownerEmail: string;
    ownerPhone: string;
    cpfCnpj: string;
    customDomain: string;
    panelDomain: string;
    planId: string;
    status: TenantSubscriptionStatus;
    monthlyPriceOverride: number | null;
    notes: string;
    asaas: Partial<SaasTenant['asaas']>;
  }>,
): { ok: true; tenant: SaasTenant } | { ok: false; error: string } {
  const store = getSaasStore();
  const target = store.tenants.find((t) => t.id === tenantId);
  if (!target) {
    return { ok: false, error: 'Restaurante não encontrado.' };
  }

  const validStatuses: TenantSubscriptionStatus[] = [
    'trial',
    'active',
    'overdue',
    'suspended',
    'canceled',
  ];

  if (updates.planId && !store.plans.some((p) => p.id === updates.planId)) {
    return { ok: false, error: 'Pacote informado não existe.' };
  }

  const nextCustomDomainRaw =
    'customDomain' in updates ? updates.customDomain : target.customDomain;
  const nextPanelDomainRaw =
    'panelDomain' in updates ? updates.panelDomain : target.panelDomain;

  const validatedDomains = validateTenantDomains({
    customDomain: nextCustomDomainRaw,
    panelDomain: nextPanelDomainRaw,
    excludeTenantId: target.id,
  });
  if (!validatedDomains.ok) {
    return validatedDomains;
  }

  const updated: SaasTenant = {
    ...target,
    name:
      typeof updates.name === 'string' && updates.name.trim().length >= 2
        ? updates.name.trim().slice(0, 80)
        : target.name,
    ownerName:
      typeof updates.ownerName === 'string' && updates.ownerName.trim().length >= 2
        ? updates.ownerName.trim().slice(0, 80)
        : target.ownerName,
    ownerEmail:
      typeof updates.ownerEmail === 'string' && updates.ownerEmail.trim().length >= 4
        ? updates.ownerEmail.trim().toLowerCase().slice(0, 120)
        : target.ownerEmail,
    ownerPhone:
      typeof updates.ownerPhone === 'string'
        ? updates.ownerPhone.trim().slice(0, 32)
        : target.ownerPhone,
    cpfCnpj:
      typeof updates.cpfCnpj === 'string'
        ? updates.cpfCnpj.replace(/\D/g, '').slice(0, 18) || undefined
        : target.cpfCnpj,
    customDomain: validatedDomains.customDomain,
    panelDomain: validatedDomains.panelDomain,
    planId: updates.planId ?? target.planId,
    status:
      updates.status && validStatuses.includes(updates.status)
        ? target.isPrimary && updates.status === 'suspended'
          ? target.status
          : updates.status
        : target.status,
    monthlyPriceOverride:
      updates.monthlyPriceOverride === null
        ? undefined
        : typeof updates.monthlyPriceOverride === 'number' &&
            Number.isFinite(updates.monthlyPriceOverride) &&
            updates.monthlyPriceOverride >= 0
          ? Number(updates.monthlyPriceOverride.toFixed(2))
          : target.monthlyPriceOverride,
    notes:
      typeof updates.notes === 'string'
        ? updates.notes.trim().slice(0, 300) || undefined
        : target.notes,
    asaas: updates.asaas ? { ...target.asaas, ...updates.asaas } : target.asaas,
    updatedAt: new Date().toISOString(),
  };

  store.tenants = store.tenants.map((t) => (t.id === tenantId ? updated : t));
  persistSaasStore();
  return { ok: true, tenant: structuredClone(updated) };
}

export function deleteSaasTenant(
  tenantId: string,
): { ok: true } | { ok: false; error: string } {
  const store = getSaasStore();
  const target = store.tenants.find((t) => t.id === tenantId);
  if (!target) {
    return { ok: false, error: 'Restaurante não encontrado.' };
  }
  if (target.isPrimary || target.slug === DEFAULT_TENANT_SLUG) {
    return {
      ok: false,
      error: 'O restaurante principal da instalação não pode ser excluído.',
    };
  }
  store.tenants = store.tenants.filter((t) => t.id !== tenantId);
  persistSaasStore();
  return { ok: true };
}

export function recordSaasInvoice(invoice: SaasInvoiceRecord): SaasInvoiceRecord {
  const store = getSaasStore();
  const existingIdx = store.invoices.findIndex(
    (inv) =>
      inv.id === invoice.id ||
      (invoice.asaasPaymentId && inv.asaasPaymentId === invoice.asaasPaymentId),
  );
  if (existingIdx >= 0) {
    store.invoices[existingIdx] = {
      ...store.invoices[existingIdx],
      ...invoice,
    };
  } else {
    store.invoices = [invoice, ...store.invoices].slice(0, 300);
  }
  persistSaasStore();
  return invoice;
}

export function appendAsaasWebhookLog(log: AsaasWebhookEventLog): void {
  const store = getSaasStore();
  store.webhookLogs = [log, ...store.webhookLogs].slice(0, 120);
  persistSaasStore();
}

export function getSaasPlatformSummary(): SaasPlatformPublicSummary {
  const store = getSaasStore();
  const envStatus = getAsaasEnvConfig();
  return {
    branding: structuredClone(store.branding),
    landing: structuredClone(store.landing),
    plans: structuredClone(store.plans),
    tenants: structuredClone(store.tenants),
    invoices: structuredClone(store.invoices),
    webhookLogs: structuredClone(store.webhookLogs),
    leads: structuredClone(store.leads),
    asaasSettings: structuredClone(store.asaasSettings),
    asaasEnvStatus: {
      configured: envStatus.configured,
      environment: envStatus.environment,
      webhookTokenConfigured: envStatus.webhookTokenConfigured,
      baseUrl: envStatus.baseUrl,
    },
  };
}

// --- Super Admin Authentication ---

export function isSuperAdminSetupRequired(): boolean {
  const envCfg = getEnvSuperAdminConfig();
  if (envCfg.configured) return false;
  return !getSaasStore().superAdmin;
}

function createSuperAdminToken(input: {
  id: string;
  tokenVersion: number;
}): string {
  const payload: SuperAdminTokenPayload = {
    sub: input.id,
    scope: 'gastroo_super_admin',
    ver: input.tokenVersion,
    exp: Math.floor(Date.now() / 1000) + SUPER_ADMIN_SESSION_TTL,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64url',
  );
  const sig = crypto
    .createHmac('sha256', getSuperSigningSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySuperAdminToken(token: string): SuperAdminPublic | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expected = crypto
    .createHmac('sha256', getSuperSigningSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  let payload: SuperAdminTokenPayload;
  try {
    payload = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as SuperAdminTokenPayload;
  } catch {
    return null;
  }

  if (
    !payload ||
    payload.scope !== 'gastroo_super_admin' ||
    typeof payload.exp !== 'number' ||
    payload.exp < Math.floor(Date.now() / 1000)
  ) {
    return null;
  }

  if (payload.sub === 'env-super-admin') {
    const envCfg = getEnvSuperAdminConfig();
    if (!envCfg.configured) return null;
    return {
      id: 'env-super-admin',
      name: envCfg.name,
      email: envCfg.email,
      isEnvSuperAdmin: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
  }

  const record = getSaasStore().superAdmin;
  if (!record || record.id !== payload.sub || record.tokenVersion !== payload.ver) {
    return null;
  }
  return {
    id: record.id,
    name: record.name,
    email: record.email,
    createdAt: record.createdAt,
    lastLoginAt: record.lastLoginAt,
  };
}

export function claimInitialSuperAdmin(input: {
  name: string;
  email: string;
  password: string;
}):
  | { ok: true; user: SuperAdminPublic; token: string }
  | { ok: false; error: string; status: number } {
  const envCfg = getEnvSuperAdminConfig();
  if (envCfg.configured) {
    return {
      ok: false,
      error: 'O Administrador Geral já está configurado nas variáveis do servidor.',
      status: 403,
    };
  }
  const store = getSaasStore();
  if (store.superAdmin) {
    return {
      ok: false,
      error: 'A conta de Administrador Geral já foi configurada.',
      status: 403,
    };
  }
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const password = input.password;
  if (name.length < 2 || name.length > 80) {
    return { ok: false, error: 'Informe um nome válido.', status: 400 };
  }
  if (email.length < 3 || email.length > 120) {
    return { ok: false, error: 'Informe um e-mail válido.', status: 400 };
  }
  if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
    return {
      ok: false,
      error: 'A senha deve ter entre 6 e 128 caracteres.',
      status: 400,
    };
  }
  const now = new Date().toISOString();
  const record: SuperAdminRecord = {
    id: `super-${Date.now()}`,
    name,
    email,
    passwordHash: hashSuperPassword(password),
    tokenVersion: 1,
    createdAt: now,
    lastLoginAt: now,
  };
  store.superAdmin = record;
  persistSaasStore();

  const token = createSuperAdminToken({
    id: record.id,
    tokenVersion: record.tokenVersion,
  });
  return {
    ok: true,
    user: {
      id: record.id,
      name: record.name,
      email: record.email,
      createdAt: record.createdAt,
      lastLoginAt: record.lastLoginAt,
    },
    token,
  };
}

export function loginSuperAdmin(input: {
  identifier: string;
  password: string;
}):
  | { ok: true; user: SuperAdminPublic; token: string }
  | { ok: false; error: string; status: number } {
  const identifier = input.identifier.trim().toLowerCase();
  const password = input.password;
  if (!identifier || !password) {
    return { ok: false, error: 'Informe e-mail e senha.', status: 400 };
  }

  const envCfg = getEnvSuperAdminConfig();
  if (
    envCfg.configured &&
    (identifier === envCfg.email || identifier === 'master' || identifier === 'admin')
  ) {
    if (
      !globalThis.__gastrooEnvSuperHashCache ||
      globalThis.__gastrooEnvSuperHashCache.raw !== envCfg.password
    ) {
      globalThis.__gastrooEnvSuperHashCache = {
        raw: envCfg.password,
        hash: hashSuperPassword(envCfg.password),
      };
    }
    if (verifySuperPassword(password, globalThis.__gastrooEnvSuperHashCache.hash)) {
      const token = createSuperAdminToken({
        id: 'env-super-admin',
        tokenVersion: 1,
      });
      return {
        ok: true,
        user: {
          id: 'env-super-admin',
          name: envCfg.name,
          email: envCfg.email,
          isEnvSuperAdmin: true,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        token,
      };
    }
    return { ok: false, error: 'Credenciais inválidas.', status: 401 };
  }

  const store = getSaasStore();
  const record = store.superAdmin;
  if (!record || record.email.toLowerCase() !== identifier) {
    return { ok: false, error: 'Credenciais inválidas.', status: 401 };
  }
  if (!verifySuperPassword(password, record.passwordHash)) {
    return { ok: false, error: 'Credenciais inválidas.', status: 401 };
  }

  record.lastLoginAt = new Date().toISOString();
  persistSaasStore();
  const token = createSuperAdminToken({
    id: record.id,
    tokenVersion: record.tokenVersion,
  });
  return {
    ok: true,
    user: {
      id: record.id,
      name: record.name,
      email: record.email,
      createdAt: record.createdAt,
      lastLoginAt: record.lastLoginAt,
    },
    token,
  };
}

export function setSuperAdminCookie(response: NextResponse, token: string): void {
  const cookieValue = [
    `${SUPER_ADMIN_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${SUPER_ADMIN_SESSION_TTL}`,
    'HttpOnly',
    'Secure',
    'SameSite=None',
    'Partitioned',
  ].join('; ');
  response.headers.append('Set-Cookie', cookieValue);
}

export function clearSuperAdminCookie(response: NextResponse): void {
  const cookieValue = [
    `${SUPER_ADMIN_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    'Secure',
    'SameSite=None',
    'Partitioned',
  ].join('; ');
  response.headers.append('Set-Cookie', cookieValue);
}

function isSafeMutationOrigin(req: NextRequest): boolean {
  const xrw = req.headers.get('x-requested-with');
  if (xrw && xrw.trim().length > 0) return true;
  const origin = req.headers.get('origin');
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const forwardedHost = (req.headers.get('x-forwarded-host') ?? '')
      .split(',')[0]
      ?.trim()
      .toLowerCase();
    const directHost = (req.headers.get('host') ?? '').trim().toLowerCase();
    return (
      (forwardedHost.length > 0 && originHost === forwardedHost) ||
      (directHost.length > 0 && originHost === directHost)
    );
  } catch {
    return false;
  }
}

export function authenticateSuperAdminRequest(req: NextRequest): {
  user: SuperAdminPublic | null;
  source: 'bearer' | 'cookie' | null;
  token?: string;
} {
  const authHeader = req.headers.get('authorization') ?? '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    const user = verifySuperAdminToken(bearer);
    if (user) return { user, source: 'bearer', token: bearer };
  }
  const cookieToken = req.cookies.get(SUPER_ADMIN_COOKIE_NAME)?.value?.trim();
  if (cookieToken) {
    const user = verifySuperAdminToken(cookieToken);
    if (user) return { user, source: 'cookie', token: cookieToken };
  }
  return { user: null, source: null };
}

export function requireSuperAdmin(
  req: NextRequest,
):
  | { ok: true; user: SuperAdminPublic }
  | { ok: false; response: NextResponse } {
  const { user, source } = authenticateSuperAdminRequest(req);
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          ok: false,
          error: 'Acesso restrito ao Administrador Geral Gastroo.',
        },
        { status: 401 },
      ),
    };
  }
  const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(
    req.method.toUpperCase(),
  );
  if (isMutation && source === 'cookie' && !isSafeMutationOrigin(req)) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: 'Origem da requisição não autorizada.' },
        { status: 403 },
      ),
    };
  }
  return { ok: true, user };
}
