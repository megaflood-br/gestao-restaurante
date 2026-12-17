import {
  formatCurrencyBRL,
  getOrderPaymentLabel,
  getPaymentMethodLabel,
  ORDER_STATUS_META,
} from '@/lib/formatters';
import { parseStoreLocation } from '@/lib/brazil-cities';
import {
  calculateDeliveryQuote,
  computeOrderEstimatedMinutes,
  computePaymentFee,
  findPaymentMethodConfig,
  formatPaymentFeeTag,
  getAcceptedPaymentMethods,
  getEnabledPaymentMethods,
  sortDistanceTiers,
} from '@/lib/delivery-pricing';
import { resolveServerDeliveryQuote } from '@/lib/delivery-distance-server';
import {
  computeRewardDiscountOnOrder,
  findCustomerByPhone,
  getAvailableRewardsForCustomer,
  getBillingCycleLabel,
  getCustomerOrders,
  isRecurringBillingCustomer,
  isValidCustomerDeliveryAddress,
  phonesMatch,
  upsertCustomerAndAwardOrderPoints,
} from '@/lib/crm-engine';
import { getRuntimeApiCredentials } from '@/lib/server-store';
import {
  applyOrderStockDeduction,
  reverseOrderStockDeduction,
} from '@/lib/stock-engine';
import {
  formatMenuItemDaysLabel,
  getStoreAvailability,
  getWeekdayLabel,
  isMenuItemAvailableOnDay,
} from '@/lib/store-hours';
import { resolveTenantPortalUrls } from '@/lib/domain-routing';
import { getCurrentTenantSlug } from '@/lib/tenant-context';
import { getPlatformBranding, getTenantBySlug } from '@/lib/saas-store';
import type {
  AddonGroup,
  AddonOption,
  DeliveryMode,
  DeliveryStoreState,
  MenuItem,
  Order,
  OrderItem,
  PaymentMethod,
  SelectedAddon,
  StockMovement,
  WhatsappSessionMessage,
} from '@/types/delivery';

interface OrderDraftItem {
  menuItemId: string;
  quantity: number;
  selectedAddons: SelectedAddon[];
  resolvedGroupIds: string[];
}

interface OrderDraftState {
  items: OrderDraftItem[];
  pendingGroup?: {
    itemIndex: number;
    groupId: string;
  };
  deliveryMode?: DeliveryMode;
  address?: string;
  neighborhood?: string;
  paymentMethod?: PaymentMethod;
  couponCode?: string;
  loyaltyRewardId?: string;
  offeredSavedAddress?: boolean;
}

declare global {
  var __whatsappSessionMemory:
    | Record<string, WhatsappSessionMessage[]>
    | undefined;
  var __whatsappOrderDrafts: Record<string, OrderDraftState> | undefined;
  var __whatsappHumanPauseResumedAt: Record<string, number> | undefined;
}

function getSessionMemory(): Record<string, WhatsappSessionMessage[]> {
  if (!globalThis.__whatsappSessionMemory) {
    globalThis.__whatsappSessionMemory = {};
  }
  return globalThis.__whatsappSessionMemory;
}

function getOrderDrafts(): Record<string, OrderDraftState> {
  if (!globalThis.__whatsappOrderDrafts) {
    globalThis.__whatsappOrderDrafts = {};
  }
  return globalThis.__whatsappOrderDrafts;
}

function getHumanPauseResumedAtMap(): Record<string, number> {
  if (!globalThis.__whatsappHumanPauseResumedAt) {
    globalThis.__whatsappHumanPauseResumedAt = {};
  }
  return globalThis.__whatsappHumanPauseResumedAt;
}

function getCanonicalPhoneMemoryKey(phone: string): string {
  const digits = phone.replace(/\D/g, '') || 'anonimo';
  const tail = digits.length >= 8 ? digits.slice(-8) : digits;
  return `${getCurrentTenantSlug()}:${tail}`;
}

export function clearWhatsappBotOrderDraft(phone: string): void {
  const memKey = getCanonicalPhoneMemoryKey(phone);
  const drafts = getOrderDrafts();
  if (drafts[memKey]) {
    delete drafts[memKey];
  }
}

export const HUMAN_PHONE_TAKEOVER_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes
export const RECENT_ACTIVE_ORDER_WINDOW_MS = 25 * 60 * 1000; // 25 minutes

export function clearHumanPhonePause(phone: string): void {
  const memKey = getCanonicalPhoneMemoryKey(phone);
  getHumanPauseResumedAtMap()[memKey] = Date.now();
}

export function isPausedByRecentHumanPhoneReply(
  state: DeliveryStoreState,
  phone: string,
): boolean {
  const cleanPhone = phone.replace(/\D/g, '');
  if (cleanPhone.length < 8) return false;
  const nowMs = Date.now();
  const cutoffMs = nowMs - HUMAN_PHONE_TAKEOVER_COOLDOWN_MS;
  const memKey = getCanonicalPhoneMemoryKey(phone);
  const resumedAtMs = getHumanPauseResumedAtMap()[memKey] ?? 0;

  let latestHumanReplyMs = 0;
  for (const log of state.whatsappLogs ?? []) {
    if (log.event !== 'HUMAN_PHONE_REPLY') continue;
    if (!phonesMatch(log.phone, cleanPhone)) continue;
    const ts = new Date(log.timestamp).getTime();
    if (!Number.isFinite(ts) || ts < cutoffMs) continue;
    if (ts > latestHumanReplyMs) {
      latestHumanReplyMs = ts;
    }
  }

  if (latestHumanReplyMs === 0) return false;
  return latestHumanReplyMs > resumedAtMs;
}

export function findRecentActiveWhatsappOrder(
  state: DeliveryStoreState,
  customerPhone: string,
  windowMs = RECENT_ACTIVE_ORDER_WINDOW_MS,
): Order | undefined {
  const cleanPhone = customerPhone.replace(/\D/g, '');
  if (cleanPhone.length < 8) return undefined;
  const cutoffMs = Date.now() - windowMs;

  return [...state.orders]
    .filter((o) => {
      if (o.status !== 'pendente' && o.status !== 'preparo') return false;
      if (!phonesMatch(o.customerPhone, cleanPhone)) return false;
      const ts = new Date(o.createdAt).getTime();
      return Number.isFinite(ts) && ts >= cutoffMs;
    })
    .sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    )[0];
}

function formatOrderItemsSummary(items: OrderItem[]): string {
  return items
    .map((i) => {
      const addons =
        i.selectedAddons && i.selectedAddons.length > 0
          ? ` (${i.selectedAddons.map((a) => a.optionName).join(', ')})`
          : '';
      const itemNote = i.notes?.trim() ? ` [${i.notes.trim()}]` : '';
      return `${i.quantity}x ${i.name}${addons}${itemNote}`;
    })
    .join(', ');
}

const CONVERSATION_HYDRATION_WINDOW_MS = 8 * 60 * 60 * 1000; // 8 hours
const SYSTEM_STATUS_LOG_EVENTS = new Set([
  'ORDER_CREATED',
  'ORDER_AUTO_ACCEPTED',
  'ORDER_STATUS_PENDENTE',
  'ORDER_STATUS_PREPARO',
  'ORDER_STATUS_PRONTO',
  'ORDER_STATUS_ENTREGA',
  'ORDER_STATUS_FINALIZADO',
  'POST_CLOSING_REVIEW',
  'LOYALTY_REWARD_OFFER',
]);
const HUMAN_ATTENDANT_LOG_EVENTS = new Set([
  'MANUAL_SEND_TEXT',
  'HUMAN_PHONE_REPLY',
]);

function hydrateConversationHistoryFromLogs(
  state: DeliveryStoreState,
  phone: string,
  currentUserMessage: string,
): WhatsappSessionMessage[] {
  const cutoff = Date.now() - CONVERSATION_HYDRATION_WINDOW_MS;
  const matching = (state.whatsappLogs ?? [])
    .filter((log) => {
      if (!phonesMatch(log.phone, phone)) return false;
      if (SYSTEM_STATUS_LOG_EVENTS.has(log.event)) return false;
      if (log.status === 'erro') return false;
      const ts = new Date(log.timestamp).getTime();
      return Number.isFinite(ts) && ts >= cutoff;
    })
    .sort(
      (a, b) =>
        new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
    );

  // Drop the very latest inbound log if it is the exact message currently being processed
  if (matching.length > 0) {
    const last = matching[matching.length - 1];
    const ageMs = Date.now() - new Date(last.timestamp).getTime();
    if (
      last.direction === 'inbound' &&
      last.message.trim() === currentUserMessage.trim() &&
      ageMs >= 0 &&
      ageMs < 30_000
    ) {
      matching.pop();
    }
  }

  return matching.slice(-26).map((log) => {
    const isHumanAttendant =
      log.direction === 'outbound' && HUMAN_ATTENDANT_LOG_EVENTS.has(log.event);
    return {
      role: log.direction === 'inbound' ? 'user' : 'assistant',
      content: isHumanAttendant
        ? `[Mensagem enviada por um atendente humano da loja]: ${log.message}`
        : log.message,
      at: log.timestamp,
    };
  });
}

export function getOpenAiRuntimeConfig(): {
  apiKey: string;
  model: string;
  isConfigured: boolean;
} {
  const creds = getRuntimeApiCredentials();
  const apiKey = creds.openAiApiKey.trim();
  const model = creds.openAiModel.trim() || 'gpt-4o-mini';
  const isConfigured = Boolean(apiKey) && apiKey !== 'MY_OPENAI_API_KEY';
  return { apiKey, model, isConfigured };
}

export function isOpenAiConfigured(): boolean {
  return getOpenAiRuntimeConfig().isConfigured;
}

const PLACEHOLDER_URL_PATTERN = /(MY_APP_URL|pedidofacil\.local|example\.com)/i;
const LOCALHOST_HOSTNAME_PATTERN =
  /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|::1)$/i;

export function sanitizePublicOrigin(raw?: string | null): string {
  const value = (raw ?? '').trim();
  if (!value || PLACEHOLDER_URL_PATTERN.test(value)) return '';
  if (!/^https?:\/\//i.test(value)) return '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    if (!parsed.hostname || LOCALHOST_HOSTNAME_PATTERN.test(parsed.hostname)) {
      return '';
    }
    return parsed.origin.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function resolvePublicOriginFromHeaders(headers: {
  get(name: string): string | null;
}): string {
  const forwardedHost = headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const hostHeader = headers.get('host')?.split(',')[0]?.trim();
  const candidateHost = forwardedHost || hostHeader || '';

  if (
    candidateHost &&
    /^[a-z0-9.-]+(:\d{1,5})?$/i.test(candidateHost) &&
    !candidateHost.includes('..')
  ) {
    const forwardedProto = headers
      .get('x-forwarded-proto')
      ?.split(',')[0]
      ?.trim()
      .toLowerCase();
    const proto =
      forwardedProto === 'http' || forwardedProto === 'https'
        ? forwardedProto
        : 'https';
    const candidateOrigin = sanitizePublicOrigin(`${proto}://${candidateHost}`);
    if (candidateOrigin) return candidateOrigin;
  }

  return sanitizePublicOrigin(headers.get('origin'));
}

export function resolvePublicMenuUrl(
  state: DeliveryStoreState,
  requestOrigin?: string,
): string {
  const tenantSlug = getCurrentTenantSlug();
  const tenant = getTenantBySlug(tenantSlug);
  const branding = getPlatformBranding();

  const candidates = [
    requestOrigin,
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    state.store.evolution.webhookUrl,
  ];
  let fallbackOrigin = '';
  for (const candidate of candidates) {
    const origin = sanitizePublicOrigin(candidate);
    if (origin) {
      fallbackOrigin = origin;
      break;
    }
  }

  const { customerMenuUrl } = resolveTenantPortalUrls({
    origin: fallbackOrigin,
    tenantSlug: tenant?.slug ?? tenantSlug,
    customDomain: tenant?.customDomain,
    panelDomain: tenant?.panelDomain,
    platformBaseDomain: branding.baseDomain,
  });

  if (!customerMenuUrl || customerMenuUrl === '/cardapio') {
    return fallbackOrigin ? `${fallbackOrigin}/cardapio` : '';
  }

  return customerMenuUrl;
}

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

const PIX_KEY_TYPE_LABEL: Record<string, string> = {
  cnpj: 'CNPJ',
  cpf: 'CPF',
  telefone: 'Telefone',
  email: 'E-mail',
  aleatoria: 'Chave Aleatória',
};

function formatStorePixBlock(store: DeliveryStoreState['store']): string {
  const key = store.pixKey?.trim();
  if (!key) return '';
  const typeLabel = store.pixKeyType
    ? PIX_KEY_TYPE_LABEL[store.pixKeyType] ?? ''
    : '';
  const recipient = store.pixRecipientName?.trim() || store.name;
  const bank = store.pixBankName?.trim();
  const instructions =
    store.pixInstructions?.trim() ||
    'Assim que efetuar o pagamento, envie o comprovante por aqui!';
  const lines = [
    `• Chave Pix${typeLabel ? ` (${typeLabel})` : ''}: *${key}*`,
    `• Favorecido: *${recipient}*`,
    ...(bank ? [`• Banco: ${bank}`] : []),
    instructions,
  ];
  return lines.join('\n');
}

function getActiveGroupOptions(group: AddonGroup): AddonOption[] {
  return (group.options ?? []).filter((o) => o.available !== false);
}

function isSizeOrVariationGroup(group: AddonGroup): boolean {
  const normTitle = normalizeForMatch(group.title);
  return (
    group.required ||
    /(tamanho|porte|peso|grama|porcao|sabor|ponto|tipo|embalagem|marmita|opcao|escolha)/i.test(
      normTitle,
    )
  );
}

function formatDishMenuLine(item: MenuItem): string {
  const basePrice = item.promoPrice ?? item.price;
  const variationGroups = (item.addonGroups ?? []).filter(
    (g) => isSizeOrVariationGroup(g) && getActiveGroupOptions(g).length > 0,
  );
  if (variationGroups.length === 0) {
    return `• *${item.name}* — ${formatCurrencyBRL(basePrice)}`;
  }

  const hasHigherPrice = variationGroups.some((g) =>
    getActiveGroupOptions(g).some((o) => o.price > 0),
  );
  const header = hasHigherPrice
    ? `• *${item.name}* — a partir de ${formatCurrencyBRL(basePrice)}`
    : `• *${item.name}* — ${formatCurrencyBRL(basePrice)}`;

  const groupLines = variationGroups.map((g) => {
    const opts = getActiveGroupOptions(g)
      .map((o) => `${o.name} (${formatCurrencyBRL(basePrice + o.price)})`)
      .join(' | ');
    return `  ↳ ${g.title}: ${opts}`;
  });

  return [header, ...groupLines].join('\n');
}

const GENERIC_ADDON_WORDS = new Set([
  'tamanho',
  'opcao',
  'opcoes',
  'adicional',
  'adicionais',
  'extra',
  'extras',
  'marmita',
  'prato',
  'porcao',
  'sabor',
  'recheio',
  'acompanhamento',
  'com',
  'sem',
  'para',
  'mais',
]);

function extractDistinctiveAddonWords(normText: string): string[] {
  return normText
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !GENERIC_ADDON_WORDS.has(w));
}

function addonWordsMatch(a: string, b: string): boolean {
  if (a === b) return true;
  // Allow single-char typo/suffix difference on longer words (e.g. "strogonof" vs "strogonoff")
  if (a.length >= 5 && b.length >= 5) {
    const shorter = a.length <= b.length ? a : b;
    const longer = a.length <= b.length ? b : a;
    if (longer.startsWith(shorter) && longer.length - shorter.length <= 2) {
      return true;
    }
  }
  return false;
}

function scoreAddonWordOverlap(optionName: string, normText: string): number {
  const normOpt = normalizeForMatch(optionName).replace(/\([^)]*\)/g, ' ').trim();
  const optWords = extractDistinctiveAddonWords(normOpt);
  const textWords = extractDistinctiveAddonWords(normText);
  if (optWords.length === 0 || textWords.length === 0) return 0;

  let matchedOptWords = 0;
  for (const ow of optWords) {
    if (textWords.some((tw) => addonWordsMatch(ow, tw))) {
      matchedOptWords += 1;
    }
  }
  if (matchedOptWords === 0) return 0;

  const optCoverage = matchedOptWords / optWords.length;
  const textCoverage = matchedOptWords / textWords.length;

  // Reject weak single-word cross-matches (e.g. "strogonoff de frango" vs "frango grelhado")
  if (
    matchedOptWords === 1 &&
    optWords.length >= 2 &&
    textWords.length >= 2 &&
    (optCoverage < 0.6 || textCoverage < 0.6)
  ) {
    return 0;
  }

  return Math.round(optCoverage * 60 + textCoverage * 40 + matchedOptWords * 12);
}

function matchAddonOptionInText(
  group: AddonGroup,
  text: string,
  strictMode: boolean,
): AddonOption | null {
  const activeOptions = getActiveGroupOptions(group);
  if (activeOptions.length === 0) return null;

  const normText = normalizeForMatch(text);
  if (!normText) return null;

  // 1. Exact full option name match (longest option name first)
  const sortedByLength = [...activeOptions].sort(
    (a, b) => b.name.length - a.name.length,
  );
  for (const opt of sortedByLength) {
    const normOpt = normalizeForMatch(opt.name);
    if (normOpt.length >= 2 && normText.includes(normOpt)) {
      return opt;
    }
    const baseWithoutParens = normOpt.replace(/\([^)]*\)/g, '').trim();
    if (baseWithoutParens.length >= 4 && normText.includes(baseWithoutParens)) {
      return opt;
    }
  }

  // 2. Match explicit weight/volume measures like "500g", "750g", "1kg", "350ml"
  for (const opt of sortedByLength) {
    const normOpt = normalizeForMatch(opt.name);
    const measures = normOpt.match(/\b\d+\s*(?:g|gr|kg|ml|l)\b/g);
    if (measures) {
      for (const m of measures) {
        const compact = m.replace(/\s+/g, '');
        const spacedRegex = new RegExp(
          `\\b${compact.replace(/(\d+)([a-z]+)/, '$1\\s*$2')}\\b`,
          'i',
        );
        if (spacedRegex.test(normText)) {
          return opt;
        }
      }
    }
  }

  // 3. Match common Brazilian size tokens (P / M / G / GG / pequeno / medio / grande)
  const sizeChecks: Array<{
    optPattern: RegExp;
    strictTextPattern: RegExp;
    looseTextPattern: RegExp;
  }> = [
    {
      optPattern: /(\bgg\b|extra\s*grande|familia)/,
      strictTextPattern: /(\btamanho\s*gg\b|\btam\.?\s*gg\b|\bmarmita\s*gg\b|\bextra\s*grande\b|\bfamilia\b|(?:^|\s)gg(?:$|\s|[,.!?]))/,
      looseTextPattern: /(\bgg\b|extra\s*grande|familia)/,
    },
    {
      optPattern: /(\bp\b|pequen[ao])/,
      strictTextPattern: /(\btamanho\s*p\b|\btam\.?\s*p\b|\bmarmita\s*p\b|\bprato\s*p\b|\bpequen[ao]\b|(?:^|\s)p(?:$|\s|[,.!?]))/,
      looseTextPattern: /(\bp\b|pequen[ao])/,
    },
    {
      optPattern: /(\bm\b|medi[ao])/,
      strictTextPattern: /(\btamanho\s*m\b|\btam\.?\s*m\b|\bmarmita\s*m\b|\bprato\s*m\b|\bmedi[ao]\b|(?:^|\s)m(?:$|\s|[,.!?]))/,
      looseTextPattern: /(\bm\b|medi[ao])/,
    },
    {
      optPattern: /(\bg\b|grand[eo])/,
      strictTextPattern: /(\btamanho\s*g\b|\btam\.?\s*g\b|\bmarmita\s*g\b|\bprato\s*g\b|\bgrand[eo]\b|(?:^|\s)g(?:$|\s|[,.!?]))/,
      looseTextPattern: /(\bg\b|grand[eo])/,
    },
  ];

  // Avoid matching "p/" ("para") as size P
  const textWithoutParaShorthand = normText.replace(/\bp\s*\//g, 'para ');

  for (const check of sizeChecks) {
    const matchedOpt = activeOptions.find((o) =>
      check.optPattern.test(normalizeForMatch(o.name)),
    );
    if (!matchedOpt) continue;
    const textPattern = strictMode
      ? check.strictTextPattern
      : check.looseTextPattern;
    if (textPattern.test(textWithoutParaShorthand)) {
      return matchedOpt;
    }
  }

  // 4. When answering a direct prompt for this group, allow numeric choice ("1", "2") or best-score overlap
  if (!strictMode) {
    const numOnly = normText.match(/^(?:opcao\s*)?(\d+)$/);
    if (numOnly) {
      const idx = Number(numOnly[1]) - 1;
      if (idx >= 0 && idx < activeOptions.length) {
        return activeOptions[idx];
      }
    }

    let bestOpt: AddonOption | null = null;
    let bestScore = 0;
    let tied = false;
    for (const opt of activeOptions) {
      const score = scoreAddonWordOverlap(opt.name, normText);
      if (score > bestScore) {
        bestScore = score;
        bestOpt = opt;
        tied = false;
      } else if (score > 0 && score === bestScore) {
        tied = true;
      }
    }
    if (bestOpt && bestScore >= 55 && !tied) {
      return bestOpt;
    }
  }

  return null;
}

function resolveBestAddonAcrossGroups(
  groups: AddonGroup[],
  rawText: string,
): { group: AddonGroup; option: AddonOption } | null {
  const normRaw = normalizeForMatch(rawText);
  if (!normRaw) return null;

  // Prioritize required & variation groups before optional side groups
  const orderedGroups = [...groups].sort((a, b) => {
    const rank = (g: AddonGroup) =>
      g.required ? 0 : isSizeOrVariationGroup(g) ? 1 : 2;
    return rank(a) - rank(b);
  });

  // Pass 1: Exact ID or exact normalized option name across ALL groups
  for (const group of orderedGroups) {
    const active = getActiveGroupOptions(group);
    const direct = active.find(
      (o) =>
        o.id === rawText ||
        normalizeForMatch(o.name) === normRaw ||
        normalizeForMatch(o.name).replace(/\([^)]*\)/g, '').trim() === normRaw,
    );
    if (direct) {
      return { group, option: direct };
    }
  }

  // Pass 2: Full option name substring match across ALL groups (longest option name wins)
  let bestFullMatch: {
    group: AddonGroup;
    option: AddonOption;
    len: number;
    requiredBonus: number;
  } | null = null;
  for (const group of orderedGroups) {
    for (const opt of getActiveGroupOptions(group)) {
      const normOpt = normalizeForMatch(opt.name);
      const baseOpt = normOpt.replace(/\([^)]*\)/g, '').trim();
      const matchedLen =
        normOpt.length >= 2 && normRaw.includes(normOpt)
          ? normOpt.length
          : baseOpt.length >= 4 && normRaw.includes(baseOpt)
            ? baseOpt.length
            : 0;
      if (matchedLen > 0) {
        const reqBonus = group.required ? 1 : 0;
        if (
          !bestFullMatch ||
          matchedLen > bestFullMatch.len ||
          (matchedLen === bestFullMatch.len &&
            reqBonus > bestFullMatch.requiredBonus)
        ) {
          bestFullMatch = {
            group,
            option: opt,
            len: matchedLen,
            requiredBonus: reqBonus,
          };
        }
      }
    }
  }
  if (bestFullMatch) {
    return { group: bestFullMatch.group, option: bestFullMatch.option };
  }

  // Pass 3: Best scored word overlap across ALL groups (prevents weak cross-group hijacking)
  let bestScored: {
    group: AddonGroup;
    option: AddonOption;
    score: number;
  } | null = null;
  for (const group of orderedGroups) {
    for (const opt of getActiveGroupOptions(group)) {
      const baseScore = scoreAddonWordOverlap(opt.name, normRaw);
      if (baseScore <= 0) continue;
      const totalScore = baseScore + (group.required ? 8 : 0);
      if (!bestScored || totalScore > bestScored.score) {
        bestScored = { group, option: opt, score: totalScore };
      }
    }
  }
  if (bestScored && bestScored.score >= 55) {
    return { group: bestScored.group, option: bestScored.option };
  }

  // Pass 4: Fallback to size/weight/number matching per group (required groups first)
  for (const group of orderedGroups) {
    const fuzzy = matchAddonOptionInText(group, rawText, false);
    if (fuzzy) {
      return { group, option: fuzzy };
    }
  }

  return null;
}

