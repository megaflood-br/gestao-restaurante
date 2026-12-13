import fs from 'node:fs';
import path from 'node:path';
import { INITIAL_DELIVERY_STATE } from '@/lib/delivery-seed';
import {
  DEFAULT_TENANT_SLUG,
  getCurrentTenantSlug,
  normalizeTenantSlug,
} from '@/lib/tenant-context';
import type { DeliveryStoreState, EvolutionTemplates } from '@/types/delivery';

const STORE_DATA_DIR = path.resolve(process.cwd(), '.data');
const TENANTS_DATA_DIR = path.resolve(STORE_DATA_DIR, 'tenants');
const DEFAULT_STORE_FILE = path.resolve(STORE_DATA_DIR, 'delivery-store.json');

function resolveTenantStoreFile(tenantSlug: string): string {
  const safeSlug = normalizeTenantSlug(tenantSlug);
  if (safeSlug === DEFAULT_TENANT_SLUG) {
    return DEFAULT_STORE_FILE;
  }
  const tenantDir = path.resolve(TENANTS_DATA_DIR, safeSlug);
  if (!tenantDir.startsWith(TENANTS_DATA_DIR + path.sep)) {
    return DEFAULT_STORE_FILE;
  }
  return path.resolve(tenantDir, 'delivery-store.json');
}

function loadDeliveryStoreFromDisk(tenantSlug: string): DeliveryStoreState | null {
  try {
    const filePath = resolveTenantStoreFile(tenantSlug);
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as DeliveryStoreState;
    if (parsed && parsed.store && Array.isArray(parsed.orders)) {
      return parsed;
    }
  } catch {
    // Ignore disk read errors and fall back to seed
  }
  return null;
}

function getTenantStoresMap(): Map<string, DeliveryStoreState> {
  if (!globalThis.__deliveryTenantStores) {
    globalThis.__deliveryTenantStores = new Map();
    if (globalThis.__deliveryPlatformStore) {
      globalThis.__deliveryTenantStores.set(
        DEFAULT_TENANT_SLUG,
        globalThis.__deliveryPlatformStore,
      );
    }
  }
  return globalThis.__deliveryTenantStores;
}

export function persistDeliveryStore(explicitTenantSlug?: string): void {
  const slug = normalizeTenantSlug(explicitTenantSlug ?? getCurrentTenantSlug());
  const stores = getTenantStoresMap();
  const state = stores.get(slug);
  if (!state) return;
  try {
    const filePath = resolveTenantStoreFile(slug);
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(filePath, JSON.stringify(state), 'utf8');
  } catch {
    // Ignore read-only filesystem errors
  }
}

export interface RuntimeApiCredentials {
  evolutionApiUrl: string;
  evolutionApiKey: string;
  openAiApiKey: string;
  openAiModel: string;
  googleMapsApiKey?: string;
}

declare global {
  var __deliveryPlatformStore: DeliveryStoreState | undefined;
  var __deliveryTenantStores: Map<string, DeliveryStoreState> | undefined;
  var __deliveryApiCredentials: RuntimeApiCredentials | undefined;
}

function sanitizeEnvValue(val: string | undefined, placeholders: string[]): string {
  const trimmed = (val ?? '').trim();
  if (!trimmed) return '';
  if (placeholders.some((p) => trimmed.includes(p))) return '';
  return trimmed;
}

export function getGoogleMapsApiKey(): string {
  const runtime = getRuntimeApiCredentials();
  if (runtime.googleMapsApiKey) return runtime.googleMapsApiKey;

  const envCandidates = [
    process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY,
    process.env.GOOGLE_MAPS_API_KEY,
    (globalThis as Record<string, unknown>).GOOGLE_MAPS_API_KEY as string | undefined,
  ];
  for (const candidate of envCandidates) {
    const clean = sanitizeEnvValue(candidate, ['MY_GOOGLE_MAPS_API_KEY']);
    if (clean) return clean;
  }
  return '';
}

export function getRuntimeApiCredentials(): RuntimeApiCredentials {
  if (!globalThis.__deliveryApiCredentials) {
    globalThis.__deliveryApiCredentials = {
      evolutionApiUrl: sanitizeEnvValue(process.env.EVOLUTION_API_URL, [
        'sua-evolution-api.com',
      ]).replace(/\/+$/, ''),
      evolutionApiKey: sanitizeEnvValue(process.env.EVOLUTION_API_KEY, [
        'SUA_CHAVE_EVOLUTION',
      ]),
      openAiApiKey: sanitizeEnvValue(process.env.OPENAI_API_KEY, [
        'MY_OPENAI_API_KEY',
      ]),
      openAiModel: (process.env.OPENAI_MODEL ?? 'gpt-4o-mini').trim() || 'gpt-4o-mini',
      googleMapsApiKey: sanitizeEnvValue(
        process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY,
        ['MY_GOOGLE_MAPS_API_KEY'],
      ),
    };
  }
  return globalThis.__deliveryApiCredentials;
}

