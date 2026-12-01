import fs from 'node:fs';
import path from 'node:path';
import { INITIAL_DELIVERY_STATE } from '@/lib/delivery-seed';
import type { DeliveryStoreState, EvolutionTemplates } from '@/types/delivery';

const STORE_DATA_DIR = path.join(process.cwd(), '.data');
const STORE_DATA_FILE = path.join(STORE_DATA_DIR, 'delivery-store.json');

function loadDeliveryStoreFromDisk(): DeliveryStoreState | null {
  try {
    if (!fs.existsSync(STORE_DATA_FILE)) return null;
    const raw = fs.readFileSync(STORE_DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw) as DeliveryStoreState;
    if (parsed && parsed.store && Array.isArray(parsed.orders)) {
      return parsed;
    }
  } catch {
    // Ignore disk read errors and fall back to seed
  }
  return null;
}

export function persistDeliveryStore(): void {
  if (!globalThis.__deliveryPlatformStore) return;
  try {
    if (!fs.existsSync(STORE_DATA_DIR)) {
      fs.mkdirSync(STORE_DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(
      STORE_DATA_FILE,
      JSON.stringify(globalThis.__deliveryPlatformStore),
      'utf8',
    );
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

export function getDeliveryStore(): DeliveryStoreState {
  if (!globalThis.__deliveryPlatformStore) {
    globalThis.__deliveryPlatformStore =
      loadDeliveryStoreFromDisk() ?? structuredClone(INITIAL_DELIVERY_STATE);
  }
  return globalThis.__deliveryPlatformStore;
}

export function resetDeliveryStore(): DeliveryStoreState {
  globalThis.__deliveryPlatformStore = structuredClone(INITIAL_DELIVERY_STATE);
  persistDeliveryStore();
  return globalThis.__deliveryPlatformStore;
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
): DeliveryStoreState {
  const current = getDeliveryStore();
  const clean = createCleanDeliveryState(current, options);
  globalThis.__deliveryPlatformStore = clean;
  persistDeliveryStore();
  return clean;
}