function resolveSelectedAddonsForMenuItem(
  menuItem: MenuItem,
  requested?: Array<SelectedAddon | string>,
  targetGroups?: AddonGroup[],
): SelectedAddon[] {
  if (!requested || requested.length === 0) return [];
  const groups = targetGroups ?? menuItem.addonGroups ?? [];
  if (groups.length === 0) return [];

  const resolved: SelectedAddon[] = [];
  const usedOptionIds = new Set<string>();

  const pushMatch = (group: AddonGroup, opt: AddonOption) => {
    if (usedOptionIds.has(opt.id)) return;
    usedOptionIds.add(opt.id);
    resolved.push({
      groupId: group.id,
      groupTitle: group.title,
      optionId: opt.id,
      optionName: opt.name,
      price: opt.price,
    });
  };

  for (const entry of requested) {
    if (typeof entry === 'object' && entry !== null) {
      const group = groups.find(
        (g) =>
          g.id === entry.groupId ||
          normalizeForMatch(g.title) === normalizeForMatch(entry.groupTitle || ''),
      );
      const opt = group
        ? getActiveGroupOptions(group).find(
            (o) =>
              o.id === entry.optionId ||
              normalizeForMatch(o.name) === normalizeForMatch(entry.optionName || ''),
          )
        : undefined;
      if (group && opt) {
        pushMatch(group, opt);
      }
      continue;
    }

    const rawText = String(entry || '').trim();
    if (!rawText) continue;

    // First try resolving the full entry string cleanly across all groups
    const wholeMatch = resolveBestAddonAcrossGroups(groups, rawText);
    if (wholeMatch) {
      pushMatch(wholeMatch.group, wholeMatch.option);
      continue;
    }

    // If the model packed multiple selections into one string (e.g. "Sabor: X, Arroz"), split & resolve each piece
    const parts = rawText
      .split(/[,;+|/\n]+/)
      .map((p) => p.replace(/^(?:sabor|tamanho|opcao|adicional|acompanhamento)\s*:\s*/i, '').trim())
      .filter(Boolean);
    if (parts.length > 1) {
      for (const part of parts) {
        const partMatch = resolveBestAddonAcrossGroups(groups, part);
        if (partMatch) {
          pushMatch(partMatch.group, partMatch.option);
        }
      }
    }
  }

  return resolved;
}

interface CreateWhatsappOrderArgs {
  items: Array<{
    menuItemId: string;
    quantity: number;
    selectedAddons?: Array<SelectedAddon | string>;
    notes?: string;
  }>;
  deliveryMode: DeliveryMode;
  tableNumber?: string;
  address?: string;
  neighborhood?: string;
  useSavedAddress?: boolean;
  paymentMethod: PaymentMethod;
  changeFor?: number;
  couponCode?: string;
  loyaltyRewardId?: string;
  notes?: string;
  confirmAdditionalOrder?: boolean;
}

interface UpdateWhatsappOrderArgs {
  orderNumber?: number;
  items?: Array<{
    menuItemId: string;
    quantity: number;
    selectedAddons?: Array<SelectedAddon | string>;
    notes?: string;
  }>;
  deliveryMode?: DeliveryMode;
  tableNumber?: string;
  address?: string;
  neighborhood?: string;
  useSavedAddress?: boolean;
  paymentMethod?: PaymentMethod;
  changeFor?: number;
  couponCode?: string;
  notes?: string;
}

const DISH_MATCH_STOP_WORDS = new Set([
  'de',
  'da',
  'do',
  'dos',
  'das',
  'com',
  'sem',
  'para',
  'marmita',
  'prato',
  'tamanho',
  'tam',
  'pequena',
  'pequeno',
  'media',
  'medio',
  'grande',
  'padrao',
  'p',
  'm',
  'g',
  'gg',
  'un',
  'unidade',
]);

function findMenuItemForBotRequest(
  menuItems: MenuItem[],
  rawIdOrName: string,
): MenuItem | undefined {
  const raw = String(rawIdOrName || '').trim();
  if (!raw) return undefined;

  // 1. Exact ID match
  const byId = menuItems.find((m) => m.id === raw);
  if (byId) return byId;

  const normReq = normalizeForMatch(raw);
  if (!normReq) return undefined;

  // 2. Exact normalized name match
  const byExactName = menuItems.find(
    (m) => normalizeForMatch(m.name) === normReq,
  );
  if (byExactName) return byExactName;

  // 3. Substring match in EITHER direction (preferring longest dish name so
  // "Contra Filé Acebolado P" cleanly matches "Contra Filé Acebolado")
  let bestSubMatch: { item: MenuItem; score: number } | null = null;
  for (const item of menuItems) {
    const normName = normalizeForMatch(item.name);
    if (!normName) continue;
    if (normName.includes(normReq) || normReq.includes(normName)) {
      const score = normName.length + (item.available ? 1000 : 0);
      if (!bestSubMatch || score > bestSubMatch.score) {
        bestSubMatch = { item, score };
      }
    }
  }
  if (bestSubMatch) return bestSubMatch.item;

  // 4. Distinctive word overlap fallback (strips trailing size tokens like P/M/G)
  const reqWords = normReq
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !DISH_MATCH_STOP_WORDS.has(w));
  if (reqWords.length === 0) return undefined;

  let bestOverlap: { item: MenuItem; score: number } | null = null;
  for (const item of menuItems) {
    const itemWords = normalizeForMatch(item.name)
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !DISH_MATCH_STOP_WORDS.has(w));
    if (itemWords.length === 0) continue;
    let matched = 0;
    for (const rw of reqWords) {
      if (itemWords.some((iw) => addonWordsMatch(rw, iw))) {
        matched += 1;
      }
    }
    if (matched === 0) continue;
    const coverage = matched / Math.max(itemWords.length, reqWords.length);
    if (coverage >= 0.5 || (matched >= 2 && matched / itemWords.length >= 0.6)) {
      const score = coverage * 100 + matched * 15 + (item.available ? 50 : 0);
      if (!bestOverlap || score > bestOverlap.score) {
        bestOverlap = { item, score };
      }
    }
  }

  return bestOverlap?.item;
}

function resolveBotOrderItems(params: {
  state: DeliveryStoreState;
  reqItems: CreateWhatsappOrderArgs['items'];
  orderNotes?: string;
  currentDayIndex: number;
  toolName: 'create_whatsapp_order' | 'update_whatsapp_order';
}): {
  ok: boolean;
  orderItems: OrderItem[];
  itemsPrepMinutes: number[];
  error?: string;
} {
  const { state, reqItems, orderNotes, currentDayIndex, toolName } = params;
  const orderItems: OrderItem[] = [];
  const itemsPrepMinutes: number[] = [];
  const offDayRejectedNames: string[] = [];
  const unmatchedItems: string[] = [];
  const unavailableItems: string[] = [];
  const missingVariations: string[] = [];

  for (const reqItem of reqItems) {
    const found = findMenuItemForBotRequest(state.menuItems, reqItem.menuItemId);
    if (!found) {
      unmatchedItems.push(String(reqItem.menuItemId || 'item sem nome'));
      continue;
    }
    if (!found.available) {
      unavailableItems.push(found.name);
      continue;
    }
    if (!isMenuItemAvailableOnDay(found, currentDayIndex)) {
      offDayRejectedNames.push(
        `${found.name} (disponível apenas: ${formatMenuItemDaysLabel(found.availableDays)})`,
      );
      continue;
    }

    const resolvedAddons = resolveSelectedAddonsForMenuItem(
      found,
      reqItem.selectedAddons,
    );

    // Fallback: if any required group is still unselected, try extracting it from item notes, menuItemId text (e.g. "Contra Filé Acebolado P"), or order notes
    const findUnselectedRequired = () =>
      (found.addonGroups ?? []).filter(
        (g) =>
          g.required &&
          getActiveGroupOptions(g).length > 0 &&
          !resolvedAddons.some((a) => a.groupId === g.id),
      );
    let unselectedRequired = findUnselectedRequired();
    if (unselectedRequired.length > 0) {
      const fallbackTexts = [reqItem.notes, reqItem.menuItemId, orderNotes]
        .map((v) => (typeof v === 'string' ? v.trim() : ''))
        .filter(Boolean);
      if (fallbackTexts.length > 0) {
        const extraResolved = resolveSelectedAddonsForMenuItem(
          found,
          fallbackTexts,
          unselectedRequired,
        );
        for (const extra of extraResolved) {
          if (!resolvedAddons.some((a) => a.optionId === extra.optionId)) {
            resolvedAddons.push(extra);
          }
        }
        unselectedRequired = findUnselectedRequired();
      }
    }

    const basePrice = found.promoPrice ?? found.price;
    if (unselectedRequired.length > 0) {
      const missingText = unselectedRequired
        .map(
          (g) =>
            `${g.title} (opções válidas para selectedAddons: ${getActiveGroupOptions(g)
              .map((o) => `"${o.name}" (${formatCurrencyBRL(basePrice + o.price)})`)
              .join(' | ')})`,
        )
        .join('; ');
      missingVariations.push(`${found.name} — falta escolher: ${missingText}`);
      continue;
    }

    const qty = Math.max(1, Math.round(reqItem.quantity || 1));
    const addonsSum = resolvedAddons.reduce((sum, a) => sum + a.price, 0);
    const unitPrice = Number((basePrice + addonsSum).toFixed(2));
    if (typeof found.prepMinutes === 'number' && found.prepMinutes > 0) {
      itemsPrepMinutes.push(found.prepMinutes);
    }
    orderItems.push({
      id: `wa-item-${Date.now()}-${orderItems.length + 1}`,
      menuItemId: found.id,
      name: found.name,
      quantity: qty,
      unitPrice,
      totalPrice: Number((unitPrice * qty).toFixed(2)),
      notes: reqItem.notes,
      selectedAddons: resolvedAddons,
    });
  }

  if (unmatchedItems.length > 0) {
    return {
      ok: false,
      orderItems: [],
      itemsPrepMinutes: [],
      error: `Prato(s) não encontrado(s) no cardápio: ${unmatchedItems.join(', ')}. Use o ID exato ([ID: ...]) listado no cardápio e envie o tamanho/opção em selectedAddons.`,
    };
  }

  if (unavailableItems.length > 0) {
    return {
      ok: false,
      orderItems: [],
      itemsPrepMinutes: [],
      error: `Os seguintes itens estão esgotados no momento: ${unavailableItems.join(', ')}.`,
    };
  }

  if (offDayRejectedNames.length > 0) {
    return {
      ok: false,
      orderItems: [],
      itemsPrepMinutes: [],
      error: `Os itens solicitados não estão no cardápio de hoje: ${offDayRejectedNames.join('; ')}.`,
    };
  }

  if (missingVariations.length > 0) {
    return {
      ok: false,
      orderItems: [],
      itemsPrepMinutes: [],
      error: `Opção obrigatória não preenchida em selectedAddons: ${missingVariations.join(' | ')}. Se o cliente JÁ escolheu essa opção nas mensagens anteriores, chame "${toolName}" novamente enviando o nome EXATO da opção dentro de items[].selectedAddons (NÃO pergunte novamente ao cliente!). Só pergunte ao cliente se ele ainda não tiver escolhido.`,
    };
  }

  if (orderItems.length === 0) {
    return {
      ok: false,
      orderItems: [],
      itemsPrepMinutes: [],
      error: 'Nenhum prato disponível foi identificado no pedido.',
    };
  }

  return { ok: true, orderItems, itemsPrepMinutes };
}

function updateOrderFromBot(params: {
  state: DeliveryStoreState;
  customerPhone: string;
  targetOrder: Order;
  args: UpdateWhatsappOrderArgs;
  distanceKm?: number | null;
}): {
  ok: boolean;
  order?: Order;
  updatedExistingOrder: true;
  stockMovements: StockMovement[];
  deliveryRuleLabel?: string;
  prepMinutes?: number;
  deliveryMinutes?: number;
  estimatedMinutes?: number;
  error?: string;
} {
  const { state, customerPhone, targetOrder, args, distanceKm } = params;

  if (targetOrder.status !== 'pendente' && targetOrder.status !== 'preparo') {
    return {
      ok: false,
      updatedExistingOrder: true,
      stockMovements: [],
      error: `O pedido #${targetOrder.orderNumber} já está em "${ORDER_STATUS_META[targetOrder.status].label}" e não pode mais ser alterado automaticamente.`,
    };
  }

  const availability = getStoreAvailability(state.store);
  const crmCustomer = findCustomerByPhone(state.customers, customerPhone);
  const now = new Date().toISOString();

  let nextItems = targetOrder.items;
  let itemsPrepMinutes = targetOrder.items
    .map((it) => state.menuItems.find((m) => m.id === it.menuItemId)?.prepMinutes ?? 0)
    .filter((m) => m > 0);
  const itemsChanged = Array.isArray(args.items) && args.items.length > 0;

  if (itemsChanged && args.items) {
    const resolved = resolveBotOrderItems({
      state,
      reqItems: args.items,
      orderNotes: args.notes,
      currentDayIndex: availability.currentDayIndex,
      toolName: 'update_whatsapp_order',
    });
    if (!resolved.ok) {
      return {
        ok: false,
        updatedExistingOrder: true,
        stockMovements: [],
        error: resolved.error,
      };
    }
    nextItems = resolved.orderItems;
    itemsPrepMinutes = resolved.itemsPrepMinutes;
  }

  const subtotal = Number(
    nextItems.reduce((sum, i) => sum + i.totalPrice, 0).toFixed(2),
  );

  const deliveryMode: DeliveryMode =
    args.deliveryMode === 'retirada'
      ? 'retirada'
      : args.deliveryMode === 'salao'
        ? 'salao'
        : args.deliveryMode === 'entrega'
          ? 'entrega'
          : targetOrder.deliveryMode;

  const savedValidAddress =
    crmCustomer?.address &&
    isValidCustomerDeliveryAddress(crmCustomer.address, state.store.address)
      ? crmCustomer.address.trim()
      : undefined;
  const argValidAddress =
    args.address?.trim() &&
    isValidCustomerDeliveryAddress(args.address, state.store.address)
      ? args.address.trim()
      : undefined;
  const existingValidAddress =
    targetOrder.deliveryMode === 'entrega' &&
    isValidCustomerDeliveryAddress(targetOrder.address, state.store.address)
      ? targetOrder.address.trim()
      : undefined;

  const targetAddressForQuote =
    deliveryMode === 'entrega'
      ? argValidAddress ||
        (args.useSavedAddress && savedValidAddress
          ? savedValidAddress
          : existingValidAddress || savedValidAddress)
      : undefined;
  const targetNeighborhoodForQuote =
    deliveryMode === 'entrega'
      ? args.neighborhood?.trim() ||
        targetOrder.neighborhood ||
        crmCustomer?.neighborhood ||
        undefined
      : undefined;

  if (deliveryMode === 'entrega' && !targetAddressForQuote) {
    return {
      ok: false,
      updatedExistingOrder: true,
      stockMovements: [],
      error:
        'Para entrega, informe o endereço real do cliente (rua, número e bairro).',
    };
  }

  const effectiveDistanceKm =
    typeof distanceKm === 'number' && Number.isFinite(distanceKm)
      ? distanceKm
      : targetOrder.distanceKm ?? null;

  const botDeliveryQuote = calculateDeliveryQuote({
    store: state.store,
    subtotal,
    deliveryMode,
    neighborhood: targetNeighborhoodForQuote,
    distanceKm: effectiveDistanceKm,
    destinationAddress: targetAddressForQuote,
  });

  if (deliveryMode === 'entrega' && botDeliveryQuote.cityBlocked) {
    return {
      ok: false,
      updatedExistingOrder: true,
      stockMovements: [],
      error:
        botDeliveryQuote.cityBlockedReason ||
        'Infelizmente não realizamos entregas fora da cidade atendida.',
    };
  }
  if (deliveryMode === 'entrega' && botDeliveryQuote.outOfRange) {
    return {
      ok: false,
      updatedExistingOrder: true,
      stockMovements: [],
      error: `Este endereço ficou fora da nossa área máxima de entrega (${botDeliveryQuote.matchedRuleLabel}).`,
    };
  }

  let deliveryFee = botDeliveryQuote.deliveryFee;
  let discount = targetOrder.discount;
  let appliedCoupon = targetOrder.couponCode;

  if (args.couponCode?.trim()) {
    const normalized = args.couponCode.trim().toUpperCase();
    const coupon = state.coupons.find(
      (c) => c.code.toUpperCase() === normalized && c.active,
    );
    if (coupon && subtotal >= coupon.minOrderValue) {
      discount =
        coupon.type === 'percent'
          ? Number(((subtotal * coupon.value) / 100).toFixed(2))
          : Math.min(subtotal, coupon.value);
      appliedCoupon = coupon.code;
    }
  } else if (appliedCoupon) {
    const coupon = state.coupons.find(
      (c) => c.code.toUpperCase() === appliedCoupon!.toUpperCase() && c.active,
    );
    if (coupon && subtotal >= coupon.minOrderValue) {
      discount =
        coupon.type === 'percent'
          ? Number(((subtotal * coupon.value) / 100).toFixed(2))
          : Math.min(subtotal, coupon.value);
    }
  }

  if (targetOrder.loyaltyRewardId) {
    const reward = (state.loyaltyRewards ?? []).find(
      (r) => r.id === targetOrder.loyaltyRewardId,
    );
    if (reward) {
      const rewardEffect = computeRewardDiscountOnOrder({
        reward,
        subtotal,
        deliveryFee,
      });
      if (rewardEffect.freeDelivery) {
        deliveryFee = 0;
      }
    }
  }

  const enabledPaymentConfigs = getEnabledPaymentMethods(state.store);
  const acceptedPayments = enabledPaymentConfigs.map((m) => m.id);
  const recurringBilling = isRecurringBillingCustomer(crmCustomer);
  let chosenPayment: PaymentMethod = targetOrder.paymentMethod;
  if (args.paymentMethod) {
    const matchedPm = findPaymentMethodConfig(state.store, args.paymentMethod);
    const candidateId = matchedPm?.id ?? args.paymentMethod;
    if (candidateId && acceptedPayments.includes(candidateId)) {
      chosenPayment = candidateId;
    }
  }
  const chosenPaymentConfig = findPaymentMethodConfig(state.store, chosenPayment);

  const baseOrderTotal = Math.max(
    0,
    Number((subtotal + deliveryFee - discount).toFixed(2)),
  );
  const paymentFeeCalc = computePaymentFee(baseOrderTotal, chosenPaymentConfig);
  const totalWithFee = Number(
    (baseOrderTotal + paymentFeeCalc.customerSurcharge).toFixed(2),
  );
  const resolvedPaymentLabel = getPaymentMethodLabel(
    chosenPayment,
    state.store,
    chosenPaymentConfig?.name,
  );

  const etaBreakdown = computeOrderEstimatedMinutes({
    itemsPrepMinutes,
    deliveryMode,
    deliveryTravelMinutes: botDeliveryQuote.estimatedMinutes,
    storeDefaultMinutes: state.store.estimatedMinutes,
  });

  const cleanTableNumber =
    deliveryMode === 'salao'
      ? args.tableNumber?.trim().slice(0, 40) || targetOrder.tableNumber
      : undefined;

  const resolvedAddress =
    deliveryMode === 'retirada'
      ? 'Retirada no Balcão'
      : deliveryMode === 'salao'
        ? cleanTableNumber
          ? `Salão · ${cleanTableNumber}`
          : 'Almoço no Salão'
        : targetAddressForQuote || targetOrder.address;

  const resolvedNeighborhood =
    deliveryMode === 'retirada' || deliveryMode === 'salao'
      ? state.store.neighborhood
      : targetNeighborhoodForQuote || targetOrder.neighborhood;

  const existingNotes = (targetOrder.notes || '')
    .replace(/^Pedido fechado pelo Atendimento Virtual IA$/i, '')
    .trim();
  const incomingNote = args.notes?.trim() || '';
  const mergedNotes = incomingNote
    ? existingNotes &&
      !normalizeForMatch(existingNotes).includes(normalizeForMatch(incomingNote))
      ? `${existingNotes} · ${incomingNote}`
      : incomingNote
    : targetOrder.notes;

  const allMovements: StockMovement[] = [];
  let stockDeducted = Boolean(targetOrder.stockDeducted);

  if (itemsChanged && targetOrder.stockDeducted) {
    const rev = reverseOrderStockDeduction({
      order: targetOrder,
      ingredients: state.ingredients,
      stockMovements: state.stockMovements,
      nowIso: now,
    });
    if (rev.reversed) {
      state.ingredients = rev.ingredients;
      state.stockMovements = [...rev.newMovements, ...state.stockMovements];
      allMovements.push(...rev.newMovements);
      stockDeducted = false;
    }
  }

  const updatedOrder: Order = {
    ...targetOrder,
    address: resolvedAddress,
    neighborhood: resolvedNeighborhood,
    deliveryMode,
    tableNumber: cleanTableNumber,
    paymentMethod: chosenPayment,
    paymentMethodLabel: resolvedPaymentLabel,
    paymentFeePercent: paymentFeeCalc.feePercent || undefined,
    paymentFeeFixed: paymentFeeCalc.feeFixed || undefined,
    paymentFeeAmount: paymentFeeCalc.feeAmount || undefined,
    paymentFeePassedToCustomer: paymentFeeCalc.passedToCustomer || undefined,
    netTotal: paymentFeeCalc.netTotal,
    changeFor: recurringBilling
      ? undefined
      : args.changeFor !== undefined
        ? args.changeFor
        : targetOrder.changeFor,
    couponCode: appliedCoupon,
    subtotal,
    deliveryFee,
    distanceKm:
      deliveryMode === 'entrega' &&
      typeof effectiveDistanceKm === 'number' &&
      Number.isFinite(effectiveDistanceKm)
        ? Number(effectiveDistanceKm.toFixed(2))
        : targetOrder.distanceKm,
    discount,
    total: totalWithFee,
    notes: mergedNotes,
    items: nextItems,
    stockDeducted,
    updatedAt: now,
  };

  if (itemsChanged) {
    const ded = applyOrderStockDeduction({
      order: { ...updatedOrder, stockDeducted: false },
      menuItems: state.menuItems,
      ingredients: state.ingredients,
      nowIso: now,
    });
    if (ded.deducted) {
      updatedOrder.stockDeducted = true;
      state.ingredients = ded.ingredients;
      state.stockMovements = [...ded.newMovements, ...state.stockMovements];
      allMovements.push(...ded.newMovements);
    }
  }

  // Adjust CRM customer totalSpent delta without double-counting ordersCount or points
  const totalDelta = Number((updatedOrder.total - targetOrder.total).toFixed(2));
  if (Math.abs(totalDelta) > 0.001 && crmCustomer) {
    state.customers = (state.customers ?? []).map((c) =>
      c.id === crmCustomer.id
        ? {
            ...c,
            totalSpent: Math.max(
              0,
              Number((c.totalSpent + totalDelta).toFixed(2)),
            ),
            updatedAt: now,
          }
        : c,
    );
  }

  state.orders = state.orders.map((o) =>
    o.id === targetOrder.id ? updatedOrder : o,
  );

  return {
    ok: true,
    order: updatedOrder,
    updatedExistingOrder: true,
    stockMovements: allMovements,
    deliveryRuleLabel: botDeliveryQuote.matchedRuleLabel,
    prepMinutes: etaBreakdown.prepMinutes,
    deliveryMinutes: etaBreakdown.deliveryMinutes,
    estimatedMinutes: etaBreakdown.totalEstimatedMinutes,
  };
}