export function updateRuntimeApiCredentials(
  updates: Partial<RuntimeApiCredentials> & {
    clearEvolutionKey?: boolean;
    clearOpenAiKey?: boolean;
    clearGoogleMapsKey?: boolean;
  },
): RuntimeApiCredentials {
  const current = getRuntimeApiCredentials();
  const next: RuntimeApiCredentials = {
    evolutionApiUrl:
      typeof updates.evolutionApiUrl === 'string'
        ? updates.evolutionApiUrl.trim().replace(/\/+$/, '')
        : current.evolutionApiUrl,
    evolutionApiKey: updates.clearEvolutionKey
      ? ''
      : typeof updates.evolutionApiKey === 'string' && updates.evolutionApiKey.trim()
        ? updates.evolutionApiKey.trim()
        : current.evolutionApiKey,
    openAiApiKey: updates.clearOpenAiKey
      ? ''
      : typeof updates.openAiApiKey === 'string' && updates.openAiApiKey.trim()
        ? updates.openAiApiKey.trim()
        : current.openAiApiKey,
    openAiModel:
      typeof updates.openAiModel === 'string' && updates.openAiModel.trim()
        ? updates.openAiModel.trim()
        : current.openAiModel,
    googleMapsApiKey: updates.clearGoogleMapsKey
      ? ''
      : typeof updates.googleMapsApiKey === 'string' && updates.googleMapsApiKey.trim()
        ? updates.googleMapsApiKey.trim()
        : current.googleMapsApiKey,
  };
  globalThis.__deliveryApiCredentials = next;
  return next;
}