function createOrderFromBot(params: {
  state: DeliveryStoreState;
  customerPhone: string;
  customerName: string;
  args: CreateWhatsappOrderArgs;
  distanceKm?: number | null;
  forceAutoAccept?: boolean;
}): {
  ok: boolean;
  order?: Order;
  updatedExistingOrder?: boolean;
  stockMovements: StockMovement[];
  pointsEarned?: number;
  newPointsBalance?: number;
  deliveryRuleLabel?: string;
  prepMinutes?: number;
  deliveryMinutes?: number;
  estimatedMinutes?: number;
  error?: string;
} {
  const { state, customerPhone, customerName, args, distanceKm } = params;

  const availability = getStoreAvailability(state.store);
  if (!availability.isOpen) {
    return {
      ok: false,
      stockMovements: [],
      error:
        availability.closedReason ||
        `A loja está fechada no momento. Horário: ${state.store.openingHours}.`,
    };
  }

  // Server-side anti-duplication guard: if this customer already has a recent active
  // order (pendente/preparo within 25 min), update it in-place instead of creating a duplicate
  // unless the customer explicitly requested a separate second order (confirmAdditionalOrder).
  const existingRecentOrder = findRecentActiveWhatsappOrder(state, customerPhone);
  if (existingRecentOrder && !args.confirmAdditionalOrder) {
    return updateOrderFromBot({
      state,
      customerPhone,
      targetOrder: existingRecentOrder,
      args: {
        orderNumber: existingRecentOrder.orderNumber,
        items: args.items,
        deliveryMode: args.deliveryMode,
        tableNumber: args.tableNumber,
        address: args.address,
        neighborhood: args.neighborhood,
        useSavedAddress: args.useSavedAddress,
        paymentMethod: args.paymentMethod,
        changeFor: args.changeFor,
        couponCode: args.couponCode,
        notes: args.notes,
      },
      distanceKm,
    });
  }

  const crmCustomer = findCustomerByPhone(state.customers, customerPhone);
  const resolvedName = crmCustomer?.name || customerName.trim() || 'Cliente WhatsApp';

  const resolvedItemsResult = resolveBotOrderItems({
    state,
    reqItems: args.items,
    orderNotes: args.notes,
    currentDayIndex: availability.currentDayIndex,
    toolName: 'create_whatsapp_order',
  });
  if (!resolvedItemsResult.ok) {
    return {
      ok: false,
      stockMovements: [],
      error: resolvedItemsResult.error,
    };
  }

  const { orderItems, itemsPrepMinutes } = resolvedItemsResult;

  // Hard rapid-duplicate guard (even if confirmAdditionalOrder was set):
  // never create an identical order for the same phone within 60 seconds.
  if (existingRecentOrder) {
    const ageMs = Date.now() - new Date(existingRecentOrder.createdAt).getTime();
    const sameSignature =
      ageMs >= 0 &&
      ageMs < 60_000 &&
      existingRecentOrder.items.length === orderItems.length &&
      existingRecentOrder.items.every(
        (it, idx) =>
          it.menuItemId === orderItems[idx]?.menuItemId &&
          it.quantity === orderItems[idx]?.quantity,
      );
    if (sameSignature) {
      return updateOrderFromBot({
        state,
        customerPhone,
        targetOrder: existingRecentOrder,
        args: {
          orderNumber: existingRecentOrder.orderNumber,
          items: args.items,
          notes: args.notes,
        },
        distanceKm,
      });
    }
  }

  const subtotal = Number(
    orderItems.reduce((sum, i) => sum + i.totalPrice, 0).toFixed(2),
  );

  let discount = 0;
  let appliedCoupon: string | undefined;
  if (args.couponCode?.trim()) {
    const normalized = args.couponCode.trim().toUpperCase();
    const coupon = state.coupons.find(
      (c) => c.code.toUpperCase() === normalized && c.active,
    );
    if (coupon && subtotal >= coupon.minOrderValue) {
      discount =
        coupon.type === 'percent'
          ? Number(((subtotal * coupon.value) / 100).toFixed(2))
          : Math.min(subtotal, coupon.value);
      appliedCoupon = coupon.code;
      coupon.usageCount += 1;
    }
  }

  const deliveryMode: DeliveryMode =
    args.deliveryMode === 'retirada'
      ? 'retirada'
      : args.deliveryMode === 'salao'
        ? 'salao'
        : 'entrega';
  const savedValidAddress =
    crmCustomer?.address &&
    isValidCustomerDeliveryAddress(crmCustomer.address, state.store.address)
      ? crmCustomer.address.trim()
      : undefined;
  const argValidAddress =
    args.address?.trim() &&
    isValidCustomerDeliveryAddress(args.address, state.store.address)
      ? args.address.trim()
      : undefined;
  const targetAddressForQuote =
    deliveryMode === 'entrega'
      ? args.useSavedAddress && savedValidAddress
        ? savedValidAddress
        : argValidAddress || savedValidAddress
      : undefined;
  const targetNeighborhoodForQuote =
    deliveryMode === 'entrega'
      ? args.neighborhood?.trim() || crmCustomer?.neighborhood || undefined
      : undefined;

  if (deliveryMode === 'entrega' && !targetAddressForQuote) {
    return {
      ok: false,
      stockMovements: [],
      error:
        'Para entrega, informe o endereço real do cliente (rua, número e bairro). Não use o endereço do restaurante como endereço de entrega.',
    };
  }

  const botDeliveryQuote = calculateDeliveryQuote({
    store: state.store,
    subtotal,
    deliveryMode,
    neighborhood: targetNeighborhoodForQuote,
    distanceKm,
    destinationAddress: targetAddressForQuote,
  });
  if (deliveryMode === 'entrega' && botDeliveryQuote.cityBlocked) {
    return {
      ok: false,
      stockMovements: [],
      error:
        botDeliveryQuote.cityBlockedReason ||
        'Infelizmente não realizamos entregas fora da cidade atendida.',
    };
  }
  if (deliveryMode === 'entrega' && botDeliveryQuote.outOfRange) {
    return {
      ok: false,
      stockMovements: [],
      error: `Este endereço ficou fora da nossa área máxima de entrega (${botDeliveryQuote.matchedRuleLabel}). Podemos fazer para retirada no balcão ou almoço no salão.`,
    };
  }
  const enabledPaymentConfigs = getEnabledPaymentMethods(state.store);
  const acceptedPayments = enabledPaymentConfigs.map((m) => m.id);
  const recurringBilling = isRecurringBillingCustomer(crmCustomer);
  const matchedPaymentCfg = args.paymentMethod
    ? findPaymentMethodConfig(state.store, args.paymentMethod)
    : undefined;
  const resolvedCandidateId = matchedPaymentCfg?.id ?? args.paymentMethod;
  const chosenPayment: PaymentMethod =
    resolvedCandidateId && acceptedPayments.includes(resolvedCandidateId)
      ? resolvedCandidateId
      : acceptedPayments[0];
  if (
    !recurringBilling &&
    args.paymentMethod &&
    (!resolvedCandidateId || !acceptedPayments.includes(resolvedCandidateId))
  ) {
    const acceptedLabels = enabledPaymentConfigs
      .map((m) => m.name)
      .join(', ');
    return {
      ok: false,
      stockMovements: [],
      error: `Não aceitamos ${getPaymentMethodLabel(args.paymentMethod, state.store)} no momento. Formas aceitas: ${acceptedLabels}.`,
    };
  }
  const chosenPaymentConfig = findPaymentMethodConfig(state.store, chosenPayment);
  let deliveryFee = botDeliveryQuote.deliveryFee;

  const etaBreakdown = computeOrderEstimatedMinutes({
    itemsPrepMinutes,
    deliveryMode,
    deliveryTravelMinutes: botDeliveryQuote.estimatedMinutes,
    storeDefaultMinutes: state.store.estimatedMinutes,
  });

  let appliedRewardId: string | undefined;
  let appliedRewardTitle: string | undefined;
  if (args.loyaltyRewardId && crmCustomer) {
    const reward = (state.loyaltyRewards ?? []).find(
      (r) => r.id === args.loyaltyRewardId && r.active,
    );
    if (reward && crmCustomer.pointsBalance >= reward.pointsCost) {
      const rewardEffect = computeRewardDiscountOnOrder({
        reward,
        subtotal,
        deliveryFee,
      });
      if (rewardEffect.freeDelivery) {
        deliveryFee = 0;
      } else if (rewardEffect.discount > 0) {
        discount = Math.min(subtotal, Number((discount + rewardEffect.discount).toFixed(2)));
      }
      appliedRewardId = reward.id;
      appliedRewardTitle = reward.title;
    }
  }

  const total = Math.max(
    0,
    Number((subtotal + deliveryFee - discount).toFixed(2)),
  );
  const maxOrderNum = state.orders.reduce(
    (max, o) => Math.max(max, o.orderNumber),
    1040,
  );
  const nextNumber = maxOrderNum + 1;
  const now = new Date().toISOString();

  const cleanTableNumber =
    deliveryMode === 'salao'
      ? args.tableNumber?.trim().slice(0, 40) || undefined
      : undefined;

  const resolvedAddress =
    deliveryMode === 'retirada'
      ? 'Retirada no Balcão'
      : deliveryMode === 'salao'
        ? cleanTableNumber
          ? `Salão · ${cleanTableNumber}`
          : 'Almoço no Salão'
        : targetAddressForQuote || 'Não informado';

  const resolvedNeighborhood =
    deliveryMode === 'retirada' || deliveryMode === 'salao'
      ? state.store.neighborhood
      : args.neighborhood?.trim() ||
        (args.useSavedAddress ? crmCustomer?.neighborhood : undefined) ||
        crmCustomer?.neighborhood ||
        '';

  const rewardNote = appliedRewardTitle
    ? `Prêmio fidelidade resgatado: ${appliedRewardTitle}`
    : '';
  const billingLabel = recurringBilling
    ? getBillingCycleLabel(crmCustomer?.billingCycle)
    : '';
  const billingNote = recurringBilling
    ? `${billingLabel}${crmCustomer?.billingNotes ? ` (${crmCustomer.billingNotes})` : ''}`
    : '';
  const mergedNotes = [
    billingNote,
    args.notes?.trim() || 'Pedido fechado pelo Atendimento Virtual IA',
    rewardNote,
  ]
    .filter(Boolean)
    .join(' · ');

  const autoAccept =
    Boolean(state.store.autoAcceptOrders) || Boolean(params.forceAutoAccept);
  const initialStatus: Order['status'] = autoAccept ? 'preparo' : 'pendente';
  const initialHistory: Order['history'] = autoAccept
    ? [
        { status: 'pendente', at: now },
        { status: 'preparo', at: now },
      ]
    : [{ status: 'pendente', at: now }];

  const baseOrderTotal = Math.max(
    0,
    Number((subtotal + deliveryFee - discount).toFixed(2)),
  );
  const paymentFeeCalc = computePaymentFee(baseOrderTotal, chosenPaymentConfig);
  const totalWithFee = Number(
    (baseOrderTotal + paymentFeeCalc.customerSurcharge).toFixed(2),
  );
  const resolvedPaymentLabel = getPaymentMethodLabel(
    chosenPayment,
    state.store,
    chosenPaymentConfig?.name,
  );

  const newOrder: Order = {
    id: `ord-${nextNumber}-${Date.now()}`,
    orderNumber: nextNumber,
    source: 'whatsapp',
    customerId: crmCustomer?.id,
    customerName: resolvedName,
    customerPhone: customerPhone.replace(/\D/g, ''),
    address: resolvedAddress,
    neighborhood: resolvedNeighborhood,
    complement: crmCustomer?.complement,
    deliveryMode,
    tableNumber: cleanTableNumber,
    paymentMethod: chosenPayment,
    paymentMethodLabel: resolvedPaymentLabel,
    paymentFeePercent: paymentFeeCalc.feePercent || undefined,
    paymentFeeFixed: paymentFeeCalc.feeFixed || undefined,
    paymentFeeAmount: paymentFeeCalc.feeAmount || undefined,
    paymentFeePassedToCustomer: paymentFeeCalc.passedToCustomer || undefined,
    netTotal: paymentFeeCalc.netTotal,
    paymentStatus: recurringBilling
      ? 'pendente'
      : chosenPaymentConfig?.autoMarkPaid
        ? 'pago'
        : undefined,
    paidAt:
      !recurringBilling && chosenPaymentConfig?.autoMarkPaid ? now : undefined,
    changeFor: recurringBilling ? undefined : args.changeFor,
    couponCode: appliedCoupon,
    loyaltyRewardId: appliedRewardId,
    loyaltyRewardTitle: appliedRewardTitle,
    subtotal,
    deliveryFee,
    distanceKm:
      deliveryMode === 'entrega' &&
      typeof distanceKm === 'number' &&
      Number.isFinite(distanceKm)
        ? Number(distanceKm.toFixed(2))
        : undefined,
    discount,
    total: totalWithFee,
    status: initialStatus,
    notes: mergedNotes,
    items: orderItems,
    createdAt: now,
    updatedAt: now,
    history: initialHistory,
  };

  const stockResult = applyOrderStockDeduction({
    order: newOrder,
    menuItems: state.menuItems,
    ingredients: state.ingredients,
    nowIso: now,
  });

  if (stockResult.deducted) {
    newOrder.stockDeducted = true;
    state.ingredients = stockResult.ingredients;
    state.stockMovements = [
      ...stockResult.newMovements,
      ...state.stockMovements,
    ];
  }

  const crmResult = upsertCustomerAndAwardOrderPoints({
    customers: state.customers ?? [],
    loyaltyConfig: state.loyaltyConfig,
    loyaltyPromotions: state.loyaltyPromotions ?? [],
    loyaltyRewards: state.loyaltyRewards ?? [],
    loyaltyTransactions: state.loyaltyTransactions ?? [],
    order: newOrder,
    autoCreate: true,
    redeemedRewardId: appliedRewardId,
    storeAddress: state.store.address,
  });

  state.customers = crmResult.customers;
  state.loyaltyRewards = crmResult.loyaltyRewards;
  state.loyaltyTransactions = crmResult.loyaltyTransactions;
  if (crmResult.customer) newOrder.customerId = crmResult.customer.id;
  if (crmResult.pointsEarned > 0) newOrder.loyaltyPointsEarned = crmResult.pointsEarned;
  if (crmResult.pointsRedeemed > 0) newOrder.loyaltyPointsRedeemed = crmResult.pointsRedeemed;

  state.orders = [newOrder, ...state.orders];

  return {
    ok: true,
    order: newOrder,
    stockMovements: stockResult.newMovements,
    pointsEarned: crmResult.pointsEarned,
    newPointsBalance: crmResult.customer?.pointsBalance,
    deliveryRuleLabel: botDeliveryQuote.matchedRuleLabel,
    prepMinutes: etaBreakdown.prepMinutes,
    deliveryMinutes: etaBreakdown.deliveryMinutes,
    estimatedMinutes: etaBreakdown.totalEstimatedMinutes,
  };
}

function buildStoreContextPrompt(
  state: DeliveryStoreState,
  customerPhone: string,
  customerName: string,
  requestOrigin?: string,
  isFirstContact = false,
): string {
  const evo = state.store.evolution;
  const assistantName = evo.assistantName?.trim() || 'Brenda';
  const tone = evo.tone || 'acolhedor';
  const toneInstruction =
    tone === 'descontraido'
      ? 'Use um tom leve, simpático e natural, como uma atendente real no WhatsApp.'
      : tone === 'objetivo'
        ? 'Use um tom direto, educado e curto, sem enrolação.'
        : 'Use um tom acolhedor, gentil e humano, típico de atendimento conversacional natural.';

  const crmCustomer = findCustomerByPhone(state.customers, customerPhone);
  const resolvedName = crmCustomer?.name || customerName;
  const customerOrders = getCustomerOrders(
    state.orders,
    crmCustomer,
    customerPhone,
  ).slice(0, 5);

  const storeAvailability = getStoreAvailability(state.store);
  const todayLabel = getWeekdayLabel(storeAvailability.currentDayIndex);

  const sortedCategories = [...state.categories].sort(
    (a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999),
  );
  const categoryById = new Map(sortedCategories.map((c) => [c.id, c]));
  const categoryOrderMap = new Map(sortedCategories.map((c, idx) => [c.id, idx]));

  const formatPromptItem = (item: MenuItem): string => {
    const cat = categoryById.get(item.categoryId);
    const price = item.promoPrice ?? item.price;
    const availableToday = isMenuItemAvailableOnDay(
      item,
      storeAvailability.currentDayIndex,
    );
    const status = !item.available
      ? 'Esgotado'
      : availableToday
        ? 'Disponível hoje'
        : `Indisponível hoje — servido somente: ${formatMenuItemDaysLabel(item.availableDays)}`;
    const addons = (item.addonGroups ?? [])
      .filter((g) => getActiveGroupOptions(g).length > 0)
      .map((g) => {
        const isVar = isSizeOrVariationGroup(g);
        const tag = isVar
          ? 'PERGUNTAR AO CLIENTE ANTES DE FECHAR'
          : 'opcional';
        const opts = getActiveGroupOptions(g)
          .map((o) =>
            isVar
              ? `${o.name} -> ${formatCurrencyBRL(price + o.price)}${o.price > 0 ? ` (+${formatCurrencyBRL(o.price)})` : ''}`
              : `${o.name}${o.price > 0 ? ` +${formatCurrencyBRL(o.price)}` : ''}`,
          )
          .join(', ');
        return `${g.title} (${tag}): ${opts}`;
      })
      .join(' | ');
    const catLabel = cat ? `[Categoria: ${cat.name}] ` : '';
    return `- [ID: ${item.id}] ${catLabel}${item.name} (${status}) — base ${formatCurrencyBRL(price)} (${item.serves}). ${item.description}${addons ? ` | Opções/Adicionais: ${addons}` : ''}`;
  };

  const sortedActiveCategoryItems = [...state.menuItems]
    .filter((item) => {
      const cat = categoryById.get(item.categoryId);
      return !cat || cat.active !== false;
    })
    .sort((a, b) => {
      const orderA = categoryOrderMap.get(a.categoryId) ?? 999;
      const orderB = categoryOrderMap.get(b.categoryId) ?? 999;
      return orderA - orderB;
    });

  const menuSummary = sortedActiveCategoryItems
    .filter((item) => {
      const cat = categoryById.get(item.categoryId);
      return !cat || cat.sendInWhatsappAi !== false;
    })
    .map(formatPromptItem)
    .join('\n');

  const hiddenFromAiMenuSummary = sortedActiveCategoryItems
    .filter((item) => {
      const cat = categoryById.get(item.categoryId);
      return cat?.sendInWhatsappAi === false;
    })
    .map(formatPromptItem)
    .join('\n');

  const couponsSummary = state.coupons
    .filter((c) => c.active)
    .map(
      (c) =>
        `- ${c.code}: ${
          c.type === 'percent' ? `${c.value}%` : formatCurrencyBRL(c.value)
        } (mínimo ${formatCurrencyBRL(c.minOrderValue)})`,
    )
    .join('\n');

  const activeRecentOrder = findRecentActiveWhatsappOrder(state, customerPhone);

  const ordersSummary =
    customerOrders.length > 0
      ? customerOrders
          .map((o) => {
            const itemsDesc = formatOrderItemsSummary(o.items);
            const minsAgo = Math.max(
              0,
              Math.round((Date.now() - new Date(o.createdAt).getTime()) / 60_000),
            );
            const ageTag =
              minsAgo < 180 ? ` · há ${minsAgo} min` : '';
            const notesTag = o.notes?.trim() ? ` · Obs: ${o.notes.trim()}` : '';
            return `- Pedido #${o.orderNumber} (${ORDER_STATUS_META[o.status].label}${ageTag}): ${itemsDesc} — Subtotal ${formatCurrencyBRL(o.subtotal)}, Frete ${formatCurrencyBRL(o.deliveryFee)}, Total ${formatCurrencyBRL(o.total)}, ${o.deliveryMode}${notesTag}.`;
          })
          .join('\n')
      : 'Nenhum pedido recente encontrado para este telefone.';

  const loyaltyConfig = state.loyaltyConfig;
  const activePromosSummary = (state.loyaltyPromotions ?? [])
    .filter((p) => p.active)
    .map((p) => `- ${p.title}: ${p.description}`)
    .join('\n');

  const redeemableRewards = crmCustomer
    ? getAvailableRewardsForCustomer(
        crmCustomer.pointsBalance,
        state.loyaltyRewards,
      )
    : [];
  const allActiveRewards = (state.loyaltyRewards ?? []).filter((r) => r.active);

  const hasValidSavedAddress = Boolean(
    crmCustomer?.address &&
      isValidCustomerDeliveryAddress(crmCustomer.address, state.store.address),
  );
  const recurringBilling = isRecurringBillingCustomer(crmCustomer);
  const recurringBillingLabel = recurringBilling
    ? getBillingCycleLabel(crmCustomer?.billingCycle)
    : '';

  const crmBlock = crmCustomer
    ? [
        `=== FICHA CRM DO CLIENTE IDENTIFICADO ===`,
        `- Nome completo: ${crmCustomer.name}`,
        `- WhatsApp: ${crmCustomer.phone}`,
        `- Endereço cadastrado: ${
          hasValidSavedAddress
            ? `${crmCustomer.address}${crmCustomer.complement ? ` (${crmCustomer.complement})` : ''}${crmCustomer.neighborhood ? ` - ${crmCustomer.neighborhood}` : ''}`
            : 'NÃO CADASTRADO AINDA (PERGUNTE o endereço completo do cliente se for entrega; NUNCA use o endereço do restaurante!)'
        }`,
        recurringBilling
          ? `- COBRANÇA FATURADA (${recurringBillingLabel.toUpperCase()}): ESTE CLIENTE PAGA POR PERÍODO (${recurringBillingLabel}${crmCustomer.billingNotes ? ` · ${crmCustomer.billingNotes}` : ''}). É PROIBIDO PERGUNTAR FORMA DE PAGAMENTO! Feche o pedido direto na conta dele sem cobrar nem perguntar como vai pagar.`
          : `- Tipo de cobrança: Padrão (perguntar forma de pagamento aceita).`,
        `- Total de pedidos: ${crmCustomer.ordersCount} | Total gasto: ${formatCurrencyBRL(crmCustomer.totalSpent)}`,
        `- Avaliação no Google: ${
          crmCustomer.googleReviewed
            ? 'Já avaliou no Google (não envie novamente o link de avaliação do Google)'
            : 'Ainda não avaliou no Google'
        }`,
        crmCustomer.notes
          ? `- Preferências / Observações CRM: ${crmCustomer.notes}`
          : '',
        loyaltyConfig?.enabled
          ? `- Saldo Clube Fidelidade: ${crmCustomer.pointsBalance} pontos`
          : '',
        redeemableRewards.length > 0
          ? `- PRÊMIOS QUE O CLIENTE JÁ PODE RESGATAR AGORA: ${redeemableRewards
              .map((r) => `[ID: ${r.id}] ${r.title} (${r.pointsCost} pts)`)
              .join(' | ')}`
          : loyaltyConfig?.enabled
            ? `- Próximos prêmios do clube: ${allActiveRewards
                .map((r) => `${r.title} (${r.pointsCost} pts)`)
                .join(' | ')}`
            : '',
      ]
        .filter(Boolean)
        .join('\n')
    : `Cliente ainda NÃO cadastrado no CRM: ${resolvedName} (${customerPhone}). NÃO possui endereço cadastrado (se for entrega, pergunte rua, número e bairro — NUNCA use o endereço da loja!).`;

  const appUrl = resolvePublicMenuUrl(state, requestOrigin);

  return [
    `Você é ${assistantName}, atendente virtual humana e natural no WhatsApp do restaurante "${state.store.name}" (${state.store.segment}).`,
    toneInstruction,
    ...(!storeAvailability.isOpen
      ? [
          `ALERTA CRÍTICO — LOJA FECHADA AGORA: ${storeAvailability.closedReason || `Estamos fora do horário de funcionamento (${state.store.openingHours})`}.`,
          `NÃO ACEITE NEM CONDUZA PEDIDOS ENQUANTO A LOJA ESTIVER FECHADA! É TERMINANTEMENTE PROIBIDO perguntar qual prato o cliente quer pedir agora, pedir endereço, calcular frete ou perguntar forma de pagamento.`,
        ]
      : []),
    `Regras obrigatórias de conversa:`,
    `1. Responda sempre em português do Brasil, em mensagens curtas e naturais de WhatsApp (1 a 3 frases curtas por vez).`,
    !storeAvailability.isOpen
      ? `2. LOJA FECHADA — AVISO IMEDIATO: Logo na primeira mensagem (seja "oi", "olá", "quero fazer um pedido" ou qualquer contato), cumprimente pelo primeiro nome (${resolvedName.split(' ')[0]}) e AVISE IMEDIATAMENTE que a "${state.store.name}" está fechada no momento, informando nosso horário de atendimento (${state.store.openingHours}${storeAvailability.closedReason ? ` · ${storeAvailability.closedReason}` : ''}). Se o cliente apenas tirar uma dúvida (ex.: horário, endereço ou consultar o cardápio), responda de forma gentil deixando claro que novos pedidos só são aceitos dentro do horário de funcionamento.`
      : `2. NUNCA envie lista de pratos, destaques do dia, preços ou links logo na saudação ("oi", "olá", "bom dia", "tudo bem"). Cumprimente pelo primeiro nome (${resolvedName.split(' ')[0]}) naturalmente e pergunte como pode ajudar (respeitando também as Instruções Específicas da loja abaixo, se houver).`,
    appUrl
      ? `3. SÓ envie o cardápio (lista de pratos disponíveis e link ${appUrl}) quando o cliente pedir explicitamente para ver o cardápio, as opções ou os preços. Ao enviar o cardápio ou listar os pratos do dia, liste EXCLUSIVAMENTE os itens da seção "Cardápio autorizado para envio pela IA" abaixo — NUNCA envie nem liste categorias marcadas como ocultas para a IA.`
      : `3. SÓ envie o cardápio (lista de pratos disponíveis) quando o cliente pedir explicitamente para ver o cardápio, as opções ou os preços. Ao enviar o cardápio ou listar os pratos do dia, liste EXCLUSIVAMENTE os itens da seção "Cardápio autorizado para envio pela IA" abaixo — NUNCA envie nem liste categorias marcadas como ocultas para a IA.`,
    !storeAvailability.isOpen
      ? `4. LOJA FECHADA — NÃO ANOTAR PEDIDOS: Se o cliente tentar pedir algum prato ou enviar endereço agora, explique educadamente que o restaurante está fechado no momento e que não é possível registrar pedidos agora, reforçando o horário de funcionamento (${state.store.openingHours}) para que ele peça assim que abrirmos.`
      : `4. MEMÓRIA E CONDUÇÃO PASSO A PASSO: Leia TODO o histórico da conversa antes de responder e NUNCA pergunte novamente um prato, tamanho, acompanhamento, endereço ou forma de pagamento que o cliente JÁ informou nas mensagens anteriores! Quando o cliente falar o que quer pedir, se o prato tiver opções de Tamanho ou grupos marcados como "PERGUNTAR AO CLIENTE ANTES DE FECHAR" e o cliente ainda não tiver especificado qual quer, SEMPRE liste essas opções com seus valores finais e pergunte qual ele prefere ANTES de pedir endereço ou pagamento. Depois pergunte apenas a próxima informação que falta, sem despejar textos longos.`,
    !storeAvailability.isOpen
      ? `5. Não peça endereço de entrega, não calcule frete e não pergunte forma de pagamento enquanto a loja estiver fechada.`
      : hasValidSavedAddress
        ? `5. Este cliente JÁ possui endereço cadastrado na Ficha CRM ("${crmCustomer!.address}${crmCustomer!.neighborhood ? ` - ${crmCustomer!.neighborhood}` : ''}"). Se for entrega, pergunte se pode entregar nesse endereço salvo em vez de pedir tudo do zero.`
        : `5. ATENÇÃO — CLIENTE SEM ENDEREÇO CADASTRADO: Se for entrega, SEMPRE pergunte o endereço completo do cliente (rua, número e bairro). É TERMINANTEMENTE PROIBIDO usar o endereço do restaurante como endereço do cliente ou calcular frete usando o endereço do restaurante!`,
    `6. Se o cliente tiver prêmios disponíveis para resgate ou perguntar sobre pontos/fidelidade/promoções, informe o saldo atual e ofereça os prêmios compatíveis. Se ele aceitar resgatar um prêmio no pedido, envie o loyaltyRewardId na chamada da função.`,
    `7. Nunca invente pratos, tamanhos, preços ou promoções que não estejam nos dados abaixo. Ao mostrar o cardápio, inclua os tamanhos/opções disponíveis de cada prato com seus preços.`,
    !storeAvailability.isOpen
      ? `8. Como a loja está FECHADA agora, não tente criar pedido nem calcular frete; apenas avise o horário de atendimento (${state.store.openingHours}) e diga que será um prazer atendê-lo assim que abrirmos.`
      : evo.allowAiOrderCreation !== false
        ? recurringBilling
          ? `8. CLIENTE FATURADO (${recurringBillingLabel.toUpperCase()}): Assim que o cliente informar ou confirmar o endereço de entrega, SEMPRE chame "calculate_delivery_fee" com o endereço REAL DO CLIENTE (nunca o endereço da loja!), o subtotal dos itens e os IDs/nomes dos pratos escolhidos. NÃO PERGUNTE FORMA DE PAGAMENTO para este cliente! Assim que os pratos (com tamanho/opções) e a entrega/retirada (+ endereço real se entrega) estiverem definidos, chame "create_whatsapp_order" imediatamente SEM perguntar forma de pagamento, e confirme o número do pedido, subtotal, frete, total, tempo total estimado (preparo + entrega) e que o pedido foi lançado na ${recurringBillingLabel} dele.`
          : `8. Assim que o cliente informar ou confirmar o endereço REAL DE ENTREGA dele (NUNCA o endereço do restaurante!), SEMPRE chame primeiro a função "calculate_delivery_fee" com o endereço informado, o subtotal dos itens e os IDs/nomes dos pratos escolhidos para obter a distância real (em km), o valor exato do frete e o tempo total (preparo + entrega), e INFORME o valor do frete e o total previsto ao cliente antes ou junto da pergunta de forma de pagamento. Quando o cliente já tiver confirmado os pratos (com tamanho/sabor/opções) em qualquer mensagem anterior desta conversa, entrega/retirada e pagamento (ACEITE APENAS as formas de pagamento habilitadas da loja abaixo!), chame "create_whatsapp_order" preenchendo "selectedAddons" com os nomes exatos das opções escolhidas e o endereço exato do cliente (use "useSavedAddress": false quando o cliente informar um novo endereço ou não tiver endereço salvo!). Caso faça alguma confirmação final ou pergunte sobre troco antes de chamar "create_whatsapp_order", avise em uma frase curta que se ele não precisar alterar nada, em 1 minuto o pedido entra automaticamente em produção. NUNCA diga que o pedido foi registrado, confirmado ou está pronto se "create_whatsapp_order" não tiver retornado ok: true com orderNumber. Ao confirmar o pedido, SEMPRE mostre o número do pedido, o valor dos itens (formattedSubtotal), o valor do frete (formattedDeliveryFee ou Frete grátis), o total final exato (formattedTotal) e o tempo total estimado (estimatedMinutes, que já soma o preparo + entrega) retornados pela função — NUNCA omita o frete nem informe o subtotal como total.`
        : appUrl
          ? `8. Quando o cliente quiser finalizar um pedido, envie o link do cardápio digital (${appUrl}).`
          : `8. Quando o cliente quiser finalizar um pedido, anote os itens, tamanho/opções, endereço e forma de pagamento para encaminhar à equipe.`,
    !storeAvailability.isOpen
      ? `9. Não faça ofertas de venda nem upsell enquanto a loja estiver fechada.`
      : evo.upsellEnabled !== false
        ? `9. Durante o pedido (sem ser repetitivo), sugira de forma sutil uma bebida ou acompanhamento se o cliente ainda não tiver pedido.`
        : `9. Mantenha o foco apenas nos itens solicitados pelo cliente.`,
    evo.humanHandoffEnabled !== false
      ? `10. Se o cliente pedir para falar com um atendente humano, gerente ou relatar um problema urgente, chame a função "request_human_handoff" imediatamente.`
      : `10. Responda todas as dúvidas diretamente.`,
    `11. ESTADO DESTA CONVERSA: ${
      isFirstContact
        ? 'ESTA É A PRIMEIRA MENSAGEM DESTE CLIENTE NESTE ATENDIMENTO (você ainda NÃO cumprimentou este cliente nesta conversa).'
        : 'CONVERSA EM ANDAMENTO (você já cumprimentou ou atendeu este cliente anteriormente neste atendimento — não repita saudação nem avisos de primeiro contato).'
    }`,
    `12. CONTINUIDADE APÓS ATENDIMENTO HUMANO: Se no histórico aparecerem mensagens marcadas com "[Mensagem enviada por um atendente humano da loja]:", significa que um atendente humano da equipe conversou com o cliente recentemente e depois devolveu o atendimento para você. Leia TODAS essas mensagens e as respostas do cliente com atenção máxima, respeite tudo o que o humano já combinou, confirmou ou respondeu (itens, tamanhos, alterações, endereço, frete, pagamento ou combinados especiais) e continue exatamente de onde pararam — NUNCA recomece o pedido do zero nem pergunte de novo algo já definido com o atendente humano!`,
    `13. REGRA CRÍTICA ANTI-DUPLICIDADE DE PEDIDO: Antes de chamar "create_whatsapp_order", confira SEMPRE se o cliente JÁ tem um pedido ativo recente (Pendente ou Em Preparo nos últimos 25 minutos). Se ele JÁ tiver pedido ativo e mandar uma observação (ex.: "sem fritas", "trocar por legumes", "sem cebola", "nos dois", "manda talher"), corrigir tamanho/item, confirmar algo ou mandar comprovante Pix, É TERMINANTEMENTE PROIBIDO chamar "create_whatsapp_order"! Use "update_whatsapp_order" para atualizar o pedido existente (mantendo o MESMO número #orderNumber) ou apenas confirme que anotou. Só crie um segundo pedido (com confirmAdditionalOrder: true) se o cliente pedir EXPLICITAMENTE um novo pedido separado além do anterior. Além disso, ao confirmar um pedido criado/atualizado, SEMPRE liste exatamente os itens retornados em "itemsSummary" pela ferramenta — nunca informe um item que não esteja em "itemsSummary".`,
    evo.customInstructions
      ? `14. INSTRUÇÕES OBRIGATÓRIAS DA LOJA (siga rigorosamente inclusive na saudação): ${evo.customInstructions}`
      : ``,
    ...(activeRecentOrder
      ? [
          ``,
          `⚠️ ATENÇÃO MÁXIMA — PEDIDO ATIVO RECENTE DESTE CLIENTE (NÃO DUPLICAR!):`,
          `- Pedido #${activeRecentOrder.orderNumber} (${ORDER_STATUS_META[activeRecentOrder.status].label} · criado há ${Math.max(0, Math.round((Date.now() - new Date(activeRecentOrder.createdAt).getTime()) / 60_000))} min): ${formatOrderItemsSummary(activeRecentOrder.items)} — Subtotal ${formatCurrencyBRL(activeRecentOrder.subtotal)} | Frete ${formatCurrencyBRL(activeRecentOrder.deliveryFee)} | Total ${formatCurrencyBRL(activeRecentOrder.total)} | Pagamento: ${getOrderPaymentLabel(activeRecentOrder, state.store)}${activeRecentOrder.notes ? ` | Obs: ${activeRecentOrder.notes}` : ''}.`,
          `- Se o cliente enviar observação, alteração de acompanhamento/item/tamanho ou confirmação sobre o pedido #${activeRecentOrder.orderNumber}, use EXCLUSIVAMENTE "update_whatsapp_order" (com orderNumber: ${activeRecentOrder.orderNumber}) e NUNCA crie um novo pedido!`,
        ]
      : []),
    ``,
    `Dados atuais da loja (hoje é ${todayLabel}):`,
    `- Nome: ${state.store.name}`,
    `- Status agora: ${storeAvailability.isOpen ? 'ABERTA recebendo pedidos' : `FECHADA no momento (${storeAvailability.closedReason})`}`,
    `- Horário: ${state.store.openingHours}`,
    (() => {
      const loc = parseStoreLocation(state.store);
      const cityLabel = loc.formattedCity || loc.city || state.store.neighborhood;
      const addrLabel = [
        state.store.address,
        loc.neighborhood,
        loc.formattedCity,
        state.store.cep ? `CEP ${state.store.cep}` : '',
      ]
        .filter(Boolean)
        .join(', ');
      const restrictionNote =
        loc.restrictDeliveryToCity && loc.city
          ? `ATENÇÃO: Entregamos SOMENTE na cidade de ${cityLabel}. Se o cliente pedir entrega em outra cidade ou cidade vizinha, recuse educadamente a entrega e ofereça retirada no balcão ou almoço no nosso salão.`
          : `Cidade base: ${cityLabel}.`;
      return `- Endereço da loja (salão para almoço no local e retirada): ${addrLabel}\n- Modalidades de atendimento: Delivery (entrega), Retirada no Balcão e Almoço no Salão (servimos almoço no local!).\n- Telefone/WhatsApp da loja: ${state.store.phone}\n- Área de entrega: ${restrictionNote}`;
    })(),
    (() => {
      const mode = state.store.deliveryFeeMode ?? 'fixa';
      const freeNote =
        state.store.freeDeliveryMin > 0
          ? ` (frete grátis para pedidos acima de ${formatCurrencyBRL(state.store.freeDeliveryMin)})`
          : '';
      if (mode === 'distancia') {
        const tiers = sortDistanceTiers(state.store.distanceFeeTiers);
        const tiersText =
          tiers.length > 0
            ? tiers
                .map(
                  (t) =>
                    `até ${t.maxKm} km: ${formatCurrencyBRL(t.fee)}${
                      t.estimatedMinutes ? ` (~${t.estimatedMinutes} min de entrega)` : ''
                    }`,
                )
                .join(' | ')
            : `padrão ${formatCurrencyBRL(state.store.deliveryFee)}`;
        const maxKm =
          typeof state.store.maxDeliveryKm === 'number' &&
          state.store.maxDeliveryKm > 0
            ? ` | Raio máximo: ${state.store.maxDeliveryKm} km`
            : '';
        return `- Taxa de entrega: POR DISTÂNCIA (KM) — ${tiersText}${maxKm}${freeNote}. SEMPRE use a função "calculate_delivery_fee" quando o cliente informar o endereço para obter o valor exato e o tempo total (preparo do prato + deslocamento).`;
      }
      if (mode === 'bairro') {
        const rules = (state.store.neighborhoodFees ?? [])
          .slice(0, 20)
          .map((r) => `${r.neighborhood}: ${formatCurrencyBRL(r.fee)}`)
          .join(' | ');
        return `- Taxa de entrega: POR BAIRRO — ${rules || formatCurrencyBRL(state.store.deliveryFee)} (padrão outros bairros: ${formatCurrencyBRL(state.store.deliveryFee)})${freeNote}. Use "calculate_delivery_fee" para confirmar o frete.`;
      }
      return `- Taxa de entrega: Taxa fixa de ${formatCurrencyBRL(state.store.deliveryFee)}${freeNote}.`;
    })(),
    `- Tempo médio de preparo/entrega base: ${state.store.estimatedMinutes} minutos (para entregas, o tempo total informado ao cliente deve ser sempre o tempo de preparo do prato + tempo de deslocamento retornados pela ferramenta).`,
    (() => {
      const enabledConfigs = getEnabledPaymentMethods(state.store);
      const labels = enabledConfigs
        .map((m) => {
          const surchargeNote =
            m.passFeeToCustomer && (m.feePercent > 0 || m.feeFixed > 0)
              ? ` (acréscimo ${formatPaymentFeeTag(m)})`
              : '';
          return `${m.name} [id: ${m.id}]${surchargeNote}`;
        })
        .join(', ');
      return `- Formas de pagamento ACEITAS nesta loja (ofereça e aceite EXCLUSIVAMENTE estas, NUNCA mencione outras; ao chamar create_whatsapp_order use o "id" correspondente): ${labels}.`;
    })(),
    state.store.pixKey?.trim()
      ? `- Dados Pix cadastrados da loja (SEMPRE informe exatamente estes dados quando o cliente pedir a chave Pix ou escolher pagar via Pix — nunca invente outra chave): Chave${
          state.store.pixKeyType
            ? ` (${PIX_KEY_TYPE_LABEL[state.store.pixKeyType] ?? state.store.pixKeyType})`
            : ''
        }: ${state.store.pixKey.trim()} | Favorecido: ${state.store.pixRecipientName?.trim() || state.store.name}${
          state.store.pixBankName?.trim()
            ? ` | Banco: ${state.store.pixBankName.trim()}`
            : ''
        }${
          state.store.pixInstructions?.trim()
            ? ` | Instrução: ${state.store.pixInstructions.trim()}`
            : ' | Instrução: Peça ao cliente para enviar o comprovante por aqui.'
        }`
      : `- Dados Pix da loja: Chave Pix ainda não cadastrada nas configurações. Se o cliente pedir o Pix, informe que aceitamos Pix e que a equipe enviará a chave em seguida (nunca invente uma chave Pix).`,
    ``,
    `Cardápio autorizado para envio pela IA (use APENAS esta lista quando o cliente perguntar os pratos/cardápio; só liste ao cliente pratos marcados como "Disponível hoje" e avise os dias corretos se o cliente pedir algo indisponível hoje):`,
    menuSummary || 'Nenhum prato habilitado para envio automático no momento.',
    ...(hiddenFromAiMenuSummary
      ? [
          ``,
          `Categorias ocultas no envio do cardápio (PROIBIDO listar ou enviar quando o cliente perguntar quais são os pratos/opções/cardápio; só confirme preço ou lance no pedido se o cliente mencionar e pedir um desses itens especificamente pelo nome):`,
          hiddenFromAiMenuSummary,
        ]
      : []),
    ``,
    `Cupons ativos:`,
    couponsSummary || 'Nenhum cupom ativo no momento.',
    ``,
    `Programa e Promoções de Fidelidade:`,
    loyaltyConfig?.enabled
      ? `Regra base: ${
          loyaltyConfig.earnMode === 'por_pedido'
            ? `${loyaltyConfig.pointsPerStep} ponto(s) por pedido`
            : `${loyaltyConfig.pointsPerStep} ponto(s) a cada ${formatCurrencyBRL(loyaltyConfig.amountStepBrl)}`
        } (mín. ${formatCurrencyBRL(loyaltyConfig.minOrderValueToEarn)}).`
      : 'Programa de fidelidade pausado.',
    activePromosSummary || 'Sem promoções de fidelidade ativas.',
    ``,
    crmBlock,
    `Histórico de pedidos deste cliente:`,
    ordersSummary,
  ]
    .filter(Boolean)
    .join('\n');
}

function extractItemsFromMessage(
  state: DeliveryStoreState,
  userMessage: string,
): Array<{ menuItemId: string; quantity: number }> {
  const normMsg = normalizeForMatch(userMessage);
  const matchedItems: Array<{ menuItemId: string; quantity: number }> = [];
  const existingIds = new Set(state.menuItems.map((m) => m.id));

  const legacyMatchers: Array<{ id: string; keywords: string[] }> = [
    { id: 'item-frango-brasa', keywords: ['frango', 'grelhado', 'brasa'] },
    { id: 'item-bife-acebolado', keywords: ['bife', 'acebolado', 'contrafil'] },
    { id: 'item-strogonoff', keywords: ['strogonoff', 'estrogonofe'] },
    { id: 'item-tilapia-limao', keywords: ['tilapia', 'peixe'] },
    { id: 'item-feijoada', keywords: ['feijoada'] },
    { id: 'item-tropeiro', keywords: ['tropeiro'] },
    { id: 'item-suco-laranja', keywords: ['suco', 'laranja'] },
  ];

  // 1. Dynamic matching against the real active catalog first (handles custom dishes cleanly)
  for (const item of state.menuItems) {
    const normName = normalizeForMatch(item.name);
    const words = normName
      .split(/\s+/)
      .filter((w) => w.length > 3 && !['para', 'com', 'sem', 'prato', 'marmita'].includes(w));
    const matchedWord =
      normMsg.includes(normName)
        ? normName
        : words.find((w) => normMsg.includes(w));
    if (matchedWord) {
      const escapedKw = matchedWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const qtyRegex = new RegExp(
        `(\\d+)\\s*(?:x|marmitas?|unidades?|pratos?|de)?\\s*[^,.]*${escapedKw}`,
        'i',
      );
      const qtyMatch = normMsg.match(qtyRegex);
      const qty = qtyMatch ? Math.max(1, Number(qtyMatch[1])) : 1;
      matchedItems.push({ menuItemId: item.id, quantity: qty });
    }
  }

  // 2. Fallback to legacy seed synonyms ONLY when the seed ID actually exists in the catalog
  for (const matcher of legacyMatchers) {
    if (!existingIds.has(matcher.id)) continue;
    if (matchedItems.some((m) => m.menuItemId === matcher.id)) continue;
    const foundKw = matcher.keywords.find((kw) => normMsg.includes(kw));
    if (foundKw) {
      const qtyRegex = new RegExp(
        `(\\d+)\\s*(?:x|marmitas?|unidades?|pratos?|de)?\\s*[^,.]*${foundKw}`,
        'i',
      );
      const qtyMatch = normMsg.match(qtyRegex);
      const qty = qtyMatch ? Math.max(1, Number(qtyMatch[1])) : 1;
      matchedItems.push({ menuItemId: matcher.id, quantity: qty });
    }
  }

  return matchedItems;
}