export function maskSecret(secret: string): string {
  const clean = secret.trim();
  if (!clean) return '';
  if (clean.length <= 8) return '••••' + clean.slice(-2);
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

export function getDeliveryStore(explicitTenantSlug?: string): DeliveryStoreState {
  const slug = normalizeTenantSlug(explicitTenantSlug ?? getCurrentTenantSlug());
  const stores = getTenantStoresMap();
  let state = stores.get(slug);
  if (!state) {
    state =
      loadDeliveryStoreFromDisk(slug) ?? structuredClone(INITIAL_DELIVERY_STATE);
    stores.set(slug, state);
    if (slug === DEFAULT_TENANT_SLUG) {
      globalThis.__deliveryPlatformStore = state;
    }
  }
  return state;
}

export function provisionTenantDeliveryStore(params: {
  tenantSlug: string;
  storeName: string;
  phone?: string;
  seedDemoCatalog?: boolean;
}): DeliveryStoreState {
  const slug = normalizeTenantSlug(params.tenantSlug);
  const base = structuredClone(INITIAL_DELIVERY_STATE);
  const next = params.seedDemoCatalog
    ? {
        ...base,
        store: {
          ...base.store,
          name: params.storeName.trim() || base.store.name,
          phone: params.phone?.trim() || base.store.phone,
          evolution: {
            ...base.store.evolution,
            instanceName: slug,
            connectionStatus: 'desconectado' as const,
            templates: syncStoreNameInTemplates(
              base.store.evolution.templates,
              params.storeName.trim() || base.store.name,
              base.store.name,
            ),
            humanHandoffPhones: [],
            optOutPhones: [],
          },
        },
        orders: [],
        whatsappLogs: [],
        stockMovements: [],
        financialEntries: [],
        recurringExpenses: [],
        courierSettlements: [],
        checklistRuns: [],
        wasteLogs: [],
        customers: [],
        loyaltyTransactions: [],
        staffTasks: [],
        employeeLedger: [],
        cleanResetAt: new Date().toISOString(),
      }
    : createCleanDeliveryState(base, {
        storeName: params.storeName,
        clearCatalogAndStock: true,
        clearTeam: true,
      });

  if (params.phone?.trim()) {
    next.store.phone = params.phone.trim();
  }
  next.store.evolution.instanceName = slug;
  next.store.evolution.connectionStatus = 'desconectado';

  const stores = getTenantStoresMap();
  stores.set(slug, next);
  persistDeliveryStore(slug);
  return next;
}

export function resetDeliveryStore(explicitTenantSlug?: string): DeliveryStoreState {
  const slug = normalizeTenantSlug(explicitTenantSlug ?? getCurrentTenantSlug());
  const fresh = structuredClone(INITIAL_DELIVERY_STATE);
  getTenantStoresMap().set(slug, fresh);
  if (slug === DEFAULT_TENANT_SLUG) {
    globalThis.__deliveryPlatformStore = fresh;
  }
  persistDeliveryStore(slug);
  return fresh;
}

export interface CleanWorkspaceOptions {
  storeName?: string;
  clearCatalogAndStock?: boolean;
  clearTeam?: boolean;
}

export function syncStoreNameInTemplates(
  templates: EvolutionTemplates,
  nextStoreName: string,
  previousStoreName?: string,
): EvolutionTemplates {
  const cleanNext = nextStoreName.trim();
  if (!cleanNext) return templates;
  const replaceBrand = (text: string): string => {
    let out = text
      .replace(/Casa do Tempero\s*[—-]\s*Cozinha Executiva/gi, cleanNext)
      .replace(/Casa do Tempero/gi, cleanNext);
    if (
      previousStoreName &&
      previousStoreName.trim().length >= 2 &&
      previousStoreName.trim() !== cleanNext
    ) {
      out = out.split(previousStoreName.trim()).join(cleanNext);
    }
    return out;
  };
  return {
    boasVindas: replaceBrand(templates.boasVindas),
    pendente: replaceBrand(templates.pendente),
    preparo: replaceBrand(templates.preparo),
    pronto: replaceBrand(templates.pronto),
    entrega: replaceBrand(templates.entrega),
    finalizado: replaceBrand(templates.finalizado),
  };
}

export function createCleanDeliveryState(
  current: DeliveryStoreState,
  options: CleanWorkspaceOptions = {},
): DeliveryStoreState {
  const clearCatalogAndStock = options.clearCatalogAndStock !== false;
  const clearTeam = options.clearTeam !== false;
  const nextStoreName =
    typeof options.storeName === 'string' && options.storeName.trim().length >= 2
      ? options.storeName.trim().slice(0, 80)
      : current.store.name;

  return {
    store: {
      ...structuredClone(current.store),
      name: nextStoreName,
      evolution: {
        ...structuredClone(current.store.evolution),
        templates: syncStoreNameInTemplates(
          structuredClone(current.store.evolution.templates),
          nextStoreName,
          current.store.name,
        ),
        humanHandoffPhones: [],
        optOutPhones: [],
      },
    },
    categories: clearCatalogAndStock ? [] : structuredClone(current.categories),
    menuItems: clearCatalogAndStock ? [] : structuredClone(current.menuItems),
    coupons: clearCatalogAndStock ? [] : structuredClone(current.coupons),
    ingredients: clearCatalogAndStock ? [] : structuredClone(current.ingredients),
    orders: [],
    whatsappLogs: [],
    stockMovements: [],
    financialEntries: [],
    recurringExpenses: [],
    courierSettlements: [],
    checklistRuns: [],
    wasteLogs: [],
    customers: [],
    loyaltyConfig: structuredClone(current.loyaltyConfig),
    loyaltyPromotions: clearCatalogAndStock
      ? []
      : structuredClone(current.loyaltyPromotions),
    loyaltyRewards: clearCatalogAndStock
      ? []
      : structuredClone(current.loyaltyRewards),
    loyaltyTransactions: [],
    couriers: clearTeam
      ? []
      : structuredClone(current.couriers).map((c) => ({
          ...c,
          deliveriesToday: 0,
        })),
    checklistTemplates: clearTeam
      ? []
      : structuredClone(current.checklistTemplates),
    employees: clearTeam ? [] : structuredClone(current.employees),
    staffTasks: [],
    employeeLedger: [],
    cleanResetAt: new Date().toISOString(),
  };
}

export function clearDeliveryStore(
  options: CleanWorkspaceOptions = {},
  explicitTenantSlug?: string,
): DeliveryStoreState {
  const slug = normalizeTenantSlug(explicitTenantSlug ?? getCurrentTenantSlug());
  const current = getDeliveryStore(slug);
  const clean = createCleanDeliveryState(current, options);
  getTenantStoresMap().set(slug, clean);
  if (slug === DEFAULT_TENANT_SLUG) {
    globalThis.__deliveryPlatformStore = clean;
  }
  persistDeliveryStore(slug);
  return clean;
}