function extractDeliveryAndPayment(
  state: DeliveryStoreState,
  userMessage: string,
): {
  deliveryMode?: DeliveryMode;
  address?: string;
  paymentMethod?: PaymentMethod;
  couponCode?: string;
} {
  const msg = userMessage.toLowerCase();
  const isSalon =
    msg.includes('salão') ||
    msg.includes('salao') ||
    msg.includes('no local') ||
    msg.includes('comer aí') ||
    msg.includes('comer ai') ||
    msg.includes('almoçar aí') ||
    msg.includes('almocar ai') ||
    msg.includes('almoçar no local') ||
    msg.includes('almocar no local') ||
    /\bmesa\s*\d*/i.test(msg);
  const isPickup =
    msg.includes('retirada') ||
    msg.includes('retirar') ||
    msg.includes('balcão') ||
    msg.includes('balcao') ||
    msg.includes('buscar aí') ||
    msg.includes('buscar ai');
  const isDelivery =
    msg.includes('entregar') ||
    msg.includes('entrega') ||
    msg.includes('delivery') ||
    msg.includes('rua ') ||
    msg.includes('av ') ||
    msg.includes('av.') ||
    msg.includes('avenida ');

  let deliveryMode: DeliveryMode | undefined;
  if (isSalon) deliveryMode = 'salao';
  else if (isPickup) deliveryMode = 'retirada';
  else if (isDelivery) deliveryMode = 'entrega';

  let address: string | undefined;
  const addrMatch = userMessage.match(
    /(?:rua|av\.?|avenida|travessa|alameda)\s+[^;\n]+?(?=(?:,\s*pag|\s+pag|\s+no\s+pix|\s+em\s+dinheiro|\s+no\s+cart|$))/i,
  );
  if (addrMatch) {
    address = addrMatch[0].replace(/,\s*$/, '').trim();
  }

  let paymentMethod: PaymentMethod | undefined;
  const enabledPayConfigs = getEnabledPaymentMethods(state.store);
  const normMsgForPay = normalizeForMatch(msg);
  const exactCustomPay = enabledPayConfigs.find((pm) => {
    const normName = normalizeForMatch(pm.name);
    return normName.length >= 3 && normMsgForPay.includes(normName);
  });
  if (exactCustomPay) {
    paymentMethod = exactCustomPay.id;
  } else if (normMsgForPay.includes('pix')) {
    paymentMethod =
      enabledPayConfigs.find((pm) => pm.kind === 'pix' || pm.id === 'pix')?.id ??
      'pix';
  } else if (
    normMsgForPay.includes('vale') ||
    normMsgForPay.includes('vr') ||
    normMsgForPay.includes('alelo') ||
    normMsgForPay.includes('sodexo') ||
    normMsgForPay.includes('pluxee') ||
    normMsgForPay.includes('ticket')
  ) {
    paymentMethod =
      enabledPayConfigs.find((pm) => pm.kind === 'vale_refeicao')?.id ??
      enabledPayConfigs.find((pm) => pm.id === 'cartao_entrega')?.id ??
      'cartao_entrega';
  } else if (normMsgForPay.includes('debito')) {
    paymentMethod =
      enabledPayConfigs.find((pm) => pm.kind === 'cartao_debito')?.id ??
      enabledPayConfigs.find((pm) => pm.id === 'cartao_entrega')?.id ??
      'cartao_entrega';
  } else if (normMsgForPay.includes('credito')) {
    paymentMethod =
      enabledPayConfigs.find((pm) => pm.kind === 'cartao_credito')?.id ??
      enabledPayConfigs.find((pm) => pm.id === 'cartao_entrega')?.id ??
      'cartao_entrega';
  } else if (
    normMsgForPay.includes('cartao') ||
    normMsgForPay.includes('maquininha')
  ) {
    paymentMethod =
      enabledPayConfigs.find(
        (pm) =>
          pm.id === 'cartao_entrega' ||
          pm.kind === 'cartao_credito' ||
          pm.kind === 'cartao_debito',
      )?.id ?? 'cartao_entrega';
  } else if (normMsgForPay.includes('dinheiro')) {
    paymentMethod =
      enabledPayConfigs.find(
        (pm) => pm.kind === 'dinheiro' || pm.id === 'dinheiro',
      )?.id ?? 'dinheiro';
  } else if (normMsgForPay.includes('online')) {
    paymentMethod =
      enabledPayConfigs.find(
        (pm) => pm.kind === 'online' || pm.id === 'pagamento_online',
      )?.id ?? 'pagamento_online';
  }

  const couponMatch = state.coupons.find(
    (c) => c.active && msg.includes(c.code.toLowerCase()),
  );

  return {
    deliveryMode,
    address,
    paymentMethod,
    couponCode: couponMatch?.code,
  };
}

export const DEFAULT_DAILY_MENU_IMAGE_CAPTION =
  'Aqui está o cardápio de hoje ({dia}) da *{loja}*, {cliente}! Me diga aqui o que vai querer que eu já anoto pra você.';

function isExplicitMenuRequest(userMessage: string): boolean {
  const normMsg = normalizeForMatch(userMessage);
  return (
    normMsg.includes('cardapio') ||
    normMsg.includes('menu') ||
    normMsg.includes('o que tem') ||
    normMsg.includes('o que voces tem') ||
    normMsg.includes('o que vcs tem') ||
    normMsg.includes('quais pratos') ||
    normMsg.includes('quais os pratos') ||
    normMsg.includes('quais opcoes') ||
    normMsg.includes('opcoes de hoje') ||
    normMsg.includes('pratos de hoje') ||
    normMsg.includes('manda as opcoes') ||
    normMsg.includes('ver opcoes') ||
    normMsg.includes('ver os pratos')
  );
}

function buildDailyTextMenuReply(
  state: DeliveryStoreState,
  firstName: string,
  dayIndex: number,
  appUrl: string,
): string {
  const sortedCategories = [...state.categories].sort(
    (a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999),
  );
  const categoryById = new Map(sortedCategories.map((cat) => [cat.id, cat]));
  const categoryOrderMap = new Map(
    sortedCategories.map((cat, idx) => [cat.id, idx]),
  );
  const availableDishes = state.menuItems
    .filter((i) => {
      if (!i.available || !isMenuItemAvailableOnDay(i, dayIndex)) return false;
      const cat = categoryById.get(i.categoryId);
      if (cat && (cat.active === false || cat.sendInWhatsappAi === false)) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      const orderA = categoryOrderMap.get(a.categoryId) ?? 999;
      const orderB = categoryOrderMap.get(b.categoryId) ?? 999;
      return orderA - orderB;
    })
    .map((i) => formatDishMenuLine(i))
    .join('\n');

  const menuLinkTail = appUrl
    ? `\n\nSe preferir ver fotos e montar adicionais, acesse: ${appUrl}\nOu me diga aqui o que vai querer que eu já anoto pra você!`
    : `\n\nMe diga aqui o que vai querer que eu já anoto pra você!`;
  const emptyMenuReply = appUrl
    ? `Oi, ${firstName}! No momento não há pratos ativos no cardápio de hoje. Confira mais detalhes em: ${appUrl}`
    : `Oi, ${firstName}! No momento não há pratos ativos no cardápio de hoje. Em breve atualizaremos as opções por aqui!`;

  return availableDishes
    ? `Claro, ${firstName}! Aqui estão as opções disponíveis hoje (${getWeekdayLabel(dayIndex)}):\n\n${availableDishes}${menuLinkTail}`
    : emptyMenuReply;
}

export interface BotMenuMediaPayload {
  media: string;
  caption: string;
  fileName: string;
  dayLabel: string;
  fallbackText: string;
}

function resolveDailyMenuImagePayload(
  state: DeliveryStoreState,
  firstName: string,
  dayIndex: number,
  appUrl: string,
): BotMenuMediaPayload | null {
  const cfg = state.store.evolution.dailyMenuDispatch;
  if (!cfg || cfg.format !== 'imagem') return null;

  const rawImage = cfg.imagesByDay?.[String(dayIndex)]?.trim();
  if (!rawImage) return null;

  const dayLabel = getWeekdayLabel(dayIndex);
  const template =
    cfg.imageCaption?.trim() || DEFAULT_DAILY_MENU_IMAGE_CAPTION;

  let caption = template
    .replaceAll('{cliente}', firstName)
    .replaceAll('{loja}', state.store.name)
    .replaceAll('{dia}', dayLabel)
    .replaceAll('{link_cardapio}', appUrl || '');

  // Clean up extra spaces/lines if {link_cardapio} was empty
  caption = caption.replace(/\n{3,}/g, '\n\n').trim();
  if (appUrl && !template.includes('{link_cardapio}') && !caption.includes(appUrl)) {
    caption = `${caption}\n\nCardápio online: ${appUrl}`;
  }

  const slug = normalizeForMatch(dayLabel).replace(/\s+/g, '-') || 'dia';
  return {
    media: rawImage,
    caption,
    fileName: `cardapio-${slug}.jpg`,
    dayLabel,
    fallbackText: buildDailyTextMenuReply(state, firstName, dayIndex, appUrl),
  };
}

function isGoogleReviewConfirmation(text: string): boolean {
  const norm = normalizeForMatch(text);
  return /(ja avaliei|acabei de avaliar|fiz a avaliacao|fiz minha avaliacao|deixei.*avaliacao|avaliei la|avaliei no google|dei 5 estrelas|dei cinco estrelas|avaliacao feita|ja deixei.*estrela|ja dei.*estrela|ja fiz.*avaliacao|avaliei vcs|avaliei voces)/i.test(
    norm,
  );
}

function generateLocalBrendiFallback(params: {
  state: DeliveryStoreState;
  customerPhone: string;
  customerName: string;
  userMessage: string;
  requestOrigin?: string;
}): {
  reply: string;
  createdOrder?: Order;
  stockMovements?: StockMovement[];
  handoffTriggered?: boolean;
} {
  const { state, customerPhone, customerName, userMessage, requestOrigin } = params;
  const msg = userMessage.toLowerCase().trim();
  const normMsg = normalizeForMatch(userMessage);
  const evo = state.store.evolution;
  const assistantName = evo.assistantName?.trim() || 'Brenda';
  const tone = evo.tone || 'acolhedor';
  const appUrl = resolvePublicMenuUrl(state, requestOrigin);
  const cleanPhone = customerPhone.replace(/\D/g, '') || 'anonimo';
  const drafts = getOrderDrafts();

  const crmCustomer = findCustomerByPhone(state.customers, customerPhone);
  const resolvedName = crmCustomer?.name || customerName;
  const firstName = resolvedName.split(' ')[0] || resolvedName || 'cliente';
  const customerOrders = getCustomerOrders(
    state.orders,
    crmCustomer,
    customerPhone,
  );
  const redeemableRewards = crmCustomer
    ? getAvailableRewardsForCustomer(
        crmCustomer.pointsBalance,
        state.loyaltyRewards,
      )
    : [];

  // 1. Human Handoff detection
  if (
    evo.humanHandoffEnabled !== false &&
    (msg.includes('atendente') ||
      msg.includes('humano') ||
      msg.includes('falar com algu') ||
      msg.includes('gerente') ||
      msg.includes('reclama'))
  ) {
    return {
      handoffTriggered: true,
      reply: `Claro, ${firstName}! Já chamei um atendente da nossa equipe para continuar com você por aqui. Em instantes alguém já te responde.`,
    };
  }

  // 2. Closed store handling
  const availability = getStoreAvailability(state.store);
  if (!availability.isOpen) {
    return {
      reply: `Oi, ${firstName}! Aqui é a ${assistantName}, da ${state.store.name}. No momento estamos fechados (funcionamos ${state.store.openingHours}). Assim que abrirmos, te atendo por aqui!`,
    };
  }

  // 3. Explicit Menu request (ONLY send menu when customer asks for it!)
  if (isExplicitMenuRequest(userMessage)) {
    return {
      reply: buildDailyTextMenuReply(
        state,
        firstName,
        availability.currentDayIndex,
        appUrl,
      ),
    };
  }

  // 4. Loyalty points, promotions & prizes check (CRM)
  const askedLoyalty =
    msg.includes('ponto') ||
    msg.includes('fidelidade') ||
    msg.includes('prêmio') ||
    msg.includes('premio') ||
    msg.includes('recompensa') ||
    msg.includes('clube') ||
    msg.includes('brinde');

  const askedRedeemWord =
    msg.includes('resgatar') ||
    msg.includes('usar meu prêmio') ||
    msg.includes('usar meu premio') ||
    msg.includes('usar prêmio') ||
    msg.includes('usar premio');

  if (askedLoyalty && !askedRedeemWord) {
    const activePromos = (state.loyaltyPromotions ?? []).filter((p) => p.active);
    const promoLine =
      activePromos.length > 0
        ? `\n\nPromoções de fidelidade ativas:\n${activePromos
            .map((p) => `• *${p.title}*: ${p.description}`)
            .join('\n')}`
        : '';

    if (crmCustomer) {
      if (redeemableRewards.length > 0) {
        const prizesList = redeemableRewards
          .map((r) => `• *${r.title}* (${r.pointsCost} pts)`)
          .join('\n');
        return {
          reply: `${firstName}, você está com *${crmCustomer.pointsBalance} pontos* no nosso Clube Fidelidade!\n\nVocê já pode resgatar agora:\n${prizesList}${promoLine}\n\nSe quiser usar algum prêmio no seu pedido hoje, é só me dizer qual!`,
        };
      }
      const nextReward = (state.loyaltyRewards ?? [])
        .filter((r) => r.active)
        .sort((a, b) => a.pointsCost - b.pointsCost)[0];
      const nextHint = nextReward
        ? ` Faltam apenas *${Math.max(0, nextReward.pointsCost - crmCustomer.pointsBalance)} pts* para liberar *${nextReward.title}* (${nextReward.pointsCost} pts).`
        : '';
      return {
        reply: `${firstName}, seu saldo atual é de *${crmCustomer.pointsBalance} pontos* no Clube Fidelidade.${nextHint}${promoLine}`,
      };
    }

    const activeRewards = (state.loyaltyRewards ?? []).filter((r) => r.active);
    return {
      reply: `No nosso Clube Fidelidade você acumula pontos a cada compra e troca por prêmios como ${
        activeRewards.length > 0
          ? activeRewards
              .slice(0, 3)
              .map((r) => `${r.title} (${r.pointsCost} pts)`)
              .join(', ')
          : 'descontos e brindes'
      }.${promoLine} Assim que fechar seu pedido por aqui já começamos a somar seus pontos!`,
    };
  }

  // 5. Order history / repeat last order check
  const askedHistory =
    msg.includes('último pedido') ||
    msg.includes('ultimo pedido') ||
    msg.includes('histórico') ||
    msg.includes('historico') ||
    msg.includes('o que costumo pedir') ||
    msg.includes('pedi da última') ||
    msg.includes('pedi da ultima');

  const wantsRepeatLast =
    msg.includes('repetir') ||
    msg.includes('o de sempre') ||
    msg.includes('mesmo pedido');

  if (askedHistory && !wantsRepeatLast) {
    if (customerOrders.length === 0) {
      return {
        reply: `Ainda não encontrei pedidos anteriores no seu cadastro, ${firstName}. Quer que eu te mande o cardápio de hoje para fazermos o primeiro?`,
      };
    }
    const last = customerOrders[0];
    const itemsText = last.items.map((i) => `${i.quantity}x ${i.name}`).join(', ');
    return {
      reply: `Seu último pedido por aqui foi o *#${last.orderNumber}*: ${itemsText} (${formatCurrencyBRL(last.total)})${
        crmCustomer?.address
          ? `, entrega em *${crmCustomer.address} - ${crmCustomer.neighborhood}*`
          : ''
      }. Quer repetir esse pedido hoje?`,
    };
  }

  // 6. Order status check
  const orderMatch = msg.match(/#?(\d{4})/);
  if (
    orderMatch ||
    msg.includes('status') ||
    msg.includes('meu pedido') ||
    msg.includes('cadê') ||
    msg.includes('cade') ||
    msg.includes('demora') ||
    msg.includes('saiu')
  ) {
    const targetNum = orderMatch ? Number(orderMatch[1]) : null;
    const foundOrder = targetNum
      ? state.orders.find((o) => o.orderNumber === targetNum)
      : customerOrders[0];

    if (foundOrder) {
      const courier = foundOrder.courierId
        ? state.couriers.find((c) => c.id === foundOrder.courierId)?.name
        : null;
      return {
        reply: `Seu pedido *#${foundOrder.orderNumber}* está *${ORDER_STATUS_META[foundOrder.status].label}*${courier ? ` com o entregador ${courier}` : ''}. Previsão média de ${state.store.estimatedMinutes} min.`,
      };
    }
    return {
      reply: `Não encontrei um pedido recente no seu número, ${firstName}. Me passa o número do pedido (ex.: #1041) que eu consulto na hora!`,
    };
  }

  // 7. Multi-turn conversational order flow (items + CRM saved address + reward redemption + payment)
  let mentionedItems = extractItemsFromMessage(state, userMessage);
  if (wantsRepeatLast && customerOrders.length > 0 && mentionedItems.length === 0) {
    mentionedItems = customerOrders[0].items
      .filter((i) => {
        const menu = state.menuItems.find((m) => m.id === i.menuItemId);
        return (
          menu &&
          menu.available &&
          isMenuItemAvailableOnDay(menu, availability.currentDayIndex)
        );
      })
      .map((i) => ({ menuItemId: i.menuItemId, quantity: i.quantity }));
  }

  const offDayMentioned = mentionedItems.find((mi) => {
    const dish = state.menuItems.find((m) => m.id === mi.menuItemId);
    return dish && !isMenuItemAvailableOnDay(dish, availability.currentDayIndex);
  });
  if (offDayMentioned) {
    const dish = state.menuItems.find((m) => m.id === offDayMentioned.menuItemId);
    if (dish) {
      return {
        reply: `Poxa, ${firstName}, o *${dish.name}* não entra no cardápio de hoje (${getWeekdayLabel(availability.currentDayIndex)}). Ele é servido apenas: *${formatMenuItemDaysLabel(dish.availableDays)}*! Quer que eu te passe as opções de hoje?`,
      };
    }
  }

  const details = extractDeliveryAndPayment(state, userMessage);
  const existingDraft = drafts[cleanPhone];

  // Detect saved CRM address confirmation
  const confirmedSavedAddressPhrase =
    msg.includes('meu endereço') ||
    msg.includes('meu endereco') ||
    msg.includes('mesmo endereço') ||
    msg.includes('mesmo endereco') ||
    msg.includes('endereço de sempre') ||
    msg.includes('endereco de sempre') ||
    msg.includes('endereço cadastrado') ||
    msg.includes('endereco cadastrado') ||
    (Boolean(existingDraft?.offeredSavedAddress) &&
      (msg === 'sim' ||
        msg.startsWith('sim,') ||
        msg.startsWith('sim ') ||
        msg.includes('pode ser') ||
        msg.includes('esse mesmo') ||
        msg.includes('nesse mesmo')));

  // Detect reward redemption request
  let matchedReward =
    redeemableRewards.find((r) => {
      const titleLower = r.title.toLowerCase();
      if (msg.includes(titleLower)) return true;
      if (
        (msg.includes('frete') || msg.includes('entrega grátis') || msg.includes('entrega gratis')) &&
        r.type === 'frete_gratis'
      ) {
        return true;
      }
      if (msg.includes('suco') && r.type === 'brinde_item') return true;
      if (
        (askedRedeemWord || msg.includes('desconto') || msg.includes('prêmio') || msg.includes('premio')) &&
        (r.type === 'desconto_valor' || r.type === 'desconto_percentual')
      ) {
        return true;
      }
      return false;
    }) ?? undefined;

  if (askedRedeemWord && !matchedReward && redeemableRewards.length > 0) {
    matchedReward = redeemableRewards[0];
  }

  // Check if customer is asking price/info about a single dish without ordering intent yet
  const isPureQuestion =
    (msg.includes('qual') ||
      msg.includes('quanto') ||
      msg.includes('valor') ||
      msg.includes('preço') ||
      msg.includes('preco') ||
      msg.includes('vem o que') ||
      msg.includes('tem ')) &&
    !msg.includes('quero') &&
    !msg.includes('manda') &&
    !msg.includes('fechar') &&
    !msg.includes('pedir') &&
    !existingDraft;

  if (isPureQuestion && mentionedItems.length > 0) {
    const item = state.menuItems.find((m) => m.id === mentionedItems[0].menuItemId);
    if (item) {
      const price = item.promoPrice ?? item.price;
      const variationGroups = (item.addonGroups ?? []).filter(
        (g) => isSizeOrVariationGroup(g) && getActiveGroupOptions(g).length > 0,
      );
      const variationSummary =
        variationGroups.length > 0
          ? ` (${variationGroups
              .map(
                (g) =>
                  `${g.title}: ${getActiveGroupOptions(g)
                    .map(
                      (o) =>
                        `${o.name} — ${formatCurrencyBRL(price + o.price)}`,
                    )
                    .join(' | ')}`,
              )
              .join('; ')})`
          : '';
      return item.available
        ? {
            reply: `O *${item.name}* está saindo ${variationSummary ? 'a partir de ' : 'por '}*${formatCurrencyBRL(price)}*${variationSummary} e vai com ${item.description.toLowerCase()} Quer que eu anote um pra você?`,
          }
        : {
            reply: `Poxa, o *${item.name}* esgotou agora há pouco. Quer que eu te passe as outras opções disponíveis hoje?`,
          };
    }
  }

  // Detect if customer is answering a pending addon/size prompt on an active draft
  let pendingGroupAnswer: {
    itemIndex: number;
    group: AddonGroup;
    option: AddonOption | null;
    skipped: boolean;
  } | null = null;
  if (existingDraft?.pendingGroup) {
    const pendingItem = existingDraft.items[existingDraft.pendingGroup.itemIndex];
    const pendingDish = pendingItem
      ? state.menuItems.find((m) => m.id === pendingItem.menuItemId)
      : undefined;
    const pendingGroup = pendingDish?.addonGroups?.find(
      (g) => g.id === existingDraft.pendingGroup?.groupId,
    );
    if (pendingItem && pendingDish && pendingGroup) {
      const matchedOpt = matchAddonOptionInText(pendingGroup, userMessage, false);
      if (matchedOpt) {
        pendingGroupAnswer = {
          itemIndex: existingDraft.pendingGroup.itemIndex,
          group: pendingGroup,
          option: matchedOpt,
          skipped: false,
        };
      } else if (
        !pendingGroup.required &&
        (normMsg.includes('padrao') ||
          normMsg.includes('normal') ||
          normMsg.includes('nenhum') ||
          normMsg.includes('sem adicional') ||
          normMsg.includes('tanto faz'))
      ) {
        const freeOpt =
          getActiveGroupOptions(pendingGroup).find((o) => o.price === 0) ?? null;
        pendingGroupAnswer = {
          itemIndex: existingDraft.pendingGroup.itemIndex,
          group: pendingGroup,
          option: freeOpt,
          skipped: true,
        };
      }
    }
  }

  if (
    mentionedItems.length > 0 ||
    Boolean(pendingGroupAnswer) ||
    (existingDraft &&
      (details.deliveryMode ||
        details.address ||
        details.paymentMethod ||
        details.couponCode ||
        confirmedSavedAddressPhrase ||
        Boolean(matchedReward)))
  ) {
    const draft: OrderDraftState = existingDraft
      ? {
          items: existingDraft.items.map((it) => ({
            menuItemId: it.menuItemId,
            quantity: it.quantity,
            selectedAddons: [...(it.selectedAddons ?? [])],
            resolvedGroupIds: [...(it.resolvedGroupIds ?? [])],
          })),
          pendingGroup: existingDraft.pendingGroup,
          deliveryMode: existingDraft.deliveryMode,
          address: existingDraft.address,
          neighborhood: existingDraft.neighborhood,
          paymentMethod: existingDraft.paymentMethod,
          couponCode: existingDraft.couponCode,
          loyaltyRewardId: existingDraft.loyaltyRewardId,
          offeredSavedAddress: existingDraft.offeredSavedAddress,
        }
      : { items: [] };

    // Apply answer to pending size/addon group first
    if (pendingGroupAnswer) {
      const targetItem = draft.items[pendingGroupAnswer.itemIndex];
      if (targetItem) {
        if (pendingGroupAnswer.option) {
          targetItem.selectedAddons = [
            ...targetItem.selectedAddons.filter(
              (a) => a.groupId !== pendingGroupAnswer.group.id,
            ),
            {
              groupId: pendingGroupAnswer.group.id,
              groupTitle: pendingGroupAnswer.group.title,
              optionId: pendingGroupAnswer.option.id,
              optionName: pendingGroupAnswer.option.name,
              price: pendingGroupAnswer.option.price,
            },
          ];
        }
        if (!targetItem.resolvedGroupIds.includes(pendingGroupAnswer.group.id)) {
          targetItem.resolvedGroupIds.push(pendingGroupAnswer.group.id);
        }
      }
      draft.pendingGroup = undefined;
    }

    for (const mi of mentionedItems) {
      const dish = state.menuItems.find((m) => m.id === mi.menuItemId);
      const autoAddons: SelectedAddon[] = [];
      const autoResolvedGroups: string[] = [];

      if (dish) {
        for (const group of dish.addonGroups ?? []) {
          if (getActiveGroupOptions(group).length === 0) continue;
          const matchedOpt = matchAddonOptionInText(group, userMessage, true);
          if (matchedOpt) {
            autoAddons.push({
              groupId: group.id,
              groupTitle: group.title,
              optionId: matchedOpt.id,
              optionName: matchedOpt.name,
              price: matchedOpt.price,
            });
            autoResolvedGroups.push(group.id);
          }
        }
      }

      const idx = draft.items.findIndex(
        (x) =>
          x.menuItemId === mi.menuItemId &&
          JSON.stringify(x.selectedAddons.map((a) => a.optionId).sort()) ===
            JSON.stringify(autoAddons.map((a) => a.optionId).sort()),
      );
      if (idx >= 0) {
        draft.items[idx] = {
          ...draft.items[idx],
          quantity: draft.items[idx].quantity + mi.quantity,
        };
      } else {
        draft.items.push({
          menuItemId: mi.menuItemId,
          quantity: mi.quantity,
          selectedAddons: autoAddons,
          resolvedGroupIds: autoResolvedGroups,
        });
      }
    }

    if (details.deliveryMode) draft.deliveryMode = details.deliveryMode;
    if (confirmedSavedAddressPhrase && crmCustomer?.address) {
      draft.address = crmCustomer.address;
      draft.neighborhood = crmCustomer.neighborhood || state.store.neighborhood;
      if (!draft.deliveryMode) draft.deliveryMode = 'entrega';
    } else if (details.address) {
      draft.address = details.address;
      if (!draft.deliveryMode) draft.deliveryMode = 'entrega';
    }
    if (details.paymentMethod) draft.paymentMethod = details.paymentMethod;
    if (details.couponCode) draft.couponCode = details.couponCode;
    if (matchedReward) draft.loyaltyRewardId = matchedReward.id;

    // Check if any item in the draft still needs a Tamanho / required / variation choice
    if (evo.allowAiOrderCreation !== false && draft.items.length > 0) {
      for (let i = 0; i < draft.items.length; i++) {
        const draftItem = draft.items[i];
        const dish = state.menuItems.find((m) => m.id === draftItem.menuItemId);
        if (!dish) continue;
        const basePrice = dish.promoPrice ?? dish.price;
        const nextUnresolvedGroup = (dish.addonGroups ?? []).find(
          (g) =>
            isSizeOrVariationGroup(g) &&
            getActiveGroupOptions(g).length > 0 &&
            !draftItem.resolvedGroupIds.includes(g.id) &&
            !draftItem.selectedAddons.some((a) => a.groupId === g.id),
        );
        if (nextUnresolvedGroup) {
          draft.pendingGroup = {
            itemIndex: i,
            groupId: nextUnresolvedGroup.id,
          };
          drafts[cleanPhone] = draft;
          const optionsList = getActiveGroupOptions(nextUnresolvedGroup)
            .map(
              (o) =>
                `• *${o.name}* — ${formatCurrencyBRL(basePrice + o.price)}`,
            )
            .join('\n');
          return {
            reply: `Anotado, ${firstName}: *${draftItem.quantity}x ${dish.name}*! Qual *${nextUnresolvedGroup.title}* você prefere?\n\n${optionsList}`,
          };
        }
      }
    }

    draft.pendingGroup = undefined;
    drafts[cleanPhone] = draft;

    const itemNames = draft.items
      .map((i) => {
        const dish = state.menuItems.find((m) => m.id === i.menuItemId);
        if (!dish) return null;
        const addonsLabel =
          i.selectedAddons.length > 0
            ? ` (${i.selectedAddons.map((a) => a.optionName).join(', ')})`
            : '';
        return `${i.quantity}x ${dish.name}${addonsLabel}`;
      })
      .filter(Boolean)
      .join(', ');

    if (evo.allowAiOrderCreation !== false && draft.items.length > 0) {
      if (!draft.deliveryMode) {
        const drinkInCatalog = state.menuItems.find(
          (m) =>
            m.available &&
            isMenuItemAvailableOnDay(m, availability.currentDayIndex) &&
            /(suco|refrigerante|coca|guarana|agua|bebida)/i.test(
              normalizeForMatch(m.name),
            ) &&
            !draft.items.some((i) => i.menuItemId === m.id),
        );
        const upsell =
          evo.upsellEnabled !== false && drinkInCatalog
            ? ` Se quiser incluir um *${drinkInCatalog.name}*, é só me falar!`
            : '';
        const rewardHint =
          !draft.loyaltyRewardId && redeemableRewards.length > 0
            ? ` Aliás, você tem *${crmCustomer?.pointsBalance} pontos* e já pode resgatar *${redeemableRewards[0].title}* se quiser!`
            : '';
        return {
          reply: `Anotado, ${firstName}: *${itemNames}*! Vai ser para *entrega*, *retirada no balcão* ou *almoço no salão*?${upsell}${rewardHint}`,
        };
      }

      const isValidSavedAddr = Boolean(
        crmCustomer?.address &&
          isValidCustomerDeliveryAddress(
            crmCustomer.address,
            state.store.address,
          ),
      );
      if (draft.deliveryMode === 'entrega' && !draft.address) {
        if (isValidSavedAddr && !draft.offeredSavedAddress) {
          draft.offeredSavedAddress = true;
          drafts[cleanPhone] = draft;
          return {
            reply: `Perfeito, ${firstName}! Mando no seu endereço cadastrado (*${crmCustomer!.address}${
              crmCustomer!.complement ? `, ${crmCustomer!.complement}` : ''
            }${crmCustomer!.neighborhood ? ` - ${crmCustomer!.neighborhood}` : ''}*) ou prefere outro endereço?`,
          };
        }
        return {
          reply: `Perfeito, vamos entregar! Qual é o *endereço completo* (rua, número e bairro) para a entrega?`,
        };
      }

      const fallbackRecurringBilling = isRecurringBillingCustomer(crmCustomer);
      if (fallbackRecurringBilling && !draft.paymentMethod) {
        draft.paymentMethod = getAcceptedPaymentMethods(state.store)[0] ?? 'pix';
      }

      if (!draft.paymentMethod) {
        const appliedRewardNotice = draft.loyaltyRewardId
          ? ` (com resgate de *${
              redeemableRewards.find((r) => r.id === draft.loyaltyRewardId)?.title ||
              'prêmio fidelidade'
            }*)`
          : '';
        const acceptedLabels = getEnabledPaymentMethods(state.store)
          .map((m) => `*${m.name}*`)
          .join(', ');
        return {
          reply: `Combinado (${
            draft.deliveryMode === 'retirada'
              ? 'retirada no balcão'
              : draft.deliveryMode === 'salao'
                ? 'almoço no salão'
                : `entrega em ${draft.address}`
          })${appliedRewardNotice}! E como você prefere pagar: ${acceptedLabels}?`,
        };
      }

      // All fields complete -> create real order in kitchen + award CRM points!
      const created = createOrderFromBot({
        state,
        customerPhone,
        customerName: resolvedName,
        args: {
          items: draft.items.map((it) => ({
            menuItemId: it.menuItemId,
            quantity: it.quantity,
            selectedAddons: it.selectedAddons,
          })),
          deliveryMode: draft.deliveryMode,
          address: draft.address,
          neighborhood: draft.neighborhood || crmCustomer?.neighborhood || '',
          paymentMethod: draft.paymentMethod,
          couponCode: draft.couponCode,
          loyaltyRewardId: draft.loyaltyRewardId,
        },
      });

      if (created.ok && created.order) {
        delete drafts[cleanPhone];
        const pixBlock = formatStorePixBlock(state.store);
        const createdPmCfg = findPaymentMethodConfig(
          state.store,
          created.order.paymentMethod,
        );
        const isPixPay =
          created.order.paymentMethod === 'pix' || createdPmCfg?.kind === 'pix';
        const paymentLine = fallbackRecurringBilling
          ? `Cobrança: *${getBillingCycleLabel(crmCustomer?.billingCycle)}* (lançado na sua conta).`
          : isPixPay
            ? pixBlock
              ? `Pagamento via *Pix*:\n${pixBlock}`
              : 'Pagamento via *Pix* (nossa equipe enviará a chave Pix em instantes).'
            : `Pagamento: *${getOrderPaymentLabel(created.order, state.store)}*.`;

        const rewardLine = created.order.loyaltyRewardTitle
          ? `\n• Prêmio aplicado: *${created.order.loyaltyRewardTitle}*`
          : '';
        const pointsLine =
          created.pointsEarned && created.pointsEarned > 0
            ? `\n• Clube Fidelidade: *+${created.pointsEarned} pontos ganhos* (saldo atual: *${created.newPointsBalance ?? 0} pts*)`
            : '';

        return {
          createdOrder: created.order,
          stockMovements: created.stockMovements,
          reply: `Prontinho, ${firstName}! Pedido *#${created.order.orderNumber}* enviado para a cozinha.\n• Itens: ${itemNames}\n• ${
            created.order.deliveryMode === 'retirada'
              ? 'Retirada no Balcão'
              : created.order.deliveryMode === 'salao'
                ? created.order.tableNumber
                  ? `Almoço no Salão (${created.order.tableNumber})`
                  : 'Almoço no Salão (consumo no local)'
                : `Entrega: ${created.order.address}`
          }${rewardLine}\n• Total: *${formatCurrencyBRL(created.order.total)}*\n• ${paymentLine}${pointsLine}\n\nPrevisão média de *${state.store.estimatedMinutes} min*. Te aviso por aqui quando estiver pronto!`,
        };
      }
    } else if (matchedReward) {
      return {
        reply: `Anotado, ${firstName}! Vou aplicar o prêmio *${matchedReward.title}* no seu pedido. Qual prato você vai querer hoje?`,
      };
    }
  }

  // 8. Coupons / promos question
  if (msg.includes('cupom') || msg.includes('desconto') || msg.includes('promo')) {
    const activeCoupons = state.coupons.filter((c) => c.active);
    const activeLoyaltyPromos = (state.loyaltyPromotions ?? []).filter((p) => p.active);
    const loyaltyPart =
      activeLoyaltyPromos.length > 0
        ? `\n\nE no Clube Fidelidade temos:\n${activeLoyaltyPromos
            .map((p) => `• *${p.title}*: ${p.description}`)
            .join('\n')}`
        : '';
    if (activeCoupons.length === 0) {
      return {
        reply: `Hoje estamos sem cupom ativo, mas pedidos acima de *${formatCurrencyBRL(state.store.freeDeliveryMin)}* têm *entrega grátis*!${loyaltyPart}`,
      };
    }
    const list = activeCoupons
      .map(
        (c) =>
          `• *${c.code}*: ${c.type === 'percent' ? `${c.value}% OFF` : `${formatCurrencyBRL(c.value)} OFF`} (mín. ${formatCurrencyBRL(c.minOrderValue)})`,
      )
      .join('\n');
    return {
      reply: `Temos estes cupons ativos hoje:\n${list}${loyaltyPart}\n\nÉ só me dizer o nome do cupom quando for fechar seu pedido!`,
    };
  }

  // 8.5. Store location / address / how to get there
  const isGivingOwnAddress =
    normMsg.includes('meu endereco') ||
    normMsg.includes('mesmo endereco') ||
    normMsg.includes('entregar na ') ||
    normMsg.includes('entregar no ') ||
    normMsg.includes('entrega na ') ||
    normMsg.includes('entrega no ') ||
    /^(rua|av\.?|avenida|travessa|alameda)\s+/i.test(normMsg);

  const askedStoreLocation =
    !isGivingOwnAddress &&
    (normMsg.includes('onde fica') ||
      normMsg.includes('onde voces ficam') ||
      normMsg.includes('onde vcs ficam') ||
      normMsg.includes('onde e a loja') ||
      normMsg.includes('onde e o restaurante') ||
      normMsg.includes('onde voces estao') ||
      normMsg.includes('onde vcs estao') ||
      normMsg.includes('localizacao') ||
      normMsg.includes('como chegar') ||
      normMsg.includes('qual a rua') ||
      normMsg.includes('qual rua') ||
      normMsg.includes('qual bairro') ||
      normMsg.includes('qual cidade') ||
      normMsg.includes('onde retiro') ||
      normMsg.includes('onde retirar') ||
      normMsg.includes('retirar onde') ||
      normMsg.includes('ponto de referencia') ||
      /\b(endereco|local|mapa)\b/.test(normMsg));

  if (askedStoreLocation) {
    const loc = parseStoreLocation(state.store);
    const fullAddress = [
      state.store.address,
      loc.neighborhood,
      loc.formattedCity,
      state.store.cep ? `CEP ${state.store.cep}` : '',
    ]
      .filter(Boolean)
      .join(', ');
    const mapsLine =
      typeof state.store.lat === 'number' &&
      typeof state.store.lng === 'number' &&
      Number.isFinite(state.store.lat) &&
      Number.isFinite(state.store.lng)
        ? `\nMapa: https://maps.google.com/?q=${state.store.lat},${state.store.lng}`
        : '';
    const cityLabel = loc.formattedCity || loc.city;
    const deliveryNote =
      loc.restrictDeliveryToCity && cityLabel
        ? `Servimos *almoço no salão*, fazemos *retirada no balcão* e *entregas* em *${cityLabel}*.`
        : `Servimos *almoço no salão*, fazemos *retirada no balcão* e *entregas*.`;

    return {
      reply: `Ficamos em *${fullAddress || state.store.address}*!${mapsLine}\n${deliveryNote} Atendemos *${state.store.openingHours}*. Quer ver o cardápio ou fazer um pedido?`,
    };
  }

  // 8.55. Dine-in / lunch in salon inquiry
  if (
    normMsg.includes('salao') ||
    normMsg.includes('comer ai') ||
    normMsg.includes('almocar ai') ||
    normMsg.includes('almoco no local') ||
    normMsg.includes('almocar no local') ||
    normMsg.includes('comer no local') ||
    normMsg.includes('servem almoco') ||
    normMsg.includes('tem mesa')
  ) {
    const loc = parseStoreLocation(state.store);
    const fullAddress = [
      state.store.address,
      loc.neighborhood,
      loc.formattedCity,
    ]
      .filter(Boolean)
      .join(', ');
    return {
      reply: `Sim, ${firstName}! Também servimos *almoço no salão* aqui no restaurante (*${fullAddress || state.store.address}*)! Atendemos *${state.store.openingHours}* — você pode almoçar aqui conosco, retirar no balcão ou pedir para entrega. Quer ver o cardápio de hoje?`,
    };
  }

  // 8.6. Store phone / contact info
  if (
    normMsg.includes('telefone') ||
    normMsg.includes('contato') ||
    normMsg.includes('numero da loja') ||
    normMsg.includes('ligar')
  ) {
    return {
      reply: `Nosso telefone/WhatsApp é *${state.store.phone}*, ${firstName}! Se preferir, pode tirar suas dúvidas ou fazer seu pedido por aqui mesmo.`,
    };
  }

  // 9. Opening hours / delivery fee / payment info
  const askedHours =
    normMsg.includes('horario') ||
    normMsg.includes('que horas') ||
    normMsg.includes('abre') ||
    normMsg.includes('fecha') ||
    normMsg.includes('abert') ||
    normMsg.includes('funciona');
  const askedPayment =
    normMsg.includes('pagamento') ||
    normMsg.includes('pix') ||
    normMsg.includes('cartao') ||
    normMsg.includes('credito') ||
    normMsg.includes('debito') ||
    normMsg.includes('dinheiro') ||
    normMsg.includes('vale');
  const askedDelivery =
    normMsg.includes('entrega') ||
    normMsg.includes('entregam') ||
    normMsg.includes('taxa') ||
    normMsg.includes('frete');

  if (askedHours && !askedDelivery && !askedPayment) {
    return {
      reply: `Estamos *abertos agora*! Nosso horário de atendimento é *${state.store.openingHours}*, com previsão média de *${state.store.estimatedMinutes} min*. Posso te mandar o cardápio ou anotar seu pedido?`,
    };
  }

  const askedPixSpecifically = normMsg.includes('pix');

  if (askedPixSpecifically && !askedDelivery && !askedHours) {
    const pixBlock = formatStorePixBlock(state.store);
    if (pixBlock) {
      return {
        reply: `Claro, ${firstName}! Aceitamos *Pix* sim. Seguem os dados para pagamento:\n\n${pixBlock}`,
      };
    }
    return {
      reply: `Aceitamos *Pix* sim, ${firstName}! Nossa chave Pix está sendo atualizada no sistema — já vou confirmar os dados certinhos para você por aqui.`,
    };
  }

  if (askedPayment && !askedDelivery && !askedHours) {
    const pixBlock = formatStorePixBlock(state.store);
    const pixHint = pixBlock
      ? `\n\nSe preferir pagar via *Pix*:\n${pixBlock}`
      : '';
    return {
      reply: `Aceitamos *Pix*, *Cartão na entrega* (crédito/débito), *Dinheiro* e *Pagamento Online*, ${firstName}!${pixHint}\n\nQuer ver o cardápio ou já fazer seu pedido?`,
    };
  }

  if (askedDelivery || askedHours || askedPayment) {
    const loc = parseStoreLocation(state.store);
    const cityLabel = loc.formattedCity || loc.city;
    const areaNote =
      loc.restrictDeliveryToCity && cityLabel
        ? ` Entregamos em *${cityLabel}* (e também temos retirada no balcão).`
        : '';
    return {
      reply: `Atendemos *${state.store.openingHours}*. A taxa de entrega é *${formatCurrencyBRL(state.store.deliveryFee)}* (grátis acima de *${formatCurrencyBRL(state.store.freeDeliveryMin)}*) com previsão média de *${state.store.estimatedMinutes} min*.${areaNote} Aceitamos Pix, Cartão, Dinheiro e Pagamento Online. Posso anotar seu pedido ou te mandar o cardápio?`,
    };
  }

  // 10. Generic "want to order" without specifying dish yet -> natural reply, no giant menu dump
  if (
    msg.includes('fazer um pedido') ||
    msg.includes('quero pedir') ||
    msg.includes('pedir almoço') ||
    msg.includes('pedir almoco') ||
    msg.includes('quero uma marmita')
  ) {
    const lastOrderHint =
      customerOrders.length > 0
        ? ` Quer repetir o último (*${customerOrders[0].items.map((i) => `${i.quantity}x ${i.name}`).join(', ')}*) ou prefere ver o cardápio de hoje?`
        : ' Você já sabe qual prato vai querer hoje ou prefere que eu te mande o cardápio?';
    return {
      reply: `Com certeza, ${firstName}!${lastOrderHint}`,
    };
  }

  // 11. Natural, short greeting (NO menu dump, NO giant text!) — recognizes CRM customer!
  const isGreeting =
    msg.includes('oi') ||
    msg.includes('olá') ||
    msg.includes('ola') ||
    msg.includes('bom dia') ||
    msg.includes('boa tarde') ||
    msg.includes('boa noite') ||
    msg.includes('tudo bem') ||
    msg.includes('opa') ||
    msg.includes('e ai') ||
    msg.includes('e aí') ||
    msg.includes('alo') ||
    msg.includes('alô');

  if (isGreeting) {
    const loyaltyGreetingHint =
      crmCustomer && redeemableRewards.length > 0
        ? ` Vi aqui que você já tem *${crmCustomer.pointsBalance} pontos* no Clube Fidelidade e pode resgatar *${redeemableRewards[0].title}* hoje!`
        : '';

    if (tone === 'descontraido') {
      return {
        reply: `Oi, ${firstName}! Tudo ótimo por aqui e com você? Sou a ${assistantName}, da ${state.store.name}.${loyaltyGreetingHint} Como posso te ajudar hoje?`,
      };
    }
    if (tone === 'objetivo') {
      return {
        reply: `Olá, ${firstName}! Aqui é a ${assistantName}, da ${state.store.name}.${loyaltyGreetingHint} Como posso te ajudar agora?`,
      };
    }
    return {
      reply: `Oi, ${firstName}! Tudo bem? Aqui é a ${assistantName}, da ${state.store.name}.${loyaltyGreetingHint} Como posso te ajudar hoje?`,
    };
  }

  // 11.5 Customer confirms they already left a Google review
  if (isGoogleReviewConfirmation(userMessage)) {
    return {
      reply: `Muito obrigado pela sua avaliação no Google, ${firstName}! Isso faz uma diferença enorme pra nossa equipe da *${state.store.name}*. Já deixei anotado aqui que você avaliou!`,
    };
  }

  // 12. Polite acknowledgements / closing
  if (
    msg.includes('obrigad') ||
    msg.includes('valeu') ||
    msg.includes('perfeito') ||
    msg === 'ok' ||
    msg === 'beleza' ||
    msg === 'show'
  ) {
    return {
      reply: `Imagina, ${firstName}! Qualquer coisa que precisar, é só me chamar por aqui.`,
    };
  }

  // 13. Conversational fallback without dumping menu
  return {
    reply: `Entendi, ${firstName}! Se quiser ver o cardápio de hoje, consultar seus pontos de fidelidade ou já fazer seu pedido, é só me falar por aqui.`,
  };
}

export async function generateBrendiBotReply(params: {
  state: DeliveryStoreState;
  phone: string;
  customerName: string;
  userMessage: string;
  requestOrigin?: string;
}): Promise<{
  reply: string;
  engine: 'openai' | 'assistente_local';
  createdOrder?: Order;
  updatedOrder?: Order;
  stockMovements?: StockMovement[];
  handoffTriggered?: boolean;
  pausedForHuman?: boolean;
  optOutTriggered?: boolean;
  mediaImage?: BotMenuMediaPayload;
  shouldAutoFinalizeAfterSilence?: boolean;
}> {
  const { state, phone, customerName, userMessage, requestOrigin } = params;
  const cleanPhone = phone.replace(/\D/g, '') || 'anonimo';
  const evo = state.store.evolution;
  const normalizedMsg = userMessage.toLowerCase().trim();
  const crmCustomer = findCustomerByPhone(state.customers, phone);
  const resolvedCustomerName = crmCustomer?.name || customerName;

  // Anti-Ban Opt-Out compliance: immediately honor explicit STOP/PARAR requests
  // Single-word triggers require an exact match (ignoring punctuation) so ordinary words
  // like "preparar", "separar", "comparar" or "sair para trabalhar" never cause false opt-outs.
  const normalizedOptOutText = normalizedMsg
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const exactOptOutKeywords = ['parar', 'sair', 'stop', 'descadastrar'];
  const phraseOptOutKeywords = [
    'cancelar mensagens',
    'nao quero receber',
    'pare de mandar',
    'parar de receber',
    'nao mande mais',
    'nao mandar mais',
    'remover meu numero',
  ];
  const isOptOutRequest =
    evo.optOutEnabled !== false &&
    (exactOptOutKeywords.includes(normalizedOptOutText) ||
      phraseOptOutKeywords.some((kw) => normalizedOptOutText.includes(kw)));

  if (isOptOutRequest) {
    const currentOptOut = evo.optOutPhones ?? [];
    if (
      cleanPhone.length >= 8 &&
      !currentOptOut.some((p) =>
        p.replace(/\D/g, '').endsWith(cleanPhone.slice(-8)),
      )
    ) {
      evo.optOutPhones = [...currentOptOut, cleanPhone];
    }
    const firstName = resolvedCustomerName.split(' ')[0] || 'cliente';
    return {
      reply: `Tudo bem, ${firstName}! Removi seu número da nossa lista de mensagens automáticas. Você não receberá mais avisos ou ofertas por aqui.`,
      engine: 'assistente_local',
      optOutTriggered: true,
    };
  }

  // Auto-detect customer confirming they already reviewed on Google
  if (crmCustomer && isGoogleReviewConfirmation(userMessage)) {
    const nowIso = new Date().toISOString();
    crmCustomer.googleReviewed = true;
    crmCustomer.googleReviewedAt = nowIso;
    crmCustomer.updatedAt = nowIso;
  }

  // Permanent per-customer AI disable flag from CRM
  if (crmCustomer?.aiDisabled) {
    return {
      reply: '',
      engine: 'assistente_local',
      pausedForHuman: true,
    };
  }

  const handoffList = evo.humanHandoffPhones ?? [];

  if (
    cleanPhone.length >= 8 &&
    handoffList.some((p) => p.replace(/\D/g, '').endsWith(cleanPhone.slice(-8)))
  ) {
    return {
      reply: '',
      engine: 'assistente_local',
      pausedForHuman: true,
    };
  }

  // Automatic 15-minute cooldown when a human attendant replied directly from the store's WhatsApp phone
  if (isPausedByRecentHumanPhoneReply(state, cleanPhone)) {
    return {
      reply: '',
      engine: 'assistente_local',
      pausedForHuman: true,
    };
  }

  const memory = getSessionMemory();
  const memKey = getCanonicalPhoneMemoryKey(phone);
  // Always hydrate from persisted whatsappLogs when available so messages sent by human
  // attendants (via panel OR directly on WhatsApp phone) and customer replies during handoff
  // are ALWAYS visible to the AI without stale in-memory cache gaps.
  const hydratedFromLogs = hydrateConversationHistoryFromLogs(
    state,
    phone,
    userMessage,
  );
  let history =
    hydratedFromLogs.length > 0 ? hydratedFromLogs : (memory[memKey] ?? []);
  if (hydratedFromLogs.length > 0) {
    memory[memKey] = hydratedFromLogs;
  }

  const FIRST_CONTACT_WINDOW_MS = 12 * 60 * 60 * 1000; // 12h
  const lastTurn = history.length > 0 ? history[history.length - 1] : undefined;
  const lastTurnMs = lastTurn?.at ? new Date(lastTurn.at).getTime() : 0;
  const isFirstContact =
    !lastTurn ||
    !Number.isFinite(lastTurnMs) ||
    Date.now() - lastTurnMs > FIRST_CONTACT_WINDOW_MS;

  const firstContactNotice =
    isFirstContact &&
    state.store.evolution.firstContactNoticeEnabled &&
    state.store.evolution.firstContactNoticeMessage?.trim()
      ? state.store.evolution.firstContactNoticeMessage.trim()
      : '';

  const applyFirstContactNotice = (text: string): string => {
    if (!firstContactNotice || !text.trim()) return text;
    const fold = (value: string) =>
      value
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
    const normReply = fold(text);
    const normNoticeKey = fold(firstContactNotice).slice(0, 32).trim();
    if (normNoticeKey && normReply.includes(normNoticeKey)) {
      return text;
    }
    return `${text.trim()}\n\n${firstContactNotice}`;
  };

  // Daily Image Menu shortcut: when configured as 'imagem' and today has an image,
  // send today's artwork directly (with caption) on explicit menu requests.
  const storeAvailability = getStoreAvailability(state.store);
  if (storeAvailability.isOpen && isExplicitMenuRequest(userMessage)) {
    const firstName =
      resolvedCustomerName.trim().split(/\s+/)[0] || 'cliente';
    const appUrl = resolvePublicMenuUrl(state, requestOrigin);
    const mediaPayload = resolveDailyMenuImagePayload(
      state,
      firstName,
      storeAvailability.currentDayIndex,
      appUrl,
    );
    if (mediaPayload) {
      const captionWithNotice = applyFirstContactNotice(mediaPayload.caption);
      const now = new Date().toISOString();
      memory[memKey] = [
        ...history.slice(-22),
        { role: 'user', content: userMessage, at: now },
        {
          role: 'assistant',
          content: `[Enviei a imagem do cardápio de ${mediaPayload.dayLabel}] ${captionWithNotice}`,
          at: now,
        },
      ];
      return {
        reply: captionWithNotice,
        engine: 'assistente_local',
        mediaImage: { ...mediaPayload, caption: captionWithNotice },
      };
    }
  }

  const systemPrompt = buildStoreContextPrompt(
    state,
    phone,
    resolvedCustomerName,
    requestOrigin,
    isFirstContact,
  );
  const recentTurns = isFirstContact
    ? []
    : history.slice(-24).map((m) => ({
        role: m.role,
        content: m.content,
      }));

  let reply = '';
  let engine: 'openai' | 'assistente_local' = 'assistente_local';
  let createdOrder: Order | undefined;
  let updatedOrder: Order | undefined;
  let stockMovements: StockMovement[] | undefined;
  let handoffTriggered = false;

  const openAiCfg = getOpenAiRuntimeConfig();

  if (openAiCfg.isConfigured) {
    try {
      const activeOrderForTools = findRecentActiveWhatsappOrder(state, phone);
      const tools = [
        ...(storeAvailability.isOpen &&
        state.store.evolution.allowAiOrderCreation !== false
          ? [
              {
                type: 'function',
                function: {
                  name: 'create_whatsapp_order',
                  description:
                    'Cria um NOVO pedido real na cozinha quando o cliente informou pratos (usando o [ID: ...] exato do cardápio e selectedAddons com tamanho/opções), entrega/retirada e forma de pagamento. NÃO use esta função se o cliente já tiver um pedido ativo recente e estiver mandando observação ou ajuste — nesse caso use "update_whatsapp_order".',
                  parameters: {
                    type: 'object',
                    properties: {
                      items: {
                        type: 'array',
                        items: {
                          type: 'object',
                          properties: {
                            menuItemId: {
                              type: 'string',
                              description:
                                'Use o ID exato do prato informado em [ID: ...] no cardápio.',
                            },
                            quantity: { type: 'number' },
                            selectedAddons: {
                              type: 'array',
                              items: { type: 'string' },
                              description:
                                'Nomes exatos das opções escolhidas para o prato (ex.: ["P"], ["Tamanho M (750g)"]).',
                            },
                            notes: { type: 'string' },
                          },
                          required: ['menuItemId', 'quantity'],
                        },
                      },
                      deliveryMode: {
                        type: 'string',
                        enum: ['entrega', 'retirada', 'salao'],
                      },
                      tableNumber: {
                        type: 'string',
                        description:
                          'Número ou identificação da mesa quando deliveryMode for "salao" (opcional).',
                      },
                      address: { type: 'string' },
                      neighborhood: { type: 'string' },
                      useSavedAddress: {
                        type: 'boolean',
                        description:
                          'Defina como true quando o cliente confirmar entrega no endereço cadastrado no CRM.',
                      },
                      paymentMethod: {
                        type: 'string',
                        enum: getAcceptedPaymentMethods(state.store),
                      },
                      changeFor: { type: 'number' },
                      couponCode: { type: 'string' },
                      loyaltyRewardId: {
                        type: 'string',
                        description:
                          'ID de um prêmio elegível da Ficha CRM caso o cliente peça ou aceite resgatar neste pedido.',
                      },
                      notes: { type: 'string' },
                      confirmAdditionalOrder: {
                        type: 'boolean',
                        description:
                          'Defina como true SOMENTE se o cliente já tiver um pedido ativo recente e pedir EXPLICITAMENTE um SEGUNDO pedido separado além do primeiro.',
                      },
                    },
                    required: isRecurringBillingCustomer(crmCustomer)
                      ? ['items', 'deliveryMode']
                      : ['items', 'deliveryMode', 'paymentMethod'],
                  },
                },
              },
              ...(activeOrderForTools
                ? [
                    {
                      type: 'function',
                      function: {
                        name: 'update_whatsapp_order',
                        description:
                          'Atualiza um pedido ativo recente do cliente (Pendente ou Em Preparo) SEM duplicar nem criar um novo número de pedido. Use SEMPRE que o cliente mandar observações ("sem fritas", "com legumes", "nos dois"), alterar acompanhamentos, corrigir tamanho/itens, endereço ou pagamento de um pedido já criado.',
                        parameters: {
                          type: 'object',
                          properties: {
                            orderNumber: {
                              type: 'number',
                              description:
                                'Número do pedido ativo a atualizar (ex.: 1070).',
                            },
                            notes: {
                              type: 'string',
                              description:
                                'Observação a adicionar/atualizar no pedido (ex.: "Sem fritas, trocar por legumes nos dois pratos").',
                            },
                            items: {
                              type: 'array',
                              description:
                                'Envie a lista COMPLETA atualizada de itens SOMENTE se estiver alterando/adicionando/removendo pratos ou tamanhos. Se for apenas uma observação geral, omita "items" e envie só "notes".',
                              items: {
                                type: 'object',
                                properties: {
                                  menuItemId: { type: 'string' },
                                  quantity: { type: 'number' },
                                  selectedAddons: {
                                    type: 'array',
                                    items: { type: 'string' },
                                  },
                                  notes: { type: 'string' },
                                },
                                required: ['menuItemId', 'quantity'],
                              },
                            },
                            deliveryMode: {
                              type: 'string',
                              enum: ['entrega', 'retirada', 'salao'],
                            },
                            tableNumber: { type: 'string' },
                            address: { type: 'string' },
                            neighborhood: { type: 'string' },
                            useSavedAddress: { type: 'boolean' },
                            paymentMethod: {
                              type: 'string',
                              enum: getAcceptedPaymentMethods(state.store),
                            },
                            changeFor: { type: 'number' },
                            couponCode: { type: 'string' },
                          },
                        },
                      },
                    },
                  ]
                : []),
            ]
          : []),
        ...(storeAvailability.isOpen
          ? [
              {
                type: 'function',
                function: {
                  name: 'calculate_delivery_fee',
                  description:
                    'Calcula a distância real (em km), o valor exato da taxa de entrega e o tempo total (preparo dos pratos + deslocamento) para um endereço antes de fechar o pedido. SEMPRE chame esta função assim que o cliente informar ou confirmar o endereço de entrega.',
                  parameters: {
                    type: 'object',
                    properties: {
                      address: {
                        type: 'string',
                        description:
                          'Endereço completo informado pelo cliente (rua e número). Se o cliente confirmar o endereço cadastrado no CRM, passe o endereço cadastrado.',
                      },
                      neighborhood: {
                        type: 'string',
                        description: 'Bairro do endereço (opcional).',
                      },
                      subtotal: {
                        type: 'number',
                        description:
                          'Subtotal atual dos itens do pedido em reais (usado para verificar frete grátis e calcular o total previsto).',
                      },
                      menuItemIds: {
                        type: 'array',
                        items: { type: 'string' },
                        description:
                          'IDs ou nomes dos pratos que o cliente escolheu (usado para somar o tempo de preparo dos pratos ao tempo de entrega).',
                      },
                    },
                    required: ['address'],
                  },
                },
              },
            ]
          : []),
        ...(state.store.evolution.humanHandoffEnabled !== false
          ? [
              {
                type: 'function',
                function: {
                  name: 'request_human_handoff',
                  description:
                    'Transfere o atendimento para um operador humano e pausa a IA para este cliente.',
                  parameters: {
                    type: 'object',
                    properties: {
                      reason: { type: 'string' },
                    },
                    required: ['reason'],
                  },
                },
              },
            ]
          : []),
      ];

      const conversationMessages: Array<Record<string, unknown>> = [
        { role: 'system', content: systemPrompt },
        ...recentTurns,
        { role: 'user', content: userMessage },
      ];

      for (let round = 0; round < 3; round++) {
        const allowToolsThisRound =
          round < 2 &&
          tools.length > 0 &&
          !createdOrder &&
          !updatedOrder &&
          !handoffTriggered;

        const aiRes = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${openAiCfg.apiKey}`,
          },
          body: JSON.stringify({
            model: openAiCfg.model,
            temperature: round === 0 ? 0.35 : 0.4,
            max_tokens: round === 0 ? 480 : 380,
            messages: conversationMessages,
            tools: allowToolsThisRound ? tools : undefined,
          }),
          signal: AbortSignal.timeout(20_000),
        });

        if (!aiRes.ok) {
          console.warn(
            '[whatsapp-bot] OpenAI HTTP error, using local assistant:',
            aiRes.status,
          );
          break;
        }

        const json = (await aiRes.json()) as {
          choices?: Array<{
            message?: {
              role?: string;
              content?: string | null;
              tool_calls?: Array<{
                id: string;
                type?: string;
                function: { name: string; arguments: string };
              }>;
            };
          }>;
        };

        const msgChoice = json.choices?.[0]?.message;
        const toolCalls = msgChoice?.tool_calls;

        if (!toolCalls || toolCalls.length === 0) {
          if (msgChoice?.content?.trim()) {
            reply = msgChoice.content.trim();
            engine = 'openai';
          }
          break;
        }

        const toolResults: Array<{
          role: 'tool';
          tool_call_id: string;
          content: string;
        }> = [];

        for (const tc of toolCalls) {
          if (tc.function.name === 'calculate_delivery_fee') {
            const feeArgs = JSON.parse(tc.function.arguments || '{}') as {
              address?: string;
              neighborhood?: string;
              subtotal?: number;
              menuItemIds?: string[];
            };
            const crmForFee = findCustomerByPhone(state.customers, phone);
            const savedFeeAddr =
              crmForFee?.address &&
              isValidCustomerDeliveryAddress(
                crmForFee.address,
                state.store.address,
              )
                ? crmForFee.address.trim()
                : '';
            const rawFeeAddr = feeArgs.address?.trim() || savedFeeAddr;
            if (
              !isValidCustomerDeliveryAddress(rawFeeAddr, state.store.address)
            ) {
              toolResults.push({
                role: 'tool',
                tool_call_id: tc.id,
                content: JSON.stringify({
                  ok: false,
                  needsCustomerAddress: true,
                  error:
                    'O endereço informado está vazio ou é o endereço do próprio restaurante! Peça ao cliente o endereço DELE (rua, número e bairro) antes de calcular o frete.',
                }),
              });
              continue;
            }
            const targetAddr = rawFeeAddr;
            const targetNeighborhood =
              feeArgs.neighborhood?.trim() || crmForFee?.neighborhood;
            const estSubtotal = Math.max(0, Number(feeArgs.subtotal) || 0);
            const calc = await resolveServerDeliveryQuote({
              store: state.store,
              subtotal: estSubtotal,
              deliveryMode: 'entrega',
              destinationAddress: targetAddr,
              neighborhood: targetNeighborhood,
            });
            const matchedPrepTimes = (feeArgs.menuItemIds ?? [])
              .map((idOrName) =>
                state.menuItems.find(
                  (m) =>
                    m.id === idOrName ||
                    normalizeForMatch(m.name).includes(
                      normalizeForMatch(idOrName),
                    ),
                ),
              )
              .filter((m): m is MenuItem => Boolean(m && m.prepMinutes > 0))
              .map((m) => m.prepMinutes);
            const eta = computeOrderEstimatedMinutes({
              itemsPrepMinutes: matchedPrepTimes,
              deliveryMode: 'entrega',
              deliveryTravelMinutes: calc.quote.estimatedMinutes,
              storeDefaultMinutes: state.store.estimatedMinutes,
            });
            const estimatedTotal = Number(
              (estSubtotal + calc.quote.deliveryFee).toFixed(2),
            );
            toolResults.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: JSON.stringify({
                ok: !calc.quote.cityBlocked && !calc.quote.outOfRange,
                address: targetAddr,
                distanceKm: calc.distanceKm,
                deliveryFee: calc.quote.deliveryFee,
                formattedDeliveryFee: calc.quote.freeDeliveryApplied
                  ? 'Frete grátis'
                  : formatCurrencyBRL(calc.quote.deliveryFee),
                freeDeliveryApplied: calc.quote.freeDeliveryApplied,
                matchedRuleLabel: calc.quote.matchedRuleLabel,
                prepMinutes: eta.prepMinutes,
                deliveryMinutes: eta.deliveryMinutes,
                estimatedMinutes: eta.totalEstimatedMinutes,
                outOfRange: calc.quote.outOfRange,
                cityBlocked: Boolean(calc.quote.cityBlocked),
                cityBlockedReason: calc.quote.cityBlockedReason ?? null,
                subtotal: estSubtotal,
                formattedSubtotal: formatCurrencyBRL(estSubtotal),
                estimatedTotal,
                formattedEstimatedTotal: formatCurrencyBRL(estimatedTotal),
                warning: calc.apiError ?? null,
              }),
            });
          } else if (tc.function.name === 'create_whatsapp_order') {
            const args = JSON.parse(
              tc.function.arguments || '{}',
            ) as CreateWhatsappOrderArgs;
            const crmForOrder = findCustomerByPhone(state.customers, phone);
            const effectiveMode: DeliveryMode =
              args.deliveryMode === 'retirada'
                ? 'retirada'
                : args.deliveryMode === 'salao'
                  ? 'salao'
                  : 'entrega';
            const savedOrderAddr =
              crmForOrder?.address &&
              isValidCustomerDeliveryAddress(
                crmForOrder.address,
                state.store.address,
              )
                ? crmForOrder.address.trim()
                : undefined;
            const argOrderAddr =
              args.address?.trim() &&
              isValidCustomerDeliveryAddress(args.address, state.store.address)
                ? args.address.trim()
                : undefined;
            const targetAddr =
              effectiveMode === 'entrega'
                ? args.useSavedAddress && savedOrderAddr
                  ? savedOrderAddr
                  : argOrderAddr || savedOrderAddr
                : undefined;
            const targetNeighborhood =
              effectiveMode === 'entrega'
                ? args.neighborhood?.trim() || crmForOrder?.neighborhood
                : undefined;

            let resolvedDistanceKm: number | null = null;
            if (
              effectiveMode === 'entrega' &&
              (state.store.deliveryFeeMode ?? 'fixa') === 'distancia' &&
              targetAddr
            ) {
              const distanceRes = await resolveServerDeliveryQuote({
                store: state.store,
                subtotal: 0,
                deliveryMode: 'entrega',
                destinationAddress: targetAddr,
                neighborhood: targetNeighborhood,
              });
              resolvedDistanceKm = distanceRes.distanceKm;
            }

            const result = createOrderFromBot({
              state,
              customerPhone: phone,
              customerName: resolvedCustomerName,
              args,
              distanceKm: resolvedDistanceKm,
            });
            if (result.ok && result.order) {
              if (result.updatedExistingOrder) {
                updatedOrder = result.order;
              } else {
                createdOrder = result.order;
              }
              stockMovements = result.stockMovements;
              const isRecurring = isRecurringBillingCustomer(crmForOrder);
              const orderPmConfig = findPaymentMethodConfig(
                state.store,
                result.order.paymentMethod,
              );
              const isPixMethod =
                result.order.paymentMethod === 'pix' ||
                orderPmConfig?.kind === 'pix';
              toolResults.push({
                role: 'tool',
                tool_call_id: tc.id,
                content: JSON.stringify({
                  ok: true,
                  updatedExistingOrder: Boolean(result.updatedExistingOrder),
                  orderNumber: result.order.orderNumber,
                  itemsSummary: formatOrderItemsSummary(result.order.items),
                  notes: result.order.notes ?? null,
                  status: result.order.status,
                  autoAccepted: result.order.status === 'preparo',
                  recurringBilling: isRecurring,
                  billingCycleLabel: isRecurring
                    ? getBillingCycleLabel(crmForOrder?.billingCycle)
                    : null,
                  subtotal: result.order.subtotal,
                  formattedSubtotal: formatCurrencyBRL(result.order.subtotal),
                  deliveryFee: result.order.deliveryFee,
                  formattedDeliveryFee:
                    result.order.deliveryMode === 'entrega'
                      ? result.order.deliveryFee > 0
                        ? formatCurrencyBRL(result.order.deliveryFee)
                        : 'Frete grátis'
                      : 'Sem taxa',
                  distanceKm: result.order.distanceKm ?? null,
                  deliveryRuleLabel: result.deliveryRuleLabel ?? null,
                  discount: result.order.discount,
                  formattedDiscount:
                    result.order.discount > 0
                      ? formatCurrencyBRL(result.order.discount)
                      : null,
                  paymentFeeAmount: result.order.paymentFeeAmount ?? 0,
                  paymentFeePassedToCustomer: Boolean(
                    result.order.paymentFeePassedToCustomer,
                  ),
                  formattedPaymentFee:
                    result.order.paymentFeePassedToCustomer &&
                    result.order.paymentFeeAmount
                      ? formatCurrencyBRL(result.order.paymentFeeAmount)
                      : null,
                  total: result.order.total,
                  formattedTotal: formatCurrencyBRL(result.order.total),
                  address: result.order.address,
                  deliveryMode: result.order.deliveryMode,
                  paymentMethod: isRecurring
                    ? getBillingCycleLabel(crmForOrder?.billingCycle)
                    : getOrderPaymentLabel(result.order, state.store),
                  prepMinutes: result.prepMinutes ?? null,
                  deliveryMinutes: result.deliveryMinutes ?? null,
                  estimatedMinutes:
                    result.estimatedMinutes ?? state.store.estimatedMinutes,
                  pointsEarned: result.pointsEarned ?? 0,
                  newPointsBalance: result.newPointsBalance ?? null,
                  appliedRewardTitle: result.order.loyaltyRewardTitle ?? null,
                  ...(!isRecurring &&
                  isPixMethod &&
                  state.store.pixKey?.trim()
                    ? {
                        pixKey: state.store.pixKey.trim(),
                        pixKeyType: state.store.pixKeyType
                          ? PIX_KEY_TYPE_LABEL[state.store.pixKeyType]
                          : undefined,
                        pixRecipientName:
                          state.store.pixRecipientName?.trim() ||
                          state.store.name,
                        pixBankName: state.store.pixBankName?.trim() || undefined,
                        pixInstructions:
                          state.store.pixInstructions?.trim() ||
                          'Envie o comprovante por aqui para confirmarmos seu pedido.',
                      }
                    : {}),
                }),
              });
            } else {
              toolResults.push({
                role: 'tool',
                tool_call_id: tc.id,
                content: JSON.stringify({ ok: false, error: result.error }),
              });
            }
          } else if (tc.function.name === 'update_whatsapp_order') {
            const updateArgs = JSON.parse(
              tc.function.arguments || '{}',
            ) as UpdateWhatsappOrderArgs;
            const targetOrder =
              (typeof updateArgs.orderNumber === 'number'
                ? state.orders.find(
                    (o) =>
                      o.orderNumber === updateArgs.orderNumber &&
                      phonesMatch(o.customerPhone, phone),
                  )
                : undefined) ?? findRecentActiveWhatsappOrder(state, phone);

            if (!targetOrder) {
              toolResults.push({
                role: 'tool',
                tool_call_id: tc.id,
                content: JSON.stringify({
                  ok: false,
                  error:
                    'Nenhum pedido ativo recente encontrado para atualizar.',
                }),
              });
              continue;
            }

            const crmForUpdate = findCustomerByPhone(state.customers, phone);
            let resolvedDistanceKm: number | null = null;
            if (
              (updateArgs.address?.trim() ||
                updateArgs.deliveryMode === 'entrega') &&
              (state.store.deliveryFeeMode ?? 'fixa') === 'distancia'
            ) {
              const targetAddr =
                updateArgs.address?.trim() ||
                (targetOrder.deliveryMode === 'entrega'
                  ? targetOrder.address
                  : crmForUpdate?.address);
              if (
                targetAddr &&
                isValidCustomerDeliveryAddress(targetAddr, state.store.address)
              ) {
                const distanceRes = await resolveServerDeliveryQuote({
                  store: state.store,
                  subtotal: 0,
                  deliveryMode: 'entrega',
                  destinationAddress: targetAddr,
                  neighborhood:
                    updateArgs.neighborhood?.trim() ||
                    targetOrder.neighborhood ||
                    crmForUpdate?.neighborhood,
                });
                resolvedDistanceKm = distanceRes.distanceKm;
              }
            }

            const result = updateOrderFromBot({
              state,
              customerPhone: phone,
              targetOrder,
              args: updateArgs,
              distanceKm: resolvedDistanceKm,
            });

            if (result.ok && result.order) {
              updatedOrder = result.order;
              stockMovements = result.stockMovements;
              toolResults.push({
                role: 'tool',
                tool_call_id: tc.id,
                content: JSON.stringify({
                  ok: true,
                  updatedExistingOrder: true,
                  orderNumber: result.order.orderNumber,
                  itemsSummary: formatOrderItemsSummary(result.order.items),
                  notes: result.order.notes ?? null,
                  status: result.order.status,
                  subtotal: result.order.subtotal,
                  formattedSubtotal: formatCurrencyBRL(result.order.subtotal),
                  deliveryFee: result.order.deliveryFee,
                  formattedDeliveryFee:
                    result.order.deliveryMode === 'entrega'
                      ? result.order.deliveryFee > 0
                        ? formatCurrencyBRL(result.order.deliveryFee)
                        : 'Frete grátis'
                      : 'Sem taxa',
                  total: result.order.total,
                  formattedTotal: formatCurrencyBRL(result.order.total),
                  address: result.order.address,
                  deliveryMode: result.order.deliveryMode,
                  paymentMethod: getOrderPaymentLabel(result.order, state.store),
                  estimatedMinutes:
                    result.estimatedMinutes ?? state.store.estimatedMinutes,
                }),
              });
            } else {
              toolResults.push({
                role: 'tool',
                tool_call_id: tc.id,
                content: JSON.stringify({ ok: false, error: result.error }),
              });
            }
          } else if (tc.function.name === 'request_human_handoff') {
            handoffTriggered = true;
            const currentList = state.store.evolution.humanHandoffPhones ?? [];
            if (!currentList.some((p) => p.replace(/\D/g, '').endsWith(cleanPhone.slice(-8)))) {
              state.store.evolution.humanHandoffPhones = [
                ...currentList,
                cleanPhone,
              ];
            }
            toolResults.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: JSON.stringify({ ok: true, transferred: true }),
            });
          }
        }

        conversationMessages.push(msgChoice, ...toolResults);
      }
    } catch (err) {
      console.warn(
        '[whatsapp-bot] OpenAI request failed, using local assistant:',
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  if (!reply) {
    const localRes = generateLocalBrendiFallback({
      state,
      customerPhone: phone,
      customerName: resolvedCustomerName,
      userMessage,
      requestOrigin,
    });
    reply = localRes.reply;
    engine = 'assistente_local';
    if (localRes.createdOrder) {
      createdOrder = localRes.createdOrder;
      stockMovements = localRes.stockMovements;
    }
    if (localRes.handoffTriggered) {
      handoffTriggered = true;
      const currentList = state.store.evolution.humanHandoffPhones ?? [];
      if (!currentList.some((p) => p.replace(/\D/g, '').endsWith(cleanPhone.slice(-8)))) {
        state.store.evolution.humanHandoffPhones = [...currentList, cleanPhone];
      }
    }
  }

  reply = applyFirstContactNotice(reply);

  const now = new Date().toISOString();
  memory[memKey] = [
    ...history.slice(-22),
    { role: 'user', content: userMessage, at: now },
    { role: 'assistant', content: reply, at: now },
  ];

  const shouldAutoFinalizeAfterSilence =
    !createdOrder &&
    !updatedOrder &&
    !handoffTriggered &&
    !findRecentActiveWhatsappOrder(state, phone) &&
    storeAvailability.isOpen &&
    state.store.evolution.allowAiOrderCreation !== false &&
    shouldSchedulePostPaymentAutoFinalize({
      state,
      crmCustomer,
      history,
      userMessage,
      botReply: reply,
    });

  return {
    reply,
    engine,
    createdOrder,
    updatedOrder,
    stockMovements,
    handoffTriggered,
    shouldAutoFinalizeAfterSilence,
  };
}

function shouldSchedulePostPaymentAutoFinalize(params: {
  state: DeliveryStoreState;
  crmCustomer: ReturnType<typeof findCustomerByPhone>;
  history: WhatsappSessionMessage[];
  userMessage: string;
  botReply: string;
}): boolean {
  const { state, crmCustomer, history, userMessage, botReply } = params;
  const normUser = normalizeForMatch(userMessage);
  const normReply = normalizeForMatch(botReply);

  // Never auto-finalize if the customer just asked to cancel or backed out
  if (
    /\b(cancelar|cancela|desisti|desisto|nao quero mais|deixa pra la|esquec[ae])\b/.test(
      normUser,
    )
  ) {
    return false;
  }

  // Never auto-finalize if the bot is still asking for dish, size/flavor, delivery/address, or payment method
  if (
    /\b(qual prato|o que voce gostaria|qual sabor|qual tamanho|qual o seu endereco|me passe seu endereco|qual e o bairro|qual forma de pagamento|como voce prefere pagar|como prefere pagar|entrega ou retirada)\b/.test(
      normReply,
    )
  ) {
    return false;
  }

  const prevAssistantMsg = [...history]
    .reverse()
    .find((m) => m.role === 'assistant');
  const normPrevAssistant = prevAssistantMsg
    ? normalizeForMatch(prevAssistantMsg.content)
    : '';

  const prevAskedPayment =
    /\b(forma de pagamento|como.*pagar|qual pagamento|pix.*dinheiro|pix.*cartao|dinheiro.*cartao)\b/.test(
      normPrevAssistant,
    );

  const enabledMethodTokens = getEnabledPaymentMethods(state.store)
    .flatMap((pm) => [pm.id, pm.name])
    .map((v) => normalizeForMatch(v))
    .filter((v) => v.length >= 2);
  const basePaymentPattern =
    /\b(pix|dinheiro|cartao|credito|debito|vr|va|vale|sodexo|alelo|ticket|maquininha)\b/;

  const recentUserTexts = [
    ...history
      .slice(-6)
      .filter((m) => m.role === 'user')
      .map((m) => normalizeForMatch(m.content)),
    normUser,
  ];
  const userConfirmedPayment =
    isRecurringBillingCustomer(crmCustomer) ||
    prevAskedPayment ||
    recentUserTexts.some(
      (txt) =>
        basePaymentPattern.test(txt) ||
        enabledMethodTokens.some((tok) => txt.includes(tok)),
    );

  if (!userConfirmedPayment) {
    return false;
  }

  const replyAwaitsFinalConfirmation =
    /\b(posso confirmar|confirma(?:r)? (?:o |seu )?pedido|tudo certo|posso enviar|posso registrar|posso fechar|posso lancar|precisa de troco|troco para|vai precisar de troco|aguard(?:o|ando) (?:sua )?confirma|comprovante|em 1 minuto|automaticamente|deseja finalizar|pode confirmar|quer confirmar|enviar para a cozinha|entrar em producao)\b/.test(
      normReply,
    );

  // Trigger if the bot explicitly asked a final confirmation/troco/comprovante question after payment,
  // OR if the previous turn asked payment method, the customer just answered it, and no order was created yet.
  return replyAwaitsFinalConfirmation || prevAskedPayment;
}

export async function autoFinalizePendingWhatsappOrder(params: {
  state: DeliveryStoreState;
  phone: string;
  customerName: string;
  requestOrigin?: string;
}): Promise<{
  ok: boolean;
  reply?: string;
  engine?: 'openai' | 'assistente_local';
  createdOrder?: Order;
  stockMovements?: StockMovement[];
}> {
  const { state, phone, customerName, requestOrigin } = params;
  const cleanPhone = phone.replace(/\D/g, '') || 'anonimo';
  const evo = state.store.evolution;

  if (!evo.autoReplyEnabled || evo.allowAiOrderCreation === false) {
    return { ok: false };
  }

  const availability = getStoreAvailability(state.store);
  if (!availability.isOpen) {
    return { ok: false };
  }

  const crmCustomer = findCustomerByPhone(state.customers, phone);
  if (crmCustomer?.aiDisabled) {
    return { ok: false };
  }
  if (
    cleanPhone.length >= 8 &&
    (evo.humanHandoffPhones ?? []).some((p) =>
      p.replace(/\D/g, '').endsWith(cleanPhone.slice(-8)),
    )
  ) {
    return { ok: false };
  }
  if (
    evo.optOutEnabled !== false &&
    cleanPhone.length >= 8 &&
    (evo.optOutPhones ?? []).some((p) =>
      p.replace(/\D/g, '').endsWith(cleanPhone.slice(-8)),
    )
  ) {
    return { ok: false };
  }

  if (isPausedByRecentHumanPhoneReply(state, cleanPhone)) {
    return { ok: false };
  }

  // Prevent duplicate orders if an active order already exists for this phone in the last 25 minutes
  if (findRecentActiveWhatsappOrder(state, cleanPhone)) {
    return { ok: false };
  }

  const resolvedCustomerName = crmCustomer?.name || customerName;
  const memory = getSessionMemory();
  const memKey = getCanonicalPhoneMemoryKey(phone);
  const history = hydrateConversationHistoryFromLogs(state, phone, '');
  if (history.length === 0) {
    return { ok: false };
  }
  memory[memKey] = history;

  const openAiCfg = getOpenAiRuntimeConfig();
  let createdOrder: Order | undefined;
  let stockMovements: StockMovement[] | undefined;
  let reply = '';
  let engine: 'openai' | 'assistente_local' = 'assistente_local';

  if (openAiCfg.isConfigured) {
    try {
      const systemPrompt = buildStoreContextPrompt(
        state,
        phone,
        resolvedCustomerName,
        requestOrigin,
        false,
      );
      const recentTurns = history.slice(-24).map((m) => ({
        role: m.role,
        content: m.content,
      }));
      const tools = [
        {
          type: 'function',
          function: {
            name: 'create_whatsapp_order',
            description:
              'Cria o pedido real na cozinha em produção usando os pratos (com opções escolhidas), entrega/retirada e forma de pagamento já confirmados na conversa.',
            parameters: {
              type: 'object',
              properties: {
                items: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      menuItemId: { type: 'string' },
                      quantity: { type: 'number' },
                      selectedAddons: {
                        type: 'array',
                        items: { type: 'string' },
                      },
                      notes: { type: 'string' },
                    },
                    required: ['menuItemId', 'quantity'],
                  },
                },
                deliveryMode: {
                  type: 'string',
                  enum: ['entrega', 'retirada', 'salao'],
                },
                tableNumber: { type: 'string' },
                address: { type: 'string' },
                neighborhood: { type: 'string' },
                useSavedAddress: { type: 'boolean' },
                paymentMethod: {
                  type: 'string',
                  enum: getAcceptedPaymentMethods(state.store),
                },
                changeFor: { type: 'number' },
                couponCode: { type: 'string' },
                loyaltyRewardId: { type: 'string' },
                notes: { type: 'string' },
              },
              required: isRecurringBillingCustomer(crmCustomer)
                ? ['items', 'deliveryMode']
                : ['items', 'deliveryMode', 'paymentMethod'],
            },
          },
        },
      ];

      const conversationMessages: Array<Record<string, unknown>> = [
        { role: 'system', content: systemPrompt },
        ...recentTurns,
        {
          role: 'system',
          content:
            '[SISTEMA — CONFIRMAÇÃO AUTOMÁTICA APÓS 1 MINUTO DE SILÊNCIO]: Passou 1 minuto desde que o cliente informou/confirmou a forma de pagamento e ele não solicitou nenhuma alteração nem cancelamento. Se o histórico acima já contém os pratos (com todas as opções obrigatórias), a modalidade (entrega com endereço real do cliente, retirada ou salão) e a forma de pagamento (ou cliente faturado), CHAME "create_whatsapp_order" AGORA para colocar o pedido em produção (se for dinheiro sem troco informado, omita changeFor). Depois responda em 2 frases simpáticas avisando que, como não houve alterações, o pedido #orderNumber já entrou em produção, mostrando itens, frete (se entrega), total final e tempo estimado (e a chave Pix se for Pix). Se ainda faltar algum dado obrigatório ou se o cliente tiver cancelado, NÃO chame nenhuma função e responda exatamente: NO_AUTO_ORDER',
        },
      ];

      for (let round = 0; round < 3; round++) {
        const allowToolsThisRound = round < 2 && !createdOrder;
        const aiRes = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${openAiCfg.apiKey}`,
          },
          body: JSON.stringify({
            model: openAiCfg.model,
            temperature: 0.2,
            max_tokens: 380,
            messages: conversationMessages,
            tools: allowToolsThisRound ? tools : undefined,
          }),
          signal: AbortSignal.timeout(20_000),
        });
        if (!aiRes.ok) break;

        const json = (await aiRes.json()) as {
          choices?: Array<{
            message?: {
              role?: string;
              content?: string | null;
              tool_calls?: Array<{
                id: string;
                type?: string;
                function: { name: string; arguments: string };
              }>;
            };
          }>;
        };
        const msgChoice = json.choices?.[0]?.message;
        const toolCalls = msgChoice?.tool_calls;

        if (!toolCalls || toolCalls.length === 0) {
          const content = msgChoice?.content?.trim() || '';
          if (content && !content.includes('NO_AUTO_ORDER')) {
            reply = content;
            engine = 'openai';
          }
          break;
        }

        const toolResults: Array<{
          role: 'tool';
          tool_call_id: string;
          content: string;
        }> = [];

        for (const tc of toolCalls) {
          if (tc.function.name !== 'create_whatsapp_order') continue;
          const args = JSON.parse(
            tc.function.arguments || '{}',
          ) as CreateWhatsappOrderArgs;
          const effectiveMode: DeliveryMode =
            args.deliveryMode === 'retirada'
              ? 'retirada'
              : args.deliveryMode === 'salao'
                ? 'salao'
                : 'entrega';
          const savedOrderAddr =
            crmCustomer?.address &&
            isValidCustomerDeliveryAddress(
              crmCustomer.address,
              state.store.address,
            )
              ? crmCustomer.address.trim()
              : undefined;
          const argOrderAddr =
            args.address?.trim() &&
            isValidCustomerDeliveryAddress(args.address, state.store.address)
              ? args.address.trim()
              : undefined;
          const targetAddr =
            effectiveMode === 'entrega'
              ? args.useSavedAddress && savedOrderAddr
                ? savedOrderAddr
                : argOrderAddr || savedOrderAddr
              : undefined;
          const targetNeighborhood =
            effectiveMode === 'entrega'
              ? args.neighborhood?.trim() || crmCustomer?.neighborhood
              : undefined;

          let resolvedDistanceKm: number | null = null;
          if (
            effectiveMode === 'entrega' &&
            (state.store.deliveryFeeMode ?? 'fixa') === 'distancia' &&
            targetAddr
          ) {
            const distanceRes = await resolveServerDeliveryQuote({
              store: state.store,
              subtotal: 0,
              deliveryMode: 'entrega',
              destinationAddress: targetAddr,
              neighborhood: targetNeighborhood,
            });
            resolvedDistanceKm = distanceRes.distanceKm;
          }

          const result = createOrderFromBot({
            state,
            customerPhone: phone,
            customerName: resolvedCustomerName,
            args,
            distanceKm: resolvedDistanceKm,
            forceAutoAccept: true,
          });

          if (result.ok && result.order) {
            createdOrder = result.order;
            stockMovements = result.stockMovements;
            const isRecurring = isRecurringBillingCustomer(crmCustomer);
            const orderPmConfig = findPaymentMethodConfig(
              state.store,
              result.order.paymentMethod,
            );
            const isPixMethod =
              result.order.paymentMethod === 'pix' ||
              orderPmConfig?.kind === 'pix';
            toolResults.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: JSON.stringify({
                ok: true,
                orderNumber: result.order.orderNumber,
                status: result.order.status,
                autoAccepted: true,
                subtotal: result.order.subtotal,
                formattedSubtotal: formatCurrencyBRL(result.order.subtotal),
                deliveryFee: result.order.deliveryFee,
                formattedDeliveryFee:
                  result.order.deliveryMode === 'entrega'
                    ? result.order.deliveryFee > 0
                      ? formatCurrencyBRL(result.order.deliveryFee)
                      : 'Frete grátis'
                    : 'Sem taxa',
                total: result.order.total,
                formattedTotal: formatCurrencyBRL(result.order.total),
                deliveryMode: result.order.deliveryMode,
                paymentMethod: isRecurring
                  ? getBillingCycleLabel(crmCustomer?.billingCycle)
                  : getOrderPaymentLabel(result.order, state.store),
                estimatedMinutes:
                  result.estimatedMinutes ?? state.store.estimatedMinutes,
                ...(!isRecurring && isPixMethod && state.store.pixKey?.trim()
                  ? {
                      pixKey: state.store.pixKey.trim(),
                      pixRecipientName:
                        state.store.pixRecipientName?.trim() || state.store.name,
                      pixInstructions:
                        state.store.pixInstructions?.trim() ||
                        'Envie o comprovante por aqui quando puder!',
                    }
                  : {}),
              }),
            });
          } else {
            toolResults.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: JSON.stringify({ ok: false, error: result.error }),
            });
          }
        }

        conversationMessages.push(msgChoice, ...toolResults);
      }
    } catch (err) {
      console.warn(
        '[whatsapp-bot] autoFinalize OpenAI error:',
        err instanceof Error ? err.message : String(err),
      );
    }
  } else {
    // Local assistant fallback: finalize complete local draft if ready
    const drafts = getOrderDrafts();
    const draft = drafts[memKey];
    if (
      draft &&
      draft.items.length > 0 &&
      !draft.pendingGroup &&
      draft.deliveryMode &&
      (draft.deliveryMode !== 'entrega' || draft.address) &&
      (draft.paymentMethod || isRecurringBillingCustomer(crmCustomer))
    ) {
      const result = createOrderFromBot({
        state,
        customerPhone: phone,
        customerName: resolvedCustomerName,
        args: {
          items: draft.items.map((it) => ({
            menuItemId: it.menuItemId,
            quantity: it.quantity,
            selectedAddons: it.selectedAddons,
          })),
          deliveryMode: draft.deliveryMode,
          address: draft.address,
          neighborhood: draft.neighborhood,
          paymentMethod: draft.paymentMethod ?? 'pix',
          couponCode: draft.couponCode,
          loyaltyRewardId: draft.loyaltyRewardId,
        },
        forceAutoAccept: true,
      });
      if (result.ok && result.order) {
        createdOrder = result.order;
        stockMovements = result.stockMovements;
        delete drafts[memKey];
      }
    }
  }

  if (!createdOrder) {
    return { ok: false };
  }

  if (!reply) {
    const firstName = resolvedCustomerName.trim().split(/\s+/)[0] || 'cliente';
    const eta = state.store.estimatedMinutes || 35;
    reply = `Oi, ${firstName}! Como você não pediu nenhuma alteração, já coloquei seu pedido *#${createdOrder.orderNumber}* em produção! Total: *${formatCurrencyBRL(createdOrder.total)}* · Previsão estimada: *${eta} min*.`;
  }

  const now = new Date().toISOString();
  memory[memKey] = [
    ...history.slice(-22),
    { role: 'assistant', content: reply, at: now },
  ];

  return {
    ok: true,
    reply,
    engine,
    createdOrder,
    stockMovements,
  };
}
