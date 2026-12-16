'use client';

import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bike,
  Bot,
  Check,
  CheckCircle2,
  ChefHat,
  Clock,
  Copy,
  CreditCard,
  DollarSign,
  ExternalLink,
  Globe,
  Image as ImageIcon,
  KeyRound,
  Link2,
  MapPin,
  MessageSquare,
  Navigation,
  Plus,
  Power,
  Printer,
  QrCode,
  RotateCcw,
  Save,
  Send,
  Share2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Star,
  Store,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { formatCurrencyBRL, formatTimeBR } from '@/lib/formatters';
import { authFetch } from '@/lib/auth-client';
import { readAndCompressImage } from '@/lib/image-upload';
import {
  BRAZIL_UFS,
  buildNeighborhoodFeeRulesFromList,
  getCuratedNeighborhoodsForCity,
  inferUfFromCityName,
  isLegacySaoPauloSeedNeighborhoods,
  isSameCity,
  normalizeLocationText,
  parseStoreLocation,
} from '@/lib/brazil-cities';
import {
  formatOpeningScheduleLabel,
  getStoreAvailability,
  parseOpeningHoursString,
  WEEKDAY_OPTIONS,
} from '@/lib/store-hours';
import { resolveTenantPortalUrls } from '@/lib/domain-routing';
import {
  computePaymentFee,
  formatPaymentFeeTag,
  getStorePaymentMethods,
  PAYMENT_METHOD_KIND_LABEL,
  VALID_PAYMENT_METHOD_KINDS,
} from '@/lib/delivery-pricing';
import { printTestThermal80mm } from '@/lib/thermal-printer';
import { usePlatformBranding } from '@/components/PlatformBrandingProvider';
import { StoreLocationPickerMap } from '@/components/StoreLocationPickerMap';
import { AiSimulatorPanel } from '@/components/AiSimulatorPanel';
import type { TenantRuntimeContextInfo } from '@/types/saas';
import type {
  BotTone,
  CrmCustomer,
  DailyMenuDeliveryFormat,
  DeliveryFeeMode,
  DeliveryStoreState,
  DistanceFeeTier,
  EvolutionConfig,
  EvolutionTemplates,
  LoyaltyReward,
  LoyaltyTransaction,
  NeighborhoodFeeRule,
  Order,
  PaymentMethodConfig,
  PaymentMethodKind,
  StockIngredient,
  StockMovement,
  StoreHourShift,
  StoreSettings,
  ThermalPrintMode,
  WhatsappLog,
} from '@/types/delivery';

export type SettingsTabId =
  | 'loja'
  | 'horarios'
  | 'entrega'
  | 'visual'
  | 'links'
  | 'ia'
  | 'whatsapp'
  | 'apis'
  | 'dados';

interface SettingsSectionProps {
  state: DeliveryStoreState;
  initialTab?: SettingsTabId;
  tenantSlug?: string;
  tenantContext?: TenantRuntimeContextInfo | null;
  canManageCustomDomains?: boolean;
  onTenantContextUpdated?: (tenant: TenantRuntimeContextInfo) => void;
  onUpdateStore: (updates: Partial<StoreSettings>) => Promise<void>;
  onToggleStoreOpen: () => Promise<void>;
  onUpdateEvolution: (evolution: EvolutionConfig) => void;
  onAppendLogs?: (logs: WhatsappLog[]) => void;
  onOrderCreatedFromBot?: (
    order: Order,
    stockMovements?: StockMovement[],
    ingredients?: StockIngredient[],
    crmSideEffects?: {
      customers?: CrmCustomer[];
      loyaltyRewards?: LoyaltyReward[];
      loyaltyTransactions?: LoyaltyTransaction[];
    },
  ) => void;
  onOpenOrders?: () => void;
  onResetWorkspace?: (options: {
    mode: 'clean' | 'demo';
    storeName?: string;
    clearCatalogAndStock: boolean;
    clearTeam: boolean;
    confirmText: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onOpenChatInbox?: () => void;
}

const BRENDA_AVATAR_URL = '/images/avatar_brenda_atendente_1794784551375.jpg';

const DEFAULT_REVIEW_MSG_WITH_GOOGLE =
  'Oi, {cliente}! Tudo bem? Obrigado pelo seu pedido hoje na *{loja}*! Como estava tudo por aí? Sua opinião ajuda muito a gente a melhorar.\n\nSe ainda não avaliou a gente no Google, leva menos de 1 minutinho por aqui: {link_google}\n\nSe já avaliou antes, é só nos contar por aqui mesmo o que achou!';

const DEFAULT_REVIEW_MSG_WITHOUT_GOOGLE =
  'Oi, {cliente}! Tudo bem? Obrigado pelo seu pedido hoje na *{loja}*! Como estava tudo por aí? Conta pra gente por aqui o que achou do seu pedido — adoramos ouvir seu feedback!';

const DEFAULT_DAILY_MENU_CAPTION =
  'Aqui está o cardápio de hoje ({dia}) da *{loja}*, {cliente}! Me diga aqui o que vai querer que eu já anoto pra você.';

const DEFAULT_FIRST_CONTACT_NOTICE =
  'Estamos testando esta nova forma de atendimento automático para agilizar seus pedidos. Se preferir falar com um atendente humano, é só avisar!';

const DAILY_MENU_WEEKDAYS: Array<{ key: string; dayIndex: number; label: string; short: string }> = [
  { key: '1', dayIndex: 1, label: 'Segunda-feira', short: 'Seg' },
  { key: '2', dayIndex: 2, label: 'Terça-feira', short: 'Ter' },
  { key: '3', dayIndex: 3, label: 'Quarta-feira', short: 'Qua' },
  { key: '4', dayIndex: 4, label: 'Quinta-feira', short: 'Qui' },
  { key: '5', dayIndex: 5, label: 'Sexta-feira', short: 'Sex' },
  { key: '6', dayIndex: 6, label: 'Sábado', short: 'Sáb' },
  { key: '0', dayIndex: 0, label: 'Domingo', short: 'Dom' },
];

const COVER_PRESETS = [
  {
    label: 'Capa Executiva Padrão',
    url: '/images/hero_marmitaria_executiva_1794779703057.jpg',
  },
  {
    label: 'Grelhados na Brasa',
    url: '/images/dish_frango_grelhado_1794779703159.jpg',
  },
  {
    label: 'Cortes & Acebolados',
    url: '/images/dish_bife_acebolado_1794779706518.jpg',
  },
  {
    label: 'Pratos Artesanais',
    url: '/images/dish_strogonoff_carne_1794779704740.jpg',
  },
];

const SETTINGS_TAB_GROUPS: Array<{
  groupLabel: string;
  tabs: Array<{
    id: SettingsTabId;
    label: string;
    description: string;
    icon: typeof Store;
  }>;
}> = [
  {
    groupLabel: 'Loja e Entrega',
    tabs: [
      {
        id: 'loja',
        label: 'Dados da Loja',
        description: 'Nome, endereço, contato e status',
        icon: Store,
      },
      {
        id: 'horarios',
        label: 'Horários',
        description: 'Dias, turnos e fechamento automático',
        icon: Clock,
      },
      {
        id: 'entrega',
        label: 'Taxas e Entrega',
        description: 'Frete grátis, km, bairros e simulador',
        icon: DollarSign,
      },
      {
        id: 'visual',
        label: 'Visual e Marca',
        description: 'Logo, capa do cardápio e prévia',
        icon: ImageIcon,
      },
      {
        id: 'links',
        label: 'Links e Portais',
        description: 'Cardápio do cliente e portais internos',
        icon: Link2,
      },
    ],
  },
  {
    groupLabel: 'IA, WhatsApp e APIs',
    tabs: [
      {
        id: 'ia',
        label: 'Atendente Virtual IA',
        description: 'Personalidade, regras e simulador de testes',
        icon: Sparkles,
      },
      {
        id: 'whatsapp',
        label: 'WhatsApp & Anti-Ban',
        description: 'QR Code, delay, opt-out e avisos',
        icon: Smartphone,
      },
      {
        id: 'apis',
        label: 'Credenciais e APIs',
        description: 'Chaves OpenAI, Evolution API e Mapas',
        icon: KeyRound,
      },
    ],
  },
  {
    groupLabel: 'Sistema e Dados',
    tabs: [
      {
        id: 'dados',
        label: 'Zerar / Novo Negócio',
        description: 'Limpar dados de exemplo e começar do zero',
        icon: RotateCcw,
      },
    ],
  },
];

const TONE_OPTIONS: Array<{
  id: BotTone;
  label: string;
  description: string;
}> = [
  {
    id: 'acolhedor',
    label: 'Acolhedor',
    description: 'Gentil, próximo e focado em hospitalidade.',
  },
  {
    id: 'descontraido',
    label: 'Descontraído',
    description: 'Leve, simpático e animado na medida certa.',
  },
  {
    id: 'objetivo',
    label: 'Direto ao Ponto',
    description: 'Respostas rápidas, curtas e objetivas.',
  },
];

export function SettingsSection({
  state,
  initialTab = 'loja',
  tenantSlug = 'default',
  tenantContext = null,
  canManageCustomDomains = false,
  onTenantContextUpdated,
  onUpdateStore,
  onToggleStoreOpen,
  onUpdateEvolution,
  onAppendLogs,
  onOrderCreatedFromBot,
  onOpenOrders,
  onResetWorkspace,
  onOpenChatInbox,
}: SettingsSectionProps) {
  const { store } = state;
  const { evolution } = store;
  const { branding } = usePlatformBranding();

  const [customDomainInput, setCustomDomainInput] = useState(
    tenantContext?.customDomain ?? '',
  );
  const [panelDomainInput, setPanelDomainInput] = useState(
    tenantContext?.panelDomain ?? '',
  );
  const [savingDomains, setSavingDomains] = useState(false);
  const [domainFeedback, setDomainFeedback] = useState<{
    type: 'ok' | 'error';
    message: string;
  } | null>(null);

  useEffect(() => {
    setCustomDomainInput(tenantContext?.customDomain ?? '');
    setPanelDomainInput(tenantContext?.panelDomain ?? '');
  }, [tenantContext?.customDomain, tenantContext?.panelDomain]);

  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab);
  const [resetStoreName, setResetStoreName] = useState(store.name);
  const [clearCatalogAndStock, setClearCatalogAndStock] = useState(true);
  const [clearTeam, setClearTeam] = useState(true);
  const [resetConfirmInput, setResetConfirmInput] = useState('');
  const [resettingWorkspace, setResettingWorkspace] = useState(false);
  const [confirmRestoreDemo, setConfirmRestoreDemo] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Store settings state
  const initialParsedHours = parseOpeningHoursString(store.openingHours);
  const initialDays =
    store.openingSchedule?.days ?? initialParsedHours?.days ?? [1, 2, 3, 4, 5, 6];
  const initialShifts = store.openingSchedule?.shifts ??
    initialParsedHours?.shifts.map((s) => ({ open: s.open, close: s.close })) ?? [
      { open: '11:00', close: '15:00' },
    ];

  const [name, setName] = useState(store.name);
  const [segment, setSegment] = useState(store.segment);
  const [description, setDescription] = useState(store.description);
  const [openingHours, setOpeningHours] = useState(store.openingHours);
  const [autoScheduleEnabled, setAutoScheduleEnabled] = useState(
    store.autoScheduleEnabled !== false,
  );
  const [scheduleDays, setScheduleDays] = useState<number[]>(initialDays);
  const [shift1Open, setShift1Open] = useState(initialShifts[0]?.open ?? '11:00');
  const [shift1Close, setShift1Close] = useState(initialShifts[0]?.close ?? '15:00');
  const [shift2Enabled, setShift2Enabled] = useState(initialShifts.length > 1);
  const [shift2Open, setShift2Open] = useState(initialShifts[1]?.open ?? '18:00');
  const [shift2Close, setShift2Close] = useState(initialShifts[1]?.close ?? '22:00');
  const initialLocation = parseStoreLocation(store);
  const [phone, setPhone] = useState(store.phone);
  const [address, setAddress] = useState(store.address);
  const [storeCep, setStoreCep] = useState(store.cep ?? '');
  const [storeLat, setStoreLat] = useState<number | null>(
    typeof store.lat === 'number' && Number.isFinite(store.lat) ? store.lat : null,
  );
  const [storeLng, setStoreLng] = useState<number | null>(
    typeof store.lng === 'number' && Number.isFinite(store.lng) ? store.lng : null,
  );
  const [neighborhood, setNeighborhood] = useState(initialLocation.neighborhood);
  const [city, setCity] = useState(initialLocation.city);
  const [storeState, setStoreState] = useState(initialLocation.state || 'SP');
  const [restrictDeliveryToCity, setRestrictDeliveryToCity] = useState(
    initialLocation.restrictDeliveryToCity,
  );
  const [ufCities, setUfCities] = useState<string[]>([]);
  const [cityNeighborhoods, setCityNeighborhoods] = useState<string[]>(() =>
    getCuratedNeighborhoodsForCity(initialLocation.city),
  );
  const [loadingNeighborhoods, setLoadingNeighborhoods] = useState(false);
  const [neighborhoodFilter, setNeighborhoodFilter] = useState('');
  const [deliveryFee, setDeliveryFee] = useState(String(store.deliveryFee));
  const [deliveryFeeMode, setDeliveryFeeMode] = useState<DeliveryFeeMode>(
    store.deliveryFeeMode ?? 'distancia',
  );
  const [maxDeliveryKm, setMaxDeliveryKm] = useState(
    String(store.maxDeliveryKm ?? 12),
  );
  const [distanceFeeTiers, setDistanceFeeTiers] = useState<DistanceFeeTier[]>(
    store.distanceFeeTiers ?? [],
  );
  const [neighborhoodFees, setNeighborhoodFees] = useState<NeighborhoodFeeRule[]>(
    store.neighborhoodFees ?? [],
  );
  const [freeDeliveryMin, setFreeDeliveryMin] = useState(
    String(store.freeDeliveryMin),
  );
  const [estimatedMinutes, setEstimatedMinutes] = useState(
    String(store.estimatedMinutes),
  );
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodConfig[]>(
    () => getStorePaymentMethods(store),
  );
  const [newPmName, setNewPmName] = useState('');
  const [newPmKind, setNewPmKind] = useState<PaymentMethodKind>('cartao_credito');
  const [newPmFeePercent, setNewPmFeePercent] = useState('');
  const [newPmFeeFixed, setNewPmFeeFixed] = useState('');
  const [newPmDesc, setNewPmDesc] = useState('');
  const [newPmPassFee, setNewPmPassFee] = useState(false);
  const [newPmAutoPaid, setNewPmAutoPaid] = useState(false);
  const [autoAcceptOrders, setAutoAcceptOrders] = useState(
    Boolean(store.autoAcceptOrders),
  );
  const [autoPrint80mm, setAutoPrint80mm] = useState(
    Boolean(store.autoPrint80mm),
  );
  const [autoPrintCopies, setAutoPrintCopies] = useState<number>(
    Math.min(3, Math.max(1, Math.round(store.autoPrintCopies ?? 1))),
  );
  const [thermalPrintMode, setThermalPrintMode] = useState<ThermalPrintMode>(
    store.thermalPrintMode === 'texto_puro' ? 'texto_puro' : 'grafico',
  );
  const [thermalColumns, setThermalColumns] = useState<number>(
    store.thermalColumns === 32 ||
      store.thermalColumns === 42 ||
      store.thermalColumns === 48
      ? store.thermalColumns
      : 48,
  );
  const [testingPrint, setTestingPrint] = useState(false);
  const [pixKeyType, setPixKeyType] = useState<
    'cnpj' | 'cpf' | 'telefone' | 'email' | 'aleatoria'
  >(store.pixKeyType ?? 'cnpj');
  const [pixKey, setPixKey] = useState(store.pixKey ?? '');
  const [pixRecipientName, setPixRecipientName] = useState(
    store.pixRecipientName ?? '',
  );
  const [pixBankName, setPixBankName] = useState(store.pixBankName ?? '');
  const [pixInstructions, setPixInstructions] = useState(
    store.pixInstructions ?? '',
  );
  const [heroImage, setHeroImage] = useState(store.heroImage);
  const [logoImage, setLogoImage] = useState(store.logoImage ?? '');
  const [logoImgFailed, setLogoImgFailed] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [origin, setOrigin] = useState('');
  const [copiedLinkKey, setCopiedLinkKey] = useState<string | null>(null);
  const [savingStore, setSavingStore] = useState(false);

  // Distance fee simulator state
  const [simAddress, setSimAddress] = useState('');
  const [simBusy, setSimBusy] = useState(false);
  const [simResult, setSimResult] = useState<{
    distanceKm: number | null;
    deliveryFee: number;
    estimatedMinutes: number;
    matchedRuleLabel: string;
    outOfRange: boolean;
    cityBlocked?: boolean;
    cityBlockedReason?: string;
    usedGoogleRoutes?: boolean;
    quotaExceeded?: boolean;
    apiError?: string;
  } | null>(null);

  // AI & Evolution config state
  const [instanceName, setInstanceName] = useState(evolution.instanceName);
  const [autoReplyEnabled, setAutoReplyEnabled] = useState(
    evolution.autoReplyEnabled,
  );
  const [autoNotifyOnStatus, setAutoNotifyOnStatus] = useState(
    evolution.autoNotifyOnStatus,
  );
  const [assistantName, setAssistantName] = useState(
    evolution.assistantName || 'Brenda',
  );
  const [tone, setTone] = useState<BotTone>(evolution.tone || 'acolhedor');
  const [customInstructions, setCustomInstructions] = useState(
    evolution.customInstructions || '',
  );
  const [firstContactNoticeEnabled, setFirstContactNoticeEnabled] = useState(
    Boolean(evolution.firstContactNoticeEnabled),
  );
  const [firstContactNoticeMessage, setFirstContactNoticeMessage] = useState(
    evolution.firstContactNoticeMessage || DEFAULT_FIRST_CONTACT_NOTICE,
  );
  const [allowAiOrderCreation, setAllowAiOrderCreation] = useState(
    evolution.allowAiOrderCreation !== false,
  );
  const [upsellEnabled, setUpsellEnabled] = useState(
    evolution.upsellEnabled !== false,
  );
  const [humanHandoffEnabled, setHumanHandoffEnabled] = useState(
    evolution.humanHandoffEnabled !== false,
  );
  const [typingPresenceEnabled, setTypingPresenceEnabled] = useState(
    evolution.typingPresenceEnabled !== false,
  );
  const [typingMinDelayMs, setTypingMinDelayMs] = useState(
    evolution.typingMinDelayMs ?? 1800,
  );
  const [typingMaxDelayMs, setTypingMaxDelayMs] = useState(
    evolution.typingMaxDelayMs ?? 4800,
  );
  const [antiBanPacingMs, setAntiBanPacingMs] = useState(
    evolution.antiBanPacingMs ?? 2200,
  );
  const [disableLinkPreview, setDisableLinkPreview] = useState(
    evolution.disableLinkPreview !== false,
  );
  const [optOutEnabled, setOptOutEnabled] = useState(
    evolution.optOutEnabled !== false,
  );
  const [templates, setTemplates] = useState<EvolutionTemplates>(
    evolution.templates,
  );

  // API credentials state
  const [envStatus, setEnvStatus] = useState({
    evolutionConfigured: false,
    evolutionApiUrl: '',
    evolutionKeyPreview: '',
    openAiConfigured: false,
    openAiModel: 'gpt-4o-mini',
    openAiKeyPreview: '',
    googleMapsConfigured: false,
    googleMapsKeyPreview: '',
  });
  const [evolutionApiUrlInput, setEvolutionApiUrlInput] = useState('');
  const [evolutionApiKeyInput, setEvolutionApiKeyInput] = useState('');
  const [openAiApiKeyInput, setOpenAiApiKeyInput] = useState('');
  const [openAiModelInput, setOpenAiModelInput] = useState('gpt-4o-mini');
  const [googleMapsApiKeyInput, setGoogleMapsApiKeyInput] = useState('');

  const [qrBase64, setQrBase64] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'error';
    message: string;
  } | null>(null);

  useEffect(() => {
    setName(store.name);
    setSegment(store.segment);
    setDescription(store.description);
    setOpeningHours(store.openingHours);
    setAutoScheduleEnabled(store.autoScheduleEnabled !== false);
    const parsed = parseOpeningHoursString(store.openingHours);
    const nextDays =
      store.openingSchedule?.days ?? parsed?.days ?? [1, 2, 3, 4, 5, 6];
    const nextShifts = store.openingSchedule?.shifts ??
      parsed?.shifts.map((s) => ({ open: s.open, close: s.close })) ?? [
        { open: '11:00', close: '15:00' },
      ];
    setScheduleDays(nextDays);
    setShift1Open(nextShifts[0]?.open ?? '11:00');
    setShift1Close(nextShifts[0]?.close ?? '15:00');
    setShift2Enabled(nextShifts.length > 1);
    setShift2Open(nextShifts[1]?.open ?? '18:00');
    setShift2Close(nextShifts[1]?.close ?? '22:00');
    const parsedLoc = parseStoreLocation(store);
    setPhone(store.phone);
    setAddress(store.address);
    setNeighborhood(parsedLoc.neighborhood);
    setCity(parsedLoc.city);
    setStoreState(parsedLoc.state || 'SP');
    setRestrictDeliveryToCity(parsedLoc.restrictDeliveryToCity);
    setDeliveryFee(String(store.deliveryFee));
    setDeliveryFeeMode(store.deliveryFeeMode ?? 'distancia');
    setMaxDeliveryKm(String(store.maxDeliveryKm ?? 12));
    setDistanceFeeTiers(store.distanceFeeTiers ?? []);
    setNeighborhoodFees(store.neighborhoodFees ?? []);
    setFreeDeliveryMin(String(store.freeDeliveryMin));
    setEstimatedMinutes(String(store.estimatedMinutes));
    setPaymentMethods(getStorePaymentMethods(store));
    setAutoAcceptOrders(Boolean(store.autoAcceptOrders));
    setAutoPrint80mm(Boolean(store.autoPrint80mm));
    setAutoPrintCopies(
      Math.min(3, Math.max(1, Math.round(store.autoPrintCopies ?? 1))),
    );
    setThermalPrintMode(
      store.thermalPrintMode === 'texto_puro' ? 'texto_puro' : 'grafico',
    );
    setThermalColumns(
      store.thermalColumns === 32 ||
        store.thermalColumns === 42 ||
        store.thermalColumns === 48
        ? store.thermalColumns
        : 48,
    );
    setPixKeyType(store.pixKeyType ?? 'cnpj');
    setPixKey(store.pixKey ?? '');
    setPixRecipientName(store.pixRecipientName ?? '');
    setPixBankName(store.pixBankName ?? '');
    setPixInstructions(store.pixInstructions ?? '');
    setHeroImage(store.heroImage);
    setLogoImage(store.logoImage ?? '');
    setHeroImgFailed(false);
    setLogoImgFailed(false);
  }, [store]);

  // Load Brazilian cities for the selected UF (IBGE)
  useEffect(() => {
    if (!storeState) return;
    let cancelled = false;
    fetch(`/api/maps/neighborhoods?mode=cities&uf=${encodeURIComponent(storeState)}`)
      .then((res) => res.json())
      .then((data: { ok?: boolean; cities?: Array<{ name: string; uf: string }> }) => {
        if (!cancelled && data?.ok && Array.isArray(data.cities)) {
          setUfCities(data.cities.map((c) => c.name));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [storeState]);

  // Load real neighborhoods for the configured city (ViaCEP + curated) and auto-clean legacy SP defaults
  useEffect(() => {
    const cleanCity = city.trim();
    if (cleanCity.length < 2) {
      setCityNeighborhoods([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoadingNeighborhoods(true);
      try {
        const params = new URLSearchParams({ city: cleanCity });
        if (storeState.trim()) params.set('uf', storeState.trim().toUpperCase());
        const res = await fetch(`/api/maps/neighborhoods?${params.toString()}`);
        const data = (await res.json()) as {
          ok?: boolean;
          city?: string;
          uf?: string;
          neighborhoods?: string[];
        };
        if (cancelled || !data?.ok || !Array.isArray(data.neighborhoods)) return;

        const fetchedList = data.neighborhoods;
        setCityNeighborhoods(fetchedList);

        // If store city is NOT São Paulo but neighborhoodFees still has the legacy SP demo list,
        // automatically replace it with the configured city's neighborhoods!
        const isNotSaoPaulo = !isSameCity(cleanCity, 'São Paulo');
        setNeighborhoodFees((prev) => {
          if (
            isNotSaoPaulo &&
            (prev.length === 0 || isLegacySaoPauloSeedNeighborhoods(prev))
          ) {
            return buildNeighborhoodFeeRulesFromList(
              fetchedList.slice(0, 12),
              Number(deliveryFee) || store.deliveryFee || 7.5,
              Number(estimatedMinutes) || store.estimatedMinutes || 35,
            );
          }
          return prev;
        });
      } catch {
        const fallback = getCuratedNeighborhoodsForCity(cleanCity);
        if (!cancelled && fallback.length > 0) {
          setCityNeighborhoods(fallback);
        }
      } finally {
        if (!cancelled) setLoadingNeighborhoods(false);
      }
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [city, storeState]);

  const [webhookUrlInput, setWebhookUrlInput] = useState(
    evolution.webhookUrl && /^https?:\/\//i.test(evolution.webhookUrl)
      ? evolution.webhookUrl
      : '',
  );
  const [webhookStatus, setWebhookStatus] = useState<{
    expectedWebhookUrl: string;
    hasMessagesUpsert?: boolean;
    webhookMatchesApp: boolean;
    remoteWebhook: {
      enabled: boolean;
      url: string;
      byEvents?: boolean;
      events: string[];
    } | null;
    webhookCheckError?: string | null;
    telemetry?: {
      lastReceivedAt: string | null;
      lastEvent: string | null;
      lastPhone: string | null;
      lastOutcome: string | null;
      lastError?: string | null;
      totalReceived: number;
      recentEvents?: Array<{
        at: string;
        event: string;
        phone?: string;
        fromMe?: boolean;
        outcome: string;
        detail?: string;
      }>;
    };
  } | null>(null);

  const [postClosingEnabled, setPostClosingEnabled] = useState(
    Boolean(evolution.postClosingReview?.enabled),
  );
  const [postClosingDelayMin, setPostClosingDelayMin] = useState(
    evolution.postClosingReview?.delayMinutesAfterClosing ?? 30,
  );
  const [googleReviewUrl, setGoogleReviewUrl] = useState(
    evolution.postClosingReview?.googleReviewUrl ?? '',
  );
  const [reviewMsgWithGoogle, setReviewMsgWithGoogle] = useState(
    evolution.postClosingReview?.messageWithGoogleLink ||
      DEFAULT_REVIEW_MSG_WITH_GOOGLE,
  );
  const [reviewMsgWithoutGoogle, setReviewMsgWithoutGoogle] = useState(
    evolution.postClosingReview?.messageWithoutGoogleLink ||
      DEFAULT_REVIEW_MSG_WITHOUT_GOOGLE,
  );
  const [postClosingStatus, setPostClosingStatus] = useState<{
    dateKey: string;
    eligibleTodayCount: number;
    withGoogleLinkCount: number;
    withoutGoogleLinkCount: number;
    alreadySentTodayCount: number;
    statusReason?: string;
    schedulerActive?: boolean;
    lastSchedulerTickAt?: string | null;
    window: {
      targetDateKey: string;
      scheduledToday: boolean;
      closingTimeLabel: string | null;
      triggerTimeLabel: string | null;
      currentTimeLabel: string;
      isDueNow: boolean;
      closingSource?: 'schedule' | 'manual';
    };
  } | null>(null);

  const [dailyMenuFormat, setDailyMenuFormat] =
    useState<DailyMenuDeliveryFormat>(
      evolution.dailyMenuDispatch?.format === 'imagem' ? 'imagem' : 'texto',
    );
  const [dailyMenuCaption, setDailyMenuCaption] = useState(
    evolution.dailyMenuDispatch?.imageCaption || DEFAULT_DAILY_MENU_CAPTION,
  );
  const [dailyMenuImagesByDay, setDailyMenuImagesByDay] = useState<
    Partial<Record<string, string>>
  >(evolution.dailyMenuDispatch?.imagesByDay ?? {});
  const [uploadingMenuDay, setUploadingMenuDay] = useState<string | null>(null);

  const activeSlug = tenantContext?.slug ?? tenantSlug;
  const tenantWebhookSuffix =
    activeSlug && activeSlug !== 'default'
      ? `?tenant=${encodeURIComponent(activeSlug)}`
      : '';

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const currentOrigin = window.location.origin;
      setOrigin(currentOrigin);
      setWebhookUrlInput((prev) => {
        if (prev && /^https?:\/\//i.test(prev) && !/localhost|127\.0\.0\.1/i.test(prev)) {
          return prev;
        }
        return `${currentOrigin}/api/evolution/webhook${tenantWebhookSuffix}`;
      });
    }
  }, [tenantWebhookSuffix]);

  useEffect(() => {
    setInstanceName(evolution.instanceName);
    if (
      evolution.webhookUrl &&
      /^https?:\/\//i.test(evolution.webhookUrl) &&
      !/localhost|127\.0\.0\.1/i.test(evolution.webhookUrl)
    ) {
      setWebhookUrlInput(evolution.webhookUrl);
    }
    setAutoReplyEnabled(evolution.autoReplyEnabled);
    setAutoNotifyOnStatus(evolution.autoNotifyOnStatus);
    setAssistantName(evolution.assistantName || 'Brenda');
    setTone(evolution.tone || 'acolhedor');
    setCustomInstructions(evolution.customInstructions || '');
    setFirstContactNoticeEnabled(Boolean(evolution.firstContactNoticeEnabled));
    setFirstContactNoticeMessage(
      evolution.firstContactNoticeMessage || DEFAULT_FIRST_CONTACT_NOTICE,
    );
    setAllowAiOrderCreation(evolution.allowAiOrderCreation !== false);
    setUpsellEnabled(evolution.upsellEnabled !== false);
    setHumanHandoffEnabled(evolution.humanHandoffEnabled !== false);
    setTypingPresenceEnabled(evolution.typingPresenceEnabled !== false);
    setTypingMinDelayMs(evolution.typingMinDelayMs ?? 1800);
    setTypingMaxDelayMs(evolution.typingMaxDelayMs ?? 4800);
    setAntiBanPacingMs(evolution.antiBanPacingMs ?? 2200);
    setDisableLinkPreview(evolution.disableLinkPreview !== false);
    setOptOutEnabled(evolution.optOutEnabled !== false);
    setTemplates(evolution.templates);
    setPostClosingEnabled(Boolean(evolution.postClosingReview?.enabled));
    setPostClosingDelayMin(
      evolution.postClosingReview?.delayMinutesAfterClosing ?? 30,
    );
    setGoogleReviewUrl(evolution.postClosingReview?.googleReviewUrl ?? '');
    setReviewMsgWithGoogle(
      evolution.postClosingReview?.messageWithGoogleLink ||
        DEFAULT_REVIEW_MSG_WITH_GOOGLE,
    );
    setReviewMsgWithoutGoogle(
      evolution.postClosingReview?.messageWithoutGoogleLink ||
        DEFAULT_REVIEW_MSG_WITHOUT_GOOGLE,
    );
    setDailyMenuFormat(
      evolution.dailyMenuDispatch?.format === 'imagem' ? 'imagem' : 'texto',
    );
    setDailyMenuCaption(
      evolution.dailyMenuDispatch?.imageCaption || DEFAULT_DAILY_MENU_CAPTION,
    );
    setDailyMenuImagesByDay(evolution.dailyMenuDispatch?.imagesByDay ?? {});
  }, [evolution]);

  const refreshEvolutionInstanceStatus = async (manual = false) => {
    if (manual) {
      setBusyAction('refresh_status');
      setFeedback(null);
    }
    try {
      const res = await authFetch('/api/evolution/instance', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (manual || res.status === 401) {
          setFeedback({
            type: 'error',
            message:
              res.status === 401
                ? 'Sessão expirada após reinício do servidor. Recarregue a página (F5) e faça login novamente.'
                : data?.error || `Falha ao consultar status da Evolution (HTTP ${res.status}).`,
          });
        }
        return;
      }
      if (data?.envStatus) {
        setEnvStatus(data.envStatus);
        if (data.envStatus.evolutionApiUrl) {
          setEvolutionApiUrlInput(data.envStatus.evolutionApiUrl);
        }
        if (data.envStatus.openAiModel) {
          setOpenAiModelInput(data.envStatus.openAiModel);
        }
      }
      if (data?.webhookStatus) {
        setWebhookStatus(data.webhookStatus);
      }
      if (data?.postClosingReviewStatus) {
        setPostClosingStatus(data.postClosingReviewStatus);
      }
      if (data?.evolution) {
        onUpdateEvolution(data.evolution);
      }
      if (manual) {
        const total = data?.webhookStatus?.telemetry?.totalReceived ?? 0;
        setFeedback({
          type: 'ok',
          message: `Status atualizado! Eventos recebidos no webhook desde o último reinício: ${total}.`,
        });
      }
    } catch {
      if (manual) {
        setFeedback({
          type: 'error',
          message: 'Erro de conexão ao consultar o status da Evolution API.',
        });
      }
    } finally {
      if (manual) setBusyAction(null);
    }
  };

  useEffect(() => {
    void refreshEvolutionInstanceStatus(false);
  }, []);

  const handleSaveStore = async (
    e: React.FormEvent,
    sectorLabel = 'Loja e entrega',
  ) => {
    e.preventDefault();
    setSavingStore(true);
    setFeedback(null);
    const cleanedTiers = [...distanceFeeTiers]
      .filter((t) => Number(t.maxKm) > 0)
      .map((t) => ({
        ...t,
        maxKm: Number(t.maxKm),
        fee: Math.max(0, Number(t.fee) || 0),
        estimatedMinutes: Math.max(5, Number(t.estimatedMinutes) || 30),
      }))
      .sort((a, b) => a.maxKm - b.maxKm);

    const previousLoc = parseStoreLocation(store);
    const nextCity = city.trim();
    const nextState =
      storeState.trim().toUpperCase() || inferUfFromCityName(nextCity) || 'SP';
    const cityChanged =
      Boolean(nextCity) && !isSameCity(nextCity, previousLoc.city);

    let cleanedNeighborhoods: NeighborhoodFeeRule[] = neighborhoodFees
      .filter((n) => n.neighborhood.trim().length > 0)
      .map((n) => ({
        ...n,
        neighborhood: n.neighborhood.trim(),
        fee: Math.max(0, Number(n.fee) || 0),
        estimatedMinutes: Math.max(5, Number(n.estimatedMinutes) || 30),
      }));

    // When changing the store's city or when legacy SP seed data remains for a non-SP city,
    // automatically populate neighborhoods from the configured city
    const shouldAutoLoadCityNeighborhoods =
      Boolean(nextCity) &&
      (cityChanged ||
        (!isSameCity(nextCity, 'São Paulo') &&
          (cleanedNeighborhoods.length === 0 ||
            isLegacySaoPauloSeedNeighborhoods(cleanedNeighborhoods))));

    if (shouldAutoLoadCityNeighborhoods) {
      let cityList = cityNeighborhoods;
      if (cityList.length === 0 || cityChanged) {
        try {
          const params = new URLSearchParams({
            city: nextCity,
            uf: nextState,
          });
          const res = await fetch(`/api/maps/neighborhoods?${params.toString()}`);
          const data = (await res.json()) as {
            ok?: boolean;
            neighborhoods?: string[];
          };
          if (data?.ok && Array.isArray(data.neighborhoods) && data.neighborhoods.length > 0) {
            cityList = data.neighborhoods;
            setCityNeighborhoods(cityList);
          }
        } catch {
          cityList = getCuratedNeighborhoodsForCity(nextCity);
        }
      }
      if (cityList.length > 0) {
        cleanedNeighborhoods = buildNeighborhoodFeeRulesFromList(
          cityList.slice(0, 12),
          Math.max(0, Number(deliveryFee) || 7.5),
          Math.max(5, Number(estimatedMinutes) || 35),
        );
      }
    }

    const activeShifts: StoreHourShift[] = [{ open: shift1Open, close: shift1Close }];
    if (shift2Enabled && shift2Open && shift2Close) {
      activeShifts.push({ open: shift2Open, close: shift2Close });
    }

    try {
      await onUpdateStore({
        name: name.trim() || store.name,
        segment: segment.trim() || store.segment,
        description: description.trim() || store.description,
        openingHours: openingHours.trim(),
        autoScheduleEnabled,
        timezone: store.timezone || 'America/Sao_Paulo',
        openingSchedule: {
          days: scheduleDays,
          shifts: activeShifts,
        },
        phone: phone.trim(),
        address: address.trim(),
        cep: storeCep.trim() || undefined,
        neighborhood: neighborhood.trim(),
        city: nextCity,
        state: nextState,
        lat: storeLat,
        lng: storeLng,
        restrictDeliveryToCity,
        deliveryFee: Math.max(0, Number(deliveryFee) || 0),
        deliveryFeeMode,
        maxDeliveryKm: Math.max(1, Number(maxDeliveryKm) || 12),
        distanceFeeTiers: cleanedTiers,
        neighborhoodFees: cleanedNeighborhoods,
        freeDeliveryMin: Math.max(0, Number(freeDeliveryMin) || 0),
        estimatedMinutes: Math.max(5, Number(estimatedMinutes) || 30),
        paymentMethods: (() => {
          const cleaned = paymentMethods
            .map((pm) => ({
              ...pm,
              name: pm.name.trim() || PAYMENT_METHOD_KIND_LABEL[pm.kind] || pm.id,
              description: pm.description?.trim() || undefined,
              feePercent: Math.min(50, Math.max(0, Number(pm.feePercent) || 0)),
              feeFixed: Math.min(100, Math.max(0, Number(pm.feeFixed) || 0)),
            }))
            .filter((pm) => pm.id.trim().length > 0);
          if (cleaned.length > 0 && !cleaned.some((pm) => pm.enabled)) {
            cleaned[0] = { ...cleaned[0], enabled: true };
          }
          return cleaned;
        })(),
        acceptedPaymentMethods: paymentMethods
          .filter((pm) => pm.enabled)
          .map((pm) => pm.id),
        autoAcceptOrders,
        autoPrint80mm,
        autoPrintCopies,
        thermalPrintMode,
        thermalColumns,
        pixKeyType: pixKey.trim() ? pixKeyType : undefined,
        pixKey: pixKey.trim() || undefined,
        pixRecipientName: pixRecipientName.trim() || undefined,
        pixBankName: pixBankName.trim() || undefined,
        pixInstructions: pixInstructions.trim() || undefined,
        heroImage: heroImage.trim() || COVER_PRESETS[0].url,
        logoImage: logoImage.trim(),
      });
      setDistanceFeeTiers(cleanedTiers);
      setNeighborhoodFees(cleanedNeighborhoods);
      if (cityChanged) {
        setSimAddress('');
        setSimResult(null);
      }
      setFeedback({
        type: 'ok',
        message: cityChanged
          ? `Cidade atualizada para ${nextCity} (${nextState}) e ${cleanedNeighborhoods.length} bairros carregados automaticamente.`
          : `Configurações de "${sectorLabel}" salvas com sucesso.`,
      });
    } finally {
      setSavingStore(false);
    }
  };

  const syncScheduleText = (
    nextDays: number[],
    s1Open: string,
    s1Close: string,
    s2On: boolean,
    s2Open: string,
    s2Close: string,
  ) => {
    const shifts: StoreHourShift[] = [{ open: s1Open, close: s1Close }];
    if (s2On && s2Open && s2Close) {
      shifts.push({ open: s2Open, close: s2Close });
    }
    setOpeningHours(formatOpeningScheduleLabel(nextDays, shifts));
  };

  const handleCoverFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingCover(true);
    setFeedback(null);
    try {
      const dataUrl = await readAndCompressImage(file, {
        maxWidth: 1400,
        maxHeight: 700,
        quality: 0.84,
      });
      setHeroImage(dataUrl);
      setHeroImgFailed(false);
      await onUpdateStore({ heroImage: dataUrl });
      setFeedback({
        type: 'ok',
        message: 'Capa do Cardápio Online atualizada e publicada.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Não foi possível processar a imagem da capa.',
      });
    } finally {
      setUploadingCover(false);
    }
  };

  const handleLogoFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingLogo(true);
    setFeedback(null);
    try {
      const dataUrl = await readAndCompressImage(file, {
        maxWidth: 400,
        maxHeight: 400,
        quality: 0.88,
      });
      setLogoImage(dataUrl);
      setLogoImgFailed(false);
      await onUpdateStore({ logoImage: dataUrl });
      setFeedback({
        type: 'ok',
        message: 'Logo da empresa atualizado em todo o sistema.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Não foi possível processar a imagem do logo.',
      });
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleAddDistanceTier = () => {
    const lastMax = distanceFeeTiers.reduce(
      (max, t) => Math.max(max, Number(t.maxKm) || 0),
      0,
    );
    const lastFee =
      distanceFeeTiers.length > 0
        ? distanceFeeTiers[distanceFeeTiers.length - 1].fee
        : Number(deliveryFee) || 5;
    setDistanceFeeTiers((prev) => [
      ...prev,
      {
        id: `dist-${Date.now()}`,
        maxKm: lastMax + 3,
        fee: Number((lastFee + 3).toFixed(2)),
        estimatedMinutes: 40,
      },
    ]);
  };

  const handleAddNeighborhoodRule = () => {
    setNeighborhoodFees((prev) => [
      ...prev,
      {
        id: `nb-${Date.now()}`,
        neighborhood: '',
        fee: Number(deliveryFee) || 7.5,
        estimatedMinutes: Number(estimatedMinutes) || 35,
      },
    ]);
  };

  const handleAddCityNeighborhoodChip = (neighName: string) => {
    const clean = neighName.trim();
    if (!clean) return;
    const norm = normalizeLocationText(clean);
    setNeighborhoodFees((prev) => {
      if (prev.some((r) => normalizeLocationText(r.neighborhood) === norm)) {
        return prev;
      }
      return [
        ...prev,
        {
          id: `nb-${norm.replace(/\s+/g, '-')}-${Date.now()}`,
          neighborhood: clean,
          fee: Number(deliveryFee) || 7.5,
          estimatedMinutes: Number(estimatedMinutes) || 35,
        },
      ];
    });
  };

  const handleLoadCityNeighborhoodsIntoTable = (replaceAll: boolean) => {
    if (cityNeighborhoods.length === 0) return;
    const baseFee = Number(deliveryFee) || 7.5;
    const baseEta = Number(estimatedMinutes) || 35;
    if (replaceAll) {
      setNeighborhoodFees(
        buildNeighborhoodFeeRulesFromList(
          cityNeighborhoods.slice(0, 15),
          baseFee,
          baseEta,
        ),
      );
      return;
    }
    setNeighborhoodFees((prev) => {
      const existing = new Set(
        prev.map((item) => normalizeLocationText(item.neighborhood)),
      );
      const toAdd = cityNeighborhoods
        .filter((name) => !existing.has(normalizeLocationText(name)))
        .slice(0, 12);
      if (toAdd.length === 0) return prev;
      return [
        ...prev,
        ...buildNeighborhoodFeeRulesFromList(toAdd, baseFee, baseEta),
      ];
    });
  };

  const handleSimulateDistanceFee = async () => {
    if (!simAddress.trim()) return;
    setSimBusy(true);
    setSimResult(null);
    try {
      const originFull = [
        address.trim(),
        neighborhood.trim(),
        city.trim() ? `${city.trim()} - ${storeState || 'SP'}` : '',
        'Brasil',
      ]
        .filter(Boolean)
        .join(', ');
      const res = await fetch('/api/maps/distance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          originAddress: originFull,
          destinationAddress: simAddress.trim(),
          subtotal: 35,
          deliveryMode: 'entrega',
          storeOverride: {
            ...store,
            address: address.trim(),
            cep: storeCep.trim() || undefined,
            neighborhood: neighborhood.trim(),
            city: city.trim(),
            state: storeState.trim().toUpperCase(),
            lat: storeLat ?? undefined,
            lng: storeLng ?? undefined,
            restrictDeliveryToCity,
            deliveryFee: Math.max(0, Number(deliveryFee) || 0),
            deliveryFeeMode,
            maxDeliveryKm: Math.max(1, Number(maxDeliveryKm) || 12),
            distanceFeeTiers,
            neighborhoodFees,
            freeDeliveryMin: Math.max(0, Number(freeDeliveryMin) || 0),
            estimatedMinutes: Math.max(5, Number(estimatedMinutes) || 30),
          },
        }),
      });
      const data = await res.json();
      if (data?.ok) {
        setSimResult({
          distanceKm: data.distanceKm ?? null,
          deliveryFee: data.deliveryFee ?? 0,
          estimatedMinutes: data.routeDurationMinutes ?? data.estimatedMinutes ?? 35,
          matchedRuleLabel: data.matchedRuleLabel ?? '',
          outOfRange: Boolean(data.outOfRange),
          cityBlocked: Boolean(data.cityBlocked),
          cityBlockedReason: data.cityBlockedReason,
          usedGoogleRoutes: Boolean(data.usedGoogleRoutes),
          quotaExceeded: Boolean(data.quotaExceeded),
          apiError: data.apiError,
        });
      }
    } catch {
      // Ignore network errors
    } finally {
      setSimBusy(false);
    }
  };

  const handleSelectCoverPreset = async (url: string) => {
    setHeroImage(url);
    setHeroImgFailed(false);
    await onUpdateStore({ heroImage: url });
    setFeedback({
      type: 'ok',
      message: 'Capa do Cardápio Online alterada.',
    });
  };

  const portalUrls = resolveTenantPortalUrls({
    origin,
    tenantSlug: tenantContext?.slug ?? tenantSlug,
    customDomain: tenantContext?.customDomain,
    panelDomain: tenantContext?.panelDomain,
    platformBaseDomain: branding.baseDomain,
  });
  const {
    customerMenuUrl,
    courierPortalUrl,
    kitchenPortalUrl,
    staffPortalUrl,
  } = portalUrls;

  const customDomainAllowedByPlan =
    tenantContext === null ||
    tenantContext.slug === 'default' ||
    Boolean(tenantContext.limits?.customDomainEnabled);

  const handleSaveTenantDomains = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingDomains(true);
    setDomainFeedback(null);
    try {
      const res = await authFetch('/api/tenant/domain', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customDomain: customDomainInput.trim(),
          panelDomain: panelDomainInput.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        tenant?: TenantRuntimeContextInfo;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.tenant) {
        setDomainFeedback({
          type: 'error',
          message:
            data.error || 'Não foi possível salvar os domínios do restaurante.',
        });
        return;
      }
      onTenantContextUpdated?.(data.tenant);
      setCustomDomainInput(data.tenant.customDomain ?? '');
      setPanelDomainInput(data.tenant.panelDomain ?? '');
      setDomainFeedback({
        type: 'ok',
        message:
          data.tenant.customDomain || data.tenant.panelDomain
            ? 'Domínios próprios salvos! Os links abaixo já foram atualizados.'
            : 'Domínios próprios removidos. Links voltaram ao endereço padrão da plataforma.',
      });
    } catch {
      setDomainFeedback({
        type: 'error',
        message: 'Erro de conexão ao salvar os domínios.',
      });
    } finally {
      setSavingDomains(false);
    }
  };

  const handleCopyPortalLink = async (key: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLinkKey(key);
      setTimeout(() => {
        setCopiedLinkKey((prev) => (prev === key ? null : prev));
      }, 2400);
    } catch {
      // Fallback ignored in restricted frames
    }
  };

  const handleSaveEvolutionConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('update_config');
    setFeedback(null);
    try {
      const res = await authFetch('/api/evolution/instance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_config',
          instanceName,
          autoReplyEnabled,
          autoNotifyOnStatus,
          assistantName,
          tone,
          customInstructions,
          firstContactNoticeEnabled,
          firstContactNoticeMessage: firstContactNoticeMessage.trim(),
          allowAiOrderCreation,
          upsellEnabled,
          humanHandoffEnabled,
          typingPresenceEnabled,
          typingMinDelayMs,
          typingMaxDelayMs,
          antiBanPacingMs,
          disableLinkPreview,
          optOutEnabled,
          templates,
          postClosingReview: {
            enabled: postClosingEnabled,
            delayMinutesAfterClosing: postClosingDelayMin,
            googleReviewUrl: googleReviewUrl.trim(),
            messageWithGoogleLink: reviewMsgWithGoogle,
            messageWithoutGoogleLink: reviewMsgWithoutGoogle,
          },
          dailyMenuDispatch: {
            format: dailyMenuFormat,
            imageCaption: dailyMenuCaption,
          },
        }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        evolution?: EvolutionConfig;
        postClosingReviewStatus?: typeof postClosingStatus;
        error?: string;
      };
      if (data.ok && data.evolution) {
        onUpdateEvolution(data.evolution);
        if (data.postClosingReviewStatus) {
          setPostClosingStatus(data.postClosingReviewStatus);
        }
        setFeedback({
          type: 'ok',
          message: `Configurações da atendente ${assistantName || 'Brenda'}, WhatsApp e proteção anti-ban salvas.`,
        });
      } else {
        setFeedback({
          type: 'error',
          message: data.error || 'Não foi possível salvar as configurações.',
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleUploadDailyMenuImage = async (
    dayKey: string,
    file?: File | null,
  ) => {
    if (!file) return;
    setUploadingMenuDay(dayKey);
    setFeedback(null);
    try {
      const compressed = await readAndCompressImage(file, {
        maxWidth: 1080,
        maxHeight: 1440,
        quality: 0.78,
      });
      setDailyMenuImagesByDay((prev) => ({
        ...prev,
        [dayKey]: compressed,
      }));
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Não foi possível carregar a imagem do cardápio.',
      });
    } finally {
      setUploadingMenuDay(null);
    }
  };

  const handleSaveDailyMenuConfig = async () => {
    setBusyAction('save_daily_menu');
    setFeedback(null);
    try {
      const prevImages = evolution.dailyMenuDispatch?.imagesByDay ?? {};
      const changedDayKeys = DAILY_MENU_WEEKDAYS.map((d) => d.key).filter(
        (key) => (dailyMenuImagesByDay[key] ?? '') !== (prevImages[key] ?? ''),
      );

      let latestEvolution: EvolutionConfig | undefined;

      // 1) Save format & caption first (tiny payload)
      const metaRes = await authFetch('/api/evolution/instance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_config',
          dailyMenuDispatch: {
            format: dailyMenuFormat,
            imageCaption: dailyMenuCaption,
          },
        }),
      });
      const metaData = (await metaRes.json().catch(() => ({}))) as {
        ok?: boolean;
        evolution?: EvolutionConfig;
        error?: string;
      };
      if (!metaRes.ok || !metaData.ok) {
        setFeedback({
          type: 'error',
          message:
            metaData.error ||
            'Não foi possível salvar a configuração do cardápio diário.',
        });
        return;
      }
      latestEvolution = metaData.evolution;

      // 2) Send each added/updated/removed day image individually to stay well under proxy upload limits
      for (const dayKey of changedDayKeys) {
        const dayRes = await authFetch('/api/evolution/instance', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update_config',
            dailyMenuDispatch: {
              imagesByDay: {
                [dayKey]: dailyMenuImagesByDay[dayKey] ?? '',
              },
            },
          }),
        });
        const dayData = (await dayRes.json().catch(() => ({}))) as {
          ok?: boolean;
          evolution?: EvolutionConfig;
          error?: string;
        };
        if (!dayRes.ok || !dayData.ok) {
          setFeedback({
            type: 'error',
            message:
              dayData.error ||
              'Erro ao salvar uma das imagens do cardápio diário.',
          });
          return;
        }
        if (dayData.evolution) {
          latestEvolution = dayData.evolution;
        }
      }

      if (latestEvolution) {
        onUpdateEvolution(latestEvolution);
        const daysCount = Object.values(
          latestEvolution.dailyMenuDispatch?.imagesByDay ?? {},
        ).filter(Boolean).length;
        setFeedback({
          type: 'ok',
          message:
            dailyMenuFormat === 'imagem'
              ? `Cardápio diário salvo em modo Imagem (${daysCount}/7 dias com imagem cadastrada).`
              : 'Cardápio diário salvo em modo Texto automático.',
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleSavePostClosingReview = async (overrideEnabled?: boolean) => {
    const effectiveEnabled =
      typeof overrideEnabled === 'boolean'
        ? overrideEnabled
        : postClosingEnabled;
    setBusyAction('save_post_closing_review');
    setFeedback(null);
    try {
      const res = await authFetch('/api/evolution/instance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_config',
          postClosingReview: {
            enabled: effectiveEnabled,
            delayMinutesAfterClosing: postClosingDelayMin,
            googleReviewUrl: googleReviewUrl.trim(),
            messageWithGoogleLink: reviewMsgWithGoogle,
            messageWithoutGoogleLink: reviewMsgWithoutGoogle,
          },
        }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        evolution?: EvolutionConfig;
        postClosingReviewStatus?: typeof postClosingStatus;
        error?: string;
      };
      if (data.ok && data.evolution) {
        onUpdateEvolution(data.evolution);
        if (data.postClosingReviewStatus) {
          setPostClosingStatus(data.postClosingReviewStatus);
        }
        setFeedback({
          type: 'ok',
          message: effectiveEnabled
            ? `Avaliação pós-fechamento salva e ativada (${postClosingDelayMin} min após o fechamento).`
            : 'Configuração de avaliação pós-fechamento salva (disparo automático desativado).',
        });
      } else {
        if (typeof overrideEnabled === 'boolean') {
          setPostClosingEnabled(!effectiveEnabled);
        }
        setFeedback({
          type: 'error',
          message:
            data.error ||
            'Não foi possível salvar a configuração de avaliação pós-fechamento.',
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunPostClosingReviewsNow = async () => {
    setBusyAction('run_post_closing_reviews');
    setFeedback(null);
    try {
      const res = await authFetch('/api/evolution/instance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run_post_closing_reviews' }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        result?: {
          summary: string;
          sentCount: number;
          simulatedCount: number;
          errorCount: number;
        };
        evolution?: EvolutionConfig;
        postClosingReviewStatus?: typeof postClosingStatus;
        error?: string;
      };
      if (data.evolution) {
        onUpdateEvolution(data.evolution);
      }
      if (data.postClosingReviewStatus) {
        setPostClosingStatus(data.postClosingReviewStatus);
      }
      if (data.ok && data.result) {
        setFeedback({
          type: 'ok',
          message: data.result.summary,
        });
      } else {
        setFeedback({
          type: 'error',
          message:
            data.result?.summary ||
            data.error ||
            'Não foi possível disparar as mensagens de avaliação.',
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleInstanceAction = async (
    action: 'connect' | 'simulate_scan' | 'disconnect' | 'configure_webhook',
  ) => {
    setBusyAction(action);
    setFeedback(null);
    const resolvedWebhookUrl =
      webhookUrlInput.trim() ||
      (origin ? `${origin}/api/evolution/webhook${tenantWebhookSuffix}` : '');
    try {
      const res = await authFetch('/api/evolution/instance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          instanceName,
          webhookUrl: resolvedWebhookUrl || undefined,
        }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        qrBase64?: string | null;
        evolution?: EvolutionConfig;
        webhookUrl?: string;
        webhookRegistered?: boolean;
        warning?: string;
        error?: string;
      };
      if (!res.ok) {
        setFeedback({
          type: 'error',
          message: data.error || 'Erro ao executar ação na Evolution API.',
        });
      } else {
        if (data.qrBase64) setQrBase64(data.qrBase64);
        if (action === 'simulate_scan' || action === 'disconnect') {
          setQrBase64(null);
        }
        if (data.evolution) onUpdateEvolution(data.evolution);
        if (data.webhookUrl) {
          setWebhookUrlInput(data.webhookUrl);
        }
        if (action === 'connect' || action === 'configure_webhook') {
          refreshEvolutionInstanceStatus();
        }
        if (data.warning) {
          setFeedback({ type: 'error', message: data.warning });
        } else if (data.webhookUrl) {
          setFeedback({
            type: 'ok',
            message:
              action === 'connect'
                ? `WhatsApp conectado e webhook registrado em ${data.webhookUrl}`
                : `Webhook registrado em ${data.webhookUrl}`,
          });
        } else if (action === 'simulate_scan') {
          setFeedback({
            type: 'ok',
            message: 'Instância WhatsApp pareada e conectada.',
          });
        } else if (action === 'disconnect') {
          setFeedback({
            type: 'ok',
            message:
              'WhatsApp desconectado na Evolution API. Você já pode conectar outro número gerando um novo QR Code.',
          });
        }
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveOptOut = async (targetPhone: string) => {
    setBusyAction('remove_opt_out');
    setFeedback(null);
    try {
      const res = await authFetch('/api/evolution/instance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'remove_opt_out', phone: targetPhone }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        evolution?: EvolutionConfig;
      };
      if (data.ok && data.evolution) {
        onUpdateEvolution(data.evolution);
        setFeedback({
          type: 'ok',
          message: `Número ${targetPhone} liberado da lista de opt-out.`,
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveApiCredentials = async (
    e?: React.FormEvent,
    clearFlags?: {
      clearEvolutionKey?: boolean;
      clearOpenAiKey?: boolean;
      clearGoogleMapsKey?: boolean;
    },
  ) => {
    e?.preventDefault();
    setBusyAction('save_api_credentials');
    setFeedback(null);
    try {
      const res = await authFetch('/api/evolution/instance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_api_credentials',
          evolutionApiUrl: evolutionApiUrlInput,
          evolutionApiKey: evolutionApiKeyInput,
          openAiApiKey: openAiApiKeyInput,
          openAiModel: openAiModelInput,
          googleMapsApiKey: googleMapsApiKeyInput,
          clearEvolutionKey: clearFlags?.clearEvolutionKey,
          clearOpenAiKey: clearFlags?.clearOpenAiKey,
          clearGoogleMapsKey: clearFlags?.clearGoogleMapsKey,
        }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        envStatus?: typeof envStatus;
        error?: string;
      };
      if (data.ok && data.envStatus) {
        setEnvStatus(data.envStatus);
        setEvolutionApiKeyInput('');
        setOpenAiApiKeyInput('');
        setGoogleMapsApiKeyInput('');
        setFeedback({
          type: 'ok',
          message: 'Credenciais salvas com segurança no servidor do painel.',
        });
      } else {
        setFeedback({
          type: 'error',
          message: data.error || 'Erro ao salvar credenciais.',
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestApiConnection = async (
    target: 'test_openai' | 'test_evolution',
  ) => {
    setBusyAction(target);
    setFeedback(null);
    try {
      const res = await authFetch('/api/evolution/instance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: target }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        message?: string;
        error?: string;
      };
      setFeedback({
        type: data.ok ? 'ok' : 'error',
        message: data.ok
          ? data.message || 'Conexão validada.'
          : data.error || 'Falha ao validar conexão.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const statusText =
    evolution.connectionStatus === 'conectado'
      ? 'WhatsApp Conectado'
      : evolution.connectionStatus === 'aguardando_qr'
        ? 'Aguardando QR Code'
        : evolution.connectionStatus === 'simulador'
          ? 'Simulador Local Ativo'
          : 'Desconectado';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
            Configurações do Sistema
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Configure cada setor separadamente: dados da loja, horários, taxas de entrega, identidade visual, links, atendente IA e APIs.
          </p>
        </div>

        {onOpenChatInbox && (
          <button
            type="button"
            onClick={onOpenChatInbox}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <MessageSquare className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" aria-hidden="true" />
            <span>Ir para Atendimento WhatsApp</span>
          </button>
        )}
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-medium ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-900 dark:text-red-200'
          }`}
        >
          {feedback.message}
        </div>
      )}

      {/* Unified Settings Layout: Grouped Left Rail + Active Sector Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Settings Navigation Rail */}
        <aside className="lg:col-span-3 bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-2 flex lg:flex-col gap-1 lg:gap-3 overflow-x-auto">
          {SETTINGS_TAB_GROUPS.map((group) => ({
            ...group,
            tabs: group.tabs.filter(
              (tab) => tab.id !== 'dados' || Boolean(onResetWorkspace),
            ),
          }))
            .filter((group) => group.tabs.length > 0)
            .map((group, groupIdx) => (
            <div
              key={group.groupLabel}
              className={`flex lg:flex-col gap-1 shrink-0 lg:w-full ${
                groupIdx > 0
                  ? 'lg:pt-3 lg:border-t lg:border-slate-100 dark:lg:border-slate-800'
                  : ''
              }`}
            >
              <p className="hidden lg:block px-3 pt-1 pb-0.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                {group.groupLabel}
              </p>
              {group.tabs.map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`flex items-start gap-3 px-3.5 py-2.5 rounded-lg text-left transition-colors shrink-0 lg:w-full ${
                      active
                        ? 'bg-brand-50 text-brand-900 dark:bg-brand-950/50 dark:text-brand-100'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 mt-0.5 shrink-0 ${
                        active ? 'text-brand-600 dark:text-brand-400' : ''
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-bold whitespace-nowrap">{tab.label}</p>
                      <p className="hidden lg:block mt-0.5 text-[11px] opacity-80 leading-snug">
                        {tab.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          ))}
        </aside>

        {/* Active Configuration Content */}
        <div className="lg:col-span-9 space-y-6">
          {/* SECTOR 1: DADOS DA LOJA */}
          {activeTab === 'loja' && (
            <section className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Dados Gerais da Loja
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Identificação, endereço de retirada e status operacional exibidos no Cardápio Online e pela {assistantName || 'Brenda'}.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={onToggleStoreOpen}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                    store.isOpen
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                      : 'bg-red-50 text-red-800 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800'
                  }`}
                >
                  {store.isOpen ? 'Operação Liberada' : 'Pausa Manual Ativa'}
                </button>
              </div>

              <form
                onSubmit={(e) => handleSaveStore(e, 'Dados da Loja')}
                className="p-6 space-y-5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="cfg-store-name"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Nome do Estabelecimento
                    </label>
                    <input
                      id="cfg-store-name"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cfg-store-segment"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Especialidade / Segmento
                    </label>
                    <input
                      id="cfg-store-segment"
                      value={segment}
                      onChange={(e) => setSegment(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="cfg-store-desc"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Descrição Curta da Vitrine
                  </label>
                  <textarea
                    id="cfg-store-desc"
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>

                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div>
                      <label
                        htmlFor="cfg-store-phone"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        WhatsApp de Contato
                      </label>
                      <input
                        id="cfg-store-phone"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="cfg-store-cep"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        CEP da Cozinha (opcional)
                      </label>
                      <input
                        id="cfg-store-cep"
                        value={storeCep}
                        onChange={(e) => setStoreCep(e.target.value)}
                        placeholder="Ex.: 12951-000"
                        className="w-full px-3 py-2 text-sm font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="cfg-store-address"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Endereço da Cozinha (Retirada)
                      </label>
                      <input
                        id="cfg-store-address"
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        placeholder="Rua e número"
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="cfg-store-neighborhood"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Bairro da Cozinha
                      </label>
                      <input
                        id="cfg-store-neighborhood"
                        list="cfg-store-neighborhood-list"
                        value={neighborhood}
                        onChange={(e) => setNeighborhood(e.target.value)}
                        placeholder="Ex.: Centro"
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                      {cityNeighborhoods.length > 0 && (
                        <datalist id="cfg-store-neighborhood-list">
                          {cityNeighborhoods.map((nb) => (
                            <option key={nb} value={nb} />
                          ))}
                        </datalist>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-end">
                    <div className="sm:col-span-3">
                      <label
                        htmlFor="cfg-store-state"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Estado (UF)
                      </label>
                      <select
                        id="cfg-store-state"
                        value={storeState}
                        onChange={(e) => setStoreState(e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      >
                        {BRAZIL_UFS.map((item) => (
                          <option key={item.uf} value={item.uf}>
                            {item.uf} — {item.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-5">
                      <label
                        htmlFor="cfg-store-city"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Cidade de Operação (Área de Entrega)
                      </label>
                      <input
                        id="cfg-store-city"
                        list="cfg-brazil-cities-list"
                        value={city}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          setCity(nextVal);
                          const inferred = inferUfFromCityName(nextVal);
                          if (inferred) setStoreState(inferred);
                        }}
                        placeholder="Ex.: Atibaia"
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                      {ufCities.length > 0 && (
                        <datalist id="cfg-brazil-cities-list">
                          {ufCities.map((cityName) => (
                            <option key={cityName} value={cityName} />
                          ))}
                        </datalist>
                      )}
                    </div>
                    <div className="sm:col-span-4">
                      <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={restrictDeliveryToCity}
                          onChange={(e) =>
                            setRestrictDeliveryToCity(e.target.checked)
                          }
                          className="mt-0.5 accent-brand-600 w-4 h-4 shrink-0"
                        />
                        <span className="text-[11px] leading-snug text-slate-700 dark:text-slate-300">
                          <strong className="block text-slate-900 dark:text-white">
                            Entregar somente nesta cidade
                          </strong>
                          Bloqueia cidades vizinhas e carrega os bairros da cidade no frete.
                        </span>
                      </label>
                    </div>
                  </div>
                  <StoreLocationPickerMap
                    address={address}
                    neighborhood={neighborhood}
                    city={city}
                    stateUf={storeState}
                    cep={storeCep}
                    lat={storeLat}
                    lng={storeLng}
                    onChangeCoords={(nextLat, nextLng) => {
                      setStoreLat(nextLat);
                      setStoreLng(nextLng);
                    }}
                  />
                </div>

                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Printer className="w-4 h-4 text-brand-600 dark:text-brand-400" aria-hidden="true" />
                      <span>Aceite Automático e Impressora Térmica 80mm</span>
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Automatize o recebimento de pedidos do Cardápio Online e do WhatsApp e imprima a comanda direto na impressora térmica 80mm.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label
                      className={`flex items-start justify-between gap-3 p-3.5 rounded-lg border transition-colors cursor-pointer ${
                        autoAcceptOrders
                          ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-700'
                          : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="space-y-0.5">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          Aceitar pedidos automaticamente
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Novos pedidos entram direto em <strong>Em Preparo</strong> na cozinha e enviam aviso de preparo ao cliente sem aprovação manual.
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={autoAcceptOrders}
                        onChange={(e) => setAutoAcceptOrders(e.target.checked)}
                        className="accent-emerald-600 w-4 h-4 shrink-0 mt-0.5"
                      />
                    </label>

                    <label
                      className={`flex items-start justify-between gap-3 p-3.5 rounded-lg border transition-colors cursor-pointer ${
                        autoPrint80mm
                          ? 'bg-brand-50/70 dark:bg-brand-950/30 border-brand-300 dark:border-brand-700'
                          : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="space-y-0.5">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          Imprimir automaticamente em 80mm
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Dispara a impressão da comanda térmica 80mm (com QR Code da cozinha) assim que cada novo pedido chegar com o painel ou tela da cozinha aberto.
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={autoPrint80mm}
                        onChange={(e) => setAutoPrint80mm(e.target.checked)}
                        className="accent-brand-600 w-4 h-4 shrink-0 mt-0.5"
                      />
                    </label>
                  </div>

                  <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="flex items-center gap-2">
                          <label
                            htmlFor="cfg-print-copies"
                            className="text-xs font-medium text-slate-700 dark:text-slate-300"
                          >
                            Vias:
                          </label>
                          <select
                            id="cfg-print-copies"
                            value={autoPrintCopies}
                            onChange={(e) =>
                              setAutoPrintCopies(
                                Math.min(3, Math.max(1, Number(e.target.value) || 1)),
                              )
                            }
                            className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                          >
                            <option value={1}>1 via (Cozinha / Balcão)</option>
                            <option value={2}>2 vias (Cozinha + Entrega/Balcão)</option>
                            <option value={3}>3 vias</option>
                          </select>
                        </div>

                        <div className="flex items-center gap-2">
                          <label
                            htmlFor="cfg-print-mode"
                            className="text-xs font-medium text-slate-700 dark:text-slate-300"
                          >
                            Driver / Modo:
                          </label>
                          <select
                            id="cfg-print-mode"
                            value={thermalPrintMode}
                            onChange={(e) =>
                              setThermalPrintMode(
                                e.target.value === 'texto_puro'
                                  ? 'texto_puro'
                                  : 'grafico',
                              )
                            }
                            className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                          >
                            <option value="grafico">
                              Gráfico 80mm (com QR Code — driver POS-80 / fabricante)
                            </option>
                            <option value="texto_puro">
                              Somente Texto (Generic / Text Only — alinhado por colunas)
                            </option>
                          </select>
                        </div>

                        {thermalPrintMode === 'texto_puro' && (
                          <div className="flex items-center gap-2">
                            <label
                              htmlFor="cfg-print-cols"
                              className="text-xs font-medium text-slate-700 dark:text-slate-300"
                            >
                              Largura:
                            </label>
                            <select
                              id="cfg-print-cols"
                              value={thermalColumns}
                              onChange={(e) =>
                                setThermalColumns(Number(e.target.value) || 48)
                              }
                              className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                            >
                              <option value={48}>48 colunas (80mm padrão)</option>
                              <option value={42}>42 colunas (80mm compacto)</option>
                              <option value={32}>32 colunas (58mm)</option>
                            </select>
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={testingPrint}
                        onClick={async () => {
                          setTestingPrint(true);
                          try {
                            await printTestThermal80mm(
                              {
                                ...store,
                                name: name.trim() || store.name,
                                phone: phone.trim() || store.phone,
                                address: address.trim() || store.address,
                                neighborhood: neighborhood.trim() || store.neighborhood,
                                autoAcceptOrders,
                                autoPrint80mm,
                                autoPrintCopies,
                                thermalPrintMode,
                                thermalColumns,
                              },
                              autoPrintCopies,
                            );
                          } finally {
                            setTestingPrint(false);
                          }
                        }}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg disabled:opacity-60 whitespace-nowrap"
                      >
                        <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {testingPrint ? 'Preparando...' : 'Testar Impressora 80mm'}
                        </span>
                      </button>
                    </div>

                    {thermalPrintMode === 'texto_puro' ? (
                      <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 rounded-lg px-3 py-2 leading-relaxed">
                        <strong>Modo Somente Texto (Generic / Text Only):</strong> formata cada linha com espaços fixos, divisórias e sem acentos problemáticos para o texto nunca sair colado. Como esse driver do Windows descarta imagens, o <strong>QR Code visual não pode ser impresso</strong> nesse modo (sai apenas o código da comanda em texto). Para imprimir com QR Code, instale o driver gráfico da sua impressora (POS-80, Elgin, Bematech, Epson, Tanca, etc.) e mude o modo acima para <strong>Gráfico 80mm</strong>.
                      </p>
                    ) : (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        Se sua impressora estiver instalada no Windows como <strong>Generic / Text Only</strong>, mude o modo acima para <strong>Somente Texto</strong> (ou instale o driver gráfico do fabricante para habilitar o QR Code).
                      </p>
                    )}
                  </div>

                  {autoPrint80mm && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      Dica para impressão 100% silenciosa (sem abrir a janela de confirmação): defina sua impressora térmica 80mm como padrão no Windows/Mac e adicione{' '}
                      <code className="px-1 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 font-mono-tabular text-[10px]">
                        --kiosk-printing
                      </code>{' '}
                      no atalho do Microsoft Edge ou Google Chrome usado no caixa/cozinha (e feche todas as janelas antes de reabrir pelo atalho).
                    </p>
                  )}
                </div>

                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <CreditCard className="w-4 h-4 text-brand-600 dark:text-brand-400" aria-hidden="true" />
                        <span>Formas de Pagamento e Taxas</span>
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Cadastre os meios aceitos (Pix, Débito, Crédito, VR/Alelo, Dinheiro) com taxa percentual (%) ou fixa (R$). As opções ativas aparecem no Cardápio Online, no Pedido Manual, na {assistantName || 'Brenda'} (WhatsApp) e nos Relatórios Financeiros (Bruto × Taxas × Líquido).
                      </p>
                    </div>
                  </div>

                  {/* Quick Presets */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
                      Atalhos rápidos:
                    </span>
                    {(
                      [
                        {
                          name: 'Cartão Débito',
                          kind: 'cartao_debito' as PaymentMethodKind,
                          feePercent: 1.99,
                          feeFixed: 0,
                          description: 'Maquininha no débito',
                        },
                        {
                          name: 'Cartão Crédito',
                          kind: 'cartao_credito' as PaymentMethodKind,
                          feePercent: 3.49,
                          feeFixed: 0,
                          description: 'Maquininha no crédito à vista',
                        },
                        {
                          name: 'Vale-Refeição (VR / Sodexo)',
                          kind: 'vale_refeicao' as PaymentMethodKind,
                          feePercent: 6.5,
                          feeFixed: 0,
                          description: 'Voucher refeição na maquininha',
                        },
                        {
                          name: 'Alelo / Ticket Restaurante',
                          kind: 'vale_refeicao' as PaymentMethodKind,
                          feePercent: 6.5,
                          feeFixed: 0,
                          description: 'Cartão benefício refeição',
                        },
                        {
                          name: 'Link de Pagamento',
                          kind: 'online' as PaymentMethodKind,
                          feePercent: 3.99,
                          feeFixed: 0,
                          description: 'Link enviado pelo WhatsApp',
                        },
                      ] as const
                    ).map((preset) => {
                      const alreadyAdded = paymentMethods.some(
                        (pm) =>
                          pm.name.trim().toLowerCase() ===
                          preset.name.toLowerCase(),
                      );
                      return (
                        <button
                          key={preset.name}
                          type="button"
                          disabled={alreadyAdded}
                          onClick={() => {
                            const baseSlug = preset.name
                              .normalize('NFD')
                              .replace(/[\u0300-\u036f]/g, '')
                              .toLowerCase()
                              .replace(/[^a-z0-9]+/g, '_')
                              .replace(/^_+|_+$/g, '')
                              .slice(0, 32);
                            let id = baseSlug || `pm_${Date.now()}`;
                            let n = 2;
                            while (paymentMethods.some((pm) => pm.id === id)) {
                              id = `${baseSlug}_${n++}`;
                            }
                            setPaymentMethods((prev) => [
                              ...prev,
                              {
                                id,
                                name: preset.name,
                                kind: preset.kind,
                                enabled: true,
                                feePercent: preset.feePercent,
                                feeFixed: preset.feeFixed,
                                passFeeToCustomer: false,
                                autoMarkPaid: preset.kind === 'online',
                                description: preset.description,
                              },
                            ]);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                        >
                          <Plus className="w-3 h-3" aria-hidden="true" />
                          <span>
                            {preset.name} ({preset.feePercent.toFixed(2).replace('.', ',')}%)
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Configured Payment Methods List */}
                  <div className="space-y-2.5">
                    {paymentMethods.map((pm) => {
                      const enabledCount = paymentMethods.filter((m) => m.enabled).length;
                      const isOnlyEnabled = pm.enabled && enabledCount <= 1;
                      const canDelete = paymentMethods.length > 1 && !isOnlyEnabled;
                      const feeTag = formatPaymentFeeTag(pm);
                      const sampleCalc =
                        pm.feePercent > 0 || pm.feeFixed > 0
                          ? computePaymentFee(100, pm)
                          : null;

                      const updatePm = (patch: Partial<PaymentMethodConfig>) => {
                        setPaymentMethods((prev) =>
                          prev.map((entry) =>
                            entry.id === pm.id ? { ...entry, ...patch } : entry,
                          ),
                        );
                      };

                      return (
                        <div
                          key={pm.id}
                          className={`p-3.5 rounded-xl border space-y-3 transition-colors ${
                            pm.enabled
                              ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                              : 'bg-slate-50/70 dark:bg-slate-950/60 border-slate-200/70 dark:border-slate-800/70 opacity-75'
                          }`}
                        >
                          <div className="flex flex-wrap items-center gap-2.5">
                            <label className="inline-flex items-center gap-2 cursor-pointer shrink-0">
                              <input
                                type="checkbox"
                                checked={pm.enabled}
                                disabled={isOnlyEnabled}
                                onChange={(e) => updatePm({ enabled: e.target.checked })}
                                aria-label={`Ativar ${pm.name}`}
                                className="accent-brand-600 w-4 h-4 shrink-0"
                              />
                              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                                {pm.enabled ? 'Ativo' : 'Inativo'}
                              </span>
                            </label>

                            <input
                              type="text"
                              value={pm.name}
                              maxLength={60}
                              onChange={(e) => updatePm({ name: e.target.value })}
                              placeholder="Nome da forma de pagamento"
                              aria-label="Nome da forma de pagamento"
                              className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white"
                            />

                            <select
                              value={pm.kind}
                              onChange={(e) =>
                                updatePm({ kind: e.target.value as PaymentMethodKind })
                              }
                              aria-label="Categoria da forma de pagamento"
                              className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-700 dark:text-slate-300"
                            >
                              {VALID_PAYMENT_METHOD_KINDS.map((k) => (
                                <option key={k} value={k}>
                                  {PAYMENT_METHOD_KIND_LABEL[k]}
                                </option>
                              ))}
                            </select>

                            {feeTag && (
                              <span className="px-2 py-0.5 text-[11px] font-mono-tabular font-semibold rounded bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70 whitespace-nowrap">
                                Taxa {feeTag}
                              </span>
                            )}

                            <button
                              type="button"
                              disabled={!canDelete}
                              title={
                                !canDelete
                                  ? 'Mantenha ao menos uma forma de pagamento ativa'
                                  : `Remover ${pm.name}`
                              }
                              onClick={() =>
                                setPaymentMethods((prev) =>
                                  prev.filter((entry) => entry.id !== pm.id),
                                )
                              }
                              className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-30 disabled:cursor-not-allowed rounded-lg transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                            <div className="sm:col-span-3">
                              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                Taxa (%)
                              </label>
                              <input
                                type="number"
                                min="0"
                                max="50"
                                step="0.01"
                                value={pm.feePercent === 0 ? '' : pm.feePercent}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  updatePm({
                                    feePercent:
                                      raw === ''
                                        ? 0
                                        : Math.min(50, Math.max(0, Number(raw) || 0)),
                                  });
                                }}
                                placeholder="0,00"
                                className="w-full px-2.5 py-1.5 text-xs font-mono-tabular bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                              />
                            </div>
                            <div className="sm:col-span-3">
                              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                Taxa Fixa (R$)
                              </label>
                              <input
                                type="number"
                                min="0"
                                max="100"
                                step="0.01"
                                value={pm.feeFixed === 0 ? '' : pm.feeFixed}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  updatePm({
                                    feeFixed:
                                      raw === ''
                                        ? 0
                                        : Math.min(100, Math.max(0, Number(raw) || 0)),
                                  });
                                }}
                                placeholder="0,00"
                                className="w-full px-2.5 py-1.5 text-xs font-mono-tabular bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                              />
                            </div>
                            <div className="sm:col-span-6">
                              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                Descrição curta (opcional)
                              </label>
                              <input
                                type="text"
                                maxLength={140}
                                value={pm.description ?? ''}
                                onChange={(e) =>
                                  updatePm({ description: e.target.value })
                                }
                                placeholder="Ex.: Maquininha crédito/débito com o entregador"
                                className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800/80">
                            <div className="flex flex-wrap items-center gap-4">
                              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(pm.passFeeToCustomer)}
                                  onChange={(e) =>
                                    updatePm({ passFeeToCustomer: e.target.checked })
                                  }
                                  className="accent-brand-600 w-3.5 h-3.5 shrink-0"
                                />
                                <span>Repassar taxa ao cliente</span>
                              </label>
                              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(pm.autoMarkPaid)}
                                  onChange={(e) =>
                                    updatePm({ autoMarkPaid: e.target.checked })
                                  }
                                  className="accent-brand-600 w-3.5 h-3.5 shrink-0"
                                />
                                <span>Marcar como Pago auto.</span>
                              </label>
                            </div>

                            {sampleCalc && (
                              <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                                {sampleCalc.passedToCustomer
                                  ? `Ex. R$ 100,00 → cliente paga ${formatCurrencyBRL(100 + sampleCalc.customerSurcharge)} (taxa +${formatCurrencyBRL(sampleCalc.feeAmount)})`
                                  : `Ex. R$ 100,00 → taxa -${formatCurrencyBRL(sampleCalc.feeAmount)} · líquido ${formatCurrencyBRL(sampleCalc.netTotal)}`}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Add New Payment Method Form */}
                  <div className="p-3.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 space-y-3">
                    <p className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                      <Plus className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" aria-hidden="true" />
                      <span>Cadastrar Nova Forma de Pagamento</span>
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                      <div className="sm:col-span-4">
                        <label
                          htmlFor="new-pm-name"
                          className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Nome (ex.: Alelo Refeição)
                        </label>
                        <input
                          id="new-pm-name"
                          type="text"
                          maxLength={60}
                          value={newPmName}
                          onChange={(e) => setNewPmName(e.target.value)}
                          placeholder="Ex.: Cartão Crédito 2x"
                          className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label
                          htmlFor="new-pm-kind"
                          className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Tipo
                        </label>
                        <select
                          id="new-pm-kind"
                          value={newPmKind}
                          onChange={(e) =>
                            setNewPmKind(e.target.value as PaymentMethodKind)
                          }
                          className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                        >
                          {VALID_PAYMENT_METHOD_KINDS.map((k) => (
                            <option key={k} value={k}>
                              {PAYMENT_METHOD_KIND_LABEL[k]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label
                          htmlFor="new-pm-pct"
                          className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Taxa (%)
                        </label>
                        <input
                          id="new-pm-pct"
                          type="number"
                          min="0"
                          max="50"
                          step="0.01"
                          value={newPmFeePercent}
                          onChange={(e) => setNewPmFeePercent(e.target.value)}
                          placeholder="3,49"
                          className="w-full px-2.5 py-1.5 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label
                          htmlFor="new-pm-fixed"
                          className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Taxa Fixa (R$)
                        </label>
                        <input
                          id="new-pm-fixed"
                          type="number"
                          min="0"
                          max="100"
                          step="0.01"
                          value={newPmFeeFixed}
                          onChange={(e) => setNewPmFeeFixed(e.target.value)}
                          placeholder="0,00"
                          className="w-full px-2.5 py-1.5 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                      <div className="sm:col-span-5">
                        <label
                          htmlFor="new-pm-desc"
                          className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Descrição (opcional)
                        </label>
                        <input
                          id="new-pm-desc"
                          type="text"
                          maxLength={140}
                          value={newPmDesc}
                          onChange={(e) => setNewPmDesc(e.target.value)}
                          placeholder="Ex.: Taxa da maquininha Stone"
                          className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                        />
                      </div>
                      <div className="sm:col-span-4 flex flex-wrap items-center gap-3 pb-1.5">
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={newPmPassFee}
                            onChange={(e) => setNewPmPassFee(e.target.checked)}
                            className="accent-brand-600 w-3.5 h-3.5 shrink-0"
                          />
                          <span>Repassar taxa</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={newPmAutoPaid}
                            onChange={(e) => setNewPmAutoPaid(e.target.checked)}
                            className="accent-brand-600 w-3.5 h-3.5 shrink-0"
                          />
                          <span>Pago auto.</span>
                        </label>
                      </div>
                      <div className="sm:col-span-3">
                        <button
                          type="button"
                          disabled={!newPmName.trim() || paymentMethods.length >= 30}
                          onClick={() => {
                            const cleanName = newPmName.trim();
                            if (!cleanName) return;
                            const baseSlug = cleanName
                              .normalize('NFD')
                              .replace(/[\u0300-\u036f]/g, '')
                              .toLowerCase()
                              .replace(/[^a-z0-9]+/g, '_')
                              .replace(/^_+|_+$/g, '')
                              .slice(0, 32);
                            let id = baseSlug || `pm_${Date.now()}`;
                            let n = 2;
                            while (paymentMethods.some((pm) => pm.id === id)) {
                              id = `${baseSlug}_${n++}`;
                            }
                            setPaymentMethods((prev) => [
                              ...prev,
                              {
                                id,
                                name: cleanName,
                                kind: newPmKind,
                                enabled: true,
                                feePercent: Math.min(
                                  50,
                                  Math.max(0, Number(newPmFeePercent) || 0),
                                ),
                                feeFixed: Math.min(
                                  100,
                                  Math.max(0, Number(newPmFeeFixed) || 0),
                                ),
                                passFeeToCustomer: newPmPassFee,
                                autoMarkPaid: newPmAutoPaid,
                                description: newPmDesc.trim() || undefined,
                              },
                            ]);
                            setNewPmName('');
                            setNewPmFeePercent('');
                            setNewPmFeeFixed('');
                            setNewPmDesc('');
                            setNewPmPassFee(false);
                            setNewPmAutoPaid(false);
                          }}
                          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 rounded-lg disabled:opacity-45 whitespace-nowrap"
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Adicionar</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Pagamento via Pix
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Quando o cliente pedir para pagar no Pix pelo WhatsApp ou no Cardápio Online, a {assistantName || 'Brenda'} enviará automaticamente os dados abaixo.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                    <div className="sm:col-span-3">
                      <label
                        htmlFor="cfg-pix-type"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Tipo de Chave
                      </label>
                      <select
                        id="cfg-pix-type"
                        value={pixKeyType}
                        onChange={(e) =>
                          setPixKeyType(
                            e.target.value as
                              | 'cnpj'
                              | 'cpf'
                              | 'telefone'
                              | 'email'
                              | 'aleatoria',
                          )
                        }
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      >
                        <option value="cnpj">CNPJ</option>
                        <option value="cpf">CPF</option>
                        <option value="telefone">Telefone</option>
                        <option value="email">E-mail</option>
                        <option value="aleatoria">Chave Aleatória</option>
                      </select>
                    </div>
                    <div className="sm:col-span-5">
                      <label
                        htmlFor="cfg-pix-key"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Chave Pix da Loja
                      </label>
                      <input
                        id="cfg-pix-key"
                        value={pixKey}
                        onChange={(e) => setPixKey(e.target.value)}
                        placeholder="Ex.: 12.345.678/0001-90 ou pix@bellabistro.com.br"
                        maxLength={140}
                        className="w-full px-3 py-2 text-sm font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label
                        htmlFor="cfg-pix-recipient"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Favorecido / Titular
                      </label>
                      <input
                        id="cfg-pix-recipient"
                        value={pixRecipientName}
                        onChange={(e) => setPixRecipientName(e.target.value)}
                        placeholder={name || 'Nome na conta Pix'}
                        maxLength={100}
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                    <div className="sm:col-span-4">
                      <label
                        htmlFor="cfg-pix-bank"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Banco / Instituição (opcional)
                      </label>
                      <input
                        id="cfg-pix-bank"
                        value={pixBankName}
                        onChange={(e) => setPixBankName(e.target.value)}
                        placeholder="Ex.: Nubank, Inter, Itaú"
                        maxLength={80}
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                    </div>
                    <div className="sm:col-span-8">
                      <label
                        htmlFor="cfg-pix-instructions"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Instrução enviada ao cliente (opcional)
                      </label>
                      <input
                        id="cfg-pix-instructions"
                        value={pixInstructions}
                        onChange={(e) => setPixInstructions(e.target.value)}
                        placeholder="Ex.: Assim que efetuar o pagamento, envie o comprovante por aqui!"
                        maxLength={240}
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                    </div>
                  </div>

                  {pixKey.trim() && (
                    <div className="p-3 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/60 text-xs text-slate-700 dark:text-slate-300 space-y-1">
                      <p className="font-semibold text-emerald-800 dark:text-emerald-300">
                        Prévia da resposta no WhatsApp:
                      </p>
                      <p className="whitespace-pre-line leading-relaxed">
                        {`• Chave Pix (${
                          pixKeyType === 'cnpj'
                            ? 'CNPJ'
                            : pixKeyType === 'cpf'
                              ? 'CPF'
                              : pixKeyType === 'telefone'
                                ? 'Telefone'
                                : pixKeyType === 'email'
                                  ? 'E-mail'
                                  : 'Chave Aleatória'
                        }): ${pixKey.trim()}\n• Favorecido: ${pixRecipientName.trim() || name || store.name}${
                          pixBankName.trim() ? `\n• Banco: ${pixBankName.trim()}` : ''
                        }\n${
                          pixInstructions.trim() ||
                          'Assim que efetuar o pagamento, envie o comprovante por aqui!'
                        }`}
                      </p>
                    </div>
                  )}
                </div>

                <div className="pt-2 flex justify-end">
                  <button
                    type="submit"
                    disabled={savingStore}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg disabled:opacity-60 whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{savingStore ? 'Salvando...' : 'Salvar Dados da Loja'}</span>
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* SECTOR 2: HORÁRIOS DE FUNCIONAMENTO */}
          {activeTab === 'horarios' && (
            <section className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Horários e Turnos de Funcionamento
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Controle automático de abertura e fechamento no fuso de Brasília, dias de atendimento e texto exibido aos clientes.
                </p>
              </div>

              <form
                onSubmit={(e) => handleSaveStore(e, 'Horários')}
                className="p-6 space-y-5"
              >
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-4">
                  {(() => {
                    const previewShifts: StoreHourShift[] = [
                      { open: shift1Open, close: shift1Close },
                    ];
                    if (shift2Enabled && shift2Open && shift2Close) {
                      previewShifts.push({ open: shift2Open, close: shift2Close });
                    }
                    const livePreview = getStoreAvailability({
                      isOpen: store.isOpen,
                      openingHours,
                      autoScheduleEnabled,
                      timezone: store.timezone || 'America/Sao_Paulo',
                      openingSchedule: {
                        days: scheduleDays,
                        shifts: previewShifts,
                      },
                    });
                    return (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" aria-hidden="true" />
                            <span>Horário de Funcionamento Automático</span>
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            Agora são <strong className="font-mono-tabular">{livePreview.currentTimeLabel}</strong> (Brasília) · Status no cardápio:{' '}
                            <strong
                              className={
                                livePreview.isOpen
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-red-700 dark:text-red-400'
                              }
                            >
                              {livePreview.statusLabel}
                            </strong>
                          </p>
                        </div>

                        <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer shrink-0">
                          <input
                            type="checkbox"
                            checked={autoScheduleEnabled}
                            onChange={(e) => setAutoScheduleEnabled(e.target.checked)}
                            className="accent-brand-600 w-4 h-4"
                          />
                          <span>Fechar fora do horário</span>
                        </label>
                      </div>
                    );
                  })()}

                  <div>
                    <p className="text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      Dias de atendimento
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {WEEKDAY_OPTIONS.map((opt) => {
                        const active = scheduleDays.includes(opt.day);
                        return (
                          <button
                            key={opt.day}
                            type="button"
                            onClick={() => {
                              const nextDays = active
                                ? scheduleDays.filter((d) => d !== opt.day)
                                : [...scheduleDays, opt.day].sort((a, b) => a - b);
                              setScheduleDays(nextDays);
                              syncScheduleText(
                                nextDays,
                                shift1Open,
                                shift1Close,
                                shift2Enabled,
                                shift2Open,
                                shift2Close,
                              );
                            }}
                            className={`px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors ${
                              active
                                ? 'bg-brand-600 text-white border-brand-600'
                                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800'
                            }`}
                          >
                            {opt.short}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
                    <div>
                      <label
                        htmlFor="cfg-shift1-open"
                        className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                      >
                        Abre (1º Turno)
                      </label>
                      <input
                        id="cfg-shift1-open"
                        type="time"
                        value={shift1Open}
                        onChange={(e) => {
                          const v = e.target.value;
                          setShift1Open(v);
                          syncScheduleText(
                            scheduleDays,
                            v,
                            shift1Close,
                            shift2Enabled,
                            shift2Open,
                            shift2Close,
                          );
                        }}
                        className="w-full px-2.5 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="cfg-shift1-close"
                        className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                      >
                        Fecha (1º Turno)
                      </label>
                      <input
                        id="cfg-shift1-close"
                        type="time"
                        value={shift1Close}
                        onChange={(e) => {
                          const v = e.target.value;
                          setShift1Close(v);
                          syncScheduleText(
                            scheduleDays,
                            shift1Open,
                            v,
                            shift2Enabled,
                            shift2Open,
                            shift2Close,
                          );
                        }}
                        className="w-full px-2.5 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                    </div>

                    {shift2Enabled ? (
                      <>
                        <div>
                          <label
                            htmlFor="cfg-shift2-open"
                            className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                          >
                            Abre (2º Turno)
                          </label>
                          <input
                            id="cfg-shift2-open"
                            type="time"
                            value={shift2Open}
                            onChange={(e) => {
                              const v = e.target.value;
                              setShift2Open(v);
                              syncScheduleText(
                                scheduleDays,
                                shift1Open,
                                shift1Close,
                                true,
                                v,
                                shift2Close,
                              );
                            }}
                            className="w-full px-2.5 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                          />
                        </div>
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label
                              htmlFor="cfg-shift2-close"
                              className="text-[11px] font-medium text-slate-600 dark:text-slate-400"
                            >
                              Fecha (2º Turno)
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                setShift2Enabled(false);
                                syncScheduleText(
                                  scheduleDays,
                                  shift1Open,
                                  shift1Close,
                                  false,
                                  shift2Open,
                                  shift2Close,
                                );
                              }}
                              className="text-[10px] text-red-600 hover:underline"
                            >
                              Remover
                            </button>
                          </div>
                          <input
                            id="cfg-shift2-close"
                            type="time"
                            value={shift2Close}
                            onChange={(e) => {
                              const v = e.target.value;
                              setShift2Close(v);
                              syncScheduleText(
                                scheduleDays,
                                shift1Open,
                                shift1Close,
                                true,
                                shift2Open,
                                v,
                              );
                            }}
                            className="w-full px-2.5 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                          />
                        </div>
                      </>
                    ) : (
                      <div className="col-span-2">
                        <button
                          type="button"
                          onClick={() => {
                            setShift2Enabled(true);
                            syncScheduleText(
                              scheduleDays,
                              shift1Open,
                              shift1Close,
                              true,
                              shift2Open,
                              shift2Close,
                            );
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-brand-700 dark:text-brand-300 bg-white dark:bg-slate-900 border border-brand-200 dark:border-brand-800 hover:bg-brand-50 rounded-lg"
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Adicionar 2º turno (ex.: Jantar)</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="cfg-store-hours"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Texto Exibido no Cardápio
                  </label>
                  <input
                    id="cfg-store-hours"
                    value={openingHours}
                    onChange={(e) => {
                      const val = e.target.value;
                      setOpeningHours(val);
                      const parsed = parseOpeningHoursString(val);
                      if (parsed) {
                        setScheduleDays(parsed.days);
                        setShift1Open(parsed.shifts[0]?.open ?? shift1Open);
                        setShift1Close(parsed.shifts[0]?.close ?? shift1Close);
                        if (parsed.shifts.length > 1) {
                          setShift2Enabled(true);
                          setShift2Open(parsed.shifts[1].open);
                          setShift2Close(parsed.shifts[1].close);
                        } else {
                          setShift2Enabled(false);
                        }
                      }
                    }}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>

                <div className="pt-2 flex justify-end">
                  <button
                    type="submit"
                    disabled={savingStore}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg disabled:opacity-60 whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{savingStore ? 'Salvando...' : 'Salvar Horários'}</span>
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* SECTOR 3: TAXAS E ENTREGA */}
          {activeTab === 'entrega' && (
            <section className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Taxas, Prazos e Área de Entrega
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Defina a política de frete (distância, bairro ou taxa fixa), valor de frete grátis e simule entregas pelo endereço.
                </p>
              </div>

              <form
                onSubmit={(e) => handleSaveStore(e, 'Taxas e Entrega')}
                className="p-6 space-y-6"
              >
                {/* City Delivery Scope Banner */}
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" aria-hidden="true" />
                      <span>
                        Cidade de Atendimento:{' '}
                        {city.trim()
                          ? `${city.trim()}${storeState ? ` - ${storeState}` : ''}`
                          : 'Não definida'}
                      </span>
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {city.trim()
                        ? restrictDeliveryToCity
                          ? `Entregas restritas exclusivamente a ${city.trim()}${storeState ? ` (${storeState})` : ''}. Pedidos de cidades vizinhas são bloqueados automaticamente.`
                          : `Restrição por cidade desativada. Recomendamos manter ativa para evitar pedidos de cidades vizinhas.`
                        : 'Configure a cidade da loja em "Dados da Loja" para carregar os bairros automaticamente e bloquear cidades vizinhas.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={restrictDeliveryToCity}
                        onChange={(e) =>
                          setRestrictDeliveryToCity(e.target.checked)
                        }
                        className="accent-brand-600 w-4 h-4"
                      />
                      <span>Apenas nesta cidade</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setActiveTab('loja')}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap"
                    >
                      Alterar Cidade
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label
                      htmlFor="cfg-store-fee"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Taxa Padrão / Fallback (R$)
                    </label>
                    <input
                      id="cfg-store-fee"
                      type="number"
                      step="0.5"
                      min="0"
                      value={deliveryFee}
                      onChange={(e) => setDeliveryFee(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cfg-store-free"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Frete Grátis a partir (R$)
                    </label>
                    <input
                      id="cfg-store-free"
                      type="number"
                      step="1"
                      min="0"
                      value={freeDeliveryMin}
                      onChange={(e) => setFreeDeliveryMin(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cfg-store-eta"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Previsão Média (min)
                    </label>
                    <input
                      id="cfg-store-eta"
                      type="number"
                      min="5"
                      value={estimatedMinutes}
                      onChange={(e) => setEstimatedMinutes(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                      Regra de Cobrança da Taxa de Entrega
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Escolha como o frete é calculado no cardápio do cliente e nos pedidos do balcão.
                    </p>
                    <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {(
                        [
                          {
                            id: 'distancia' as const,
                            label: 'Por Distância (km)',
                            desc: 'OpenStreetMap calcula a rota (grátis)',
                          },
                          {
                            id: 'bairro' as const,
                            label: 'Por Bairro / Região',
                            desc: 'Tabela por nome do bairro',
                          },
                          {
                            id: 'fixa' as const,
                            label: 'Taxa Fixa Única',
                            desc: 'Valor único p/ qualquer local',
                          },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setDeliveryFeeMode(opt.id)}
                          className={`p-3 text-left rounded-lg border transition-colors ${
                            deliveryFeeMode === opt.id
                              ? 'bg-brand-50 dark:bg-brand-950/50 border-brand-600 text-brand-900 dark:text-brand-200'
                              : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <p className="text-xs font-bold">{opt.label}</p>
                          <p className="text-[11px] opacity-80 mt-0.5">{opt.desc}</p>
                        </button>
                      ))}
                    </div>
                  </div>

                  {deliveryFeeMode === 'distancia' && (
                    <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                        <div className="w-full sm:w-56">
                          <label
                            htmlFor="cfg-max-km"
                            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                          >
                            Raio Máximo de Entrega (km)
                          </label>
                          <input
                            id="cfg-max-km"
                            type="number"
                            min="1"
                            step="0.5"
                            value={maxDeliveryKm}
                            onChange={(e) => setMaxDeliveryKm(e.target.value)}
                            className="w-full px-3 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={handleAddDistanceTier}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-brand-700 dark:text-brand-300 bg-white dark:bg-slate-900 border border-brand-200 dark:border-brand-800 hover:bg-brand-50 rounded-lg whitespace-nowrap self-start sm:self-auto"
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Adicionar Faixa de km</span>
                        </button>
                      </div>

                      <div className="space-y-2">
                        {distanceFeeTiers.map((tier, idx) => (
                          <div
                            key={tier.id}
                            className="grid grid-cols-12 gap-2 items-center"
                          >
                            <div className="col-span-4">
                              <label className="block text-[10px] text-slate-500 mb-0.5">
                                Até (km)
                              </label>
                              <input
                                type="number"
                                min="0.5"
                                step="0.5"
                                value={tier.maxKm}
                                onChange={(e) => {
                                  const val = Number(e.target.value) || 0;
                                  setDistanceFeeTiers((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, maxKm: val } : item,
                                    ),
                                  );
                                }}
                                className="w-full px-2.5 py-1.5 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                              />
                            </div>
                            <div className="col-span-4">
                              <label className="block text-[10px] text-slate-500 mb-0.5">
                                Valor (R$)
                              </label>
                              <input
                                type="number"
                                min="0"
                                step="0.5"
                                value={tier.fee}
                                onChange={(e) => {
                                  const val = Number(e.target.value) || 0;
                                  setDistanceFeeTiers((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, fee: val } : item,
                                    ),
                                  );
                                }}
                                className="w-full px-2.5 py-1.5 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                              />
                            </div>
                            <div className="col-span-3">
                              <label className="block text-[10px] text-slate-500 mb-0.5">
                                Prazo (min)
                              </label>
                              <input
                                type="number"
                                min="5"
                                step="5"
                                value={tier.estimatedMinutes ?? 35}
                                onChange={(e) => {
                                  const val = Number(e.target.value) || 35;
                                  setDistanceFeeTiers((prev) =>
                                    prev.map((item, i) =>
                                      i === idx
                                        ? { ...item, estimatedMinutes: val }
                                        : item,
                                    ),
                                  );
                                }}
                                className="w-full px-2.5 py-1.5 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                              />
                            </div>
                            <div className="col-span-1 pt-4 flex justify-end">
                              <button
                                type="button"
                                onClick={() =>
                                  setDistanceFeeTiers((prev) =>
                                    prev.filter((_, i) => i !== idx),
                                  )
                                }
                                aria-label="Remover faixa de distância"
                                className="p-1.5 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Live Google Maps Distance Simulator */}
                      <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                          <Navigation className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" aria-hidden="true" />
                          <span>Simulador de Frete por Endereço (OpenStreetMap Grátis)</span>
                        </p>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={simAddress}
                            onChange={(e) => setSimAddress(e.target.value)}
                            placeholder={
                              city.trim()
                                ? `Ex.: Rua ..., Centro, ${city.trim()} - ${storeState || 'SP'}`
                                : 'Digite um endereço de cliente para simular...'
                            }
                            className="flex-1 px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                          />
                          <button
                            type="button"
                            disabled={simBusy}
                            onClick={handleSimulateDistanceFee}
                            className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 rounded-lg whitespace-nowrap disabled:opacity-60"
                          >
                            {simBusy ? 'Calculando...' : 'Simular Frete'}
                          </button>
                        </div>

                        {simResult && (
                          <div
                            className={`p-3 rounded-lg border text-xs ${
                              simResult.cityBlocked
                                ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800 text-red-900 dark:text-red-300'
                                : simResult.outOfRange || simResult.quotaExceeded
                                  ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-300'
                                  : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                            }`}
                          >
                            {simResult.cityBlocked ? (
                              <p className="font-semibold">
                                {simResult.cityBlockedReason ||
                                  'Endereço fora da cidade atendida.'}
                              </p>
                            ) : simResult.distanceKm !== null ? (
                              <p className="font-mono-tabular">
                                Distância: <strong>{simResult.distanceKm.toFixed(1)} km</strong> ·{' '}
                                ~{simResult.estimatedMinutes} min ·{' '}
                                {simResult.matchedRuleLabel} · Taxa:{' '}
                                <strong>{formatCurrencyBRL(simResult.deliveryFee)}</strong>
                              </p>
                            ) : (
                              <p>
                                {simResult.apiError ||
                                  'Não foi possível medir a rota exata. Aplicada taxa padrão:'}{' '}
                                <strong className="font-mono-tabular">
                                  {formatCurrencyBRL(simResult.deliveryFee)}
                                </strong>
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {deliveryFeeMode === 'bairro' && (
                    <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" aria-hidden="true" />
                            <span>
                              Tabela de Taxas por Bairro
                              {city.trim()
                                ? ` — ${city.trim()}${storeState ? ` (${storeState})` : ''}`
                                : ''}
                            </span>
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {loadingNeighborhoods
                              ? `Buscando bairros oficiais de ${city.trim()}...`
                              : cityNeighborhoods.length > 0
                                ? `${cityNeighborhoods.length} bairros encontrados em ${city.trim()}. Clique em um bairro abaixo para adicionar à sua tabela.`
                                : 'Adicione os bairros atendidos na sua cidade e defina taxa e prazo.'}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {cityNeighborhoods.length > 0 && (
                            <button
                              type="button"
                              onClick={() => handleLoadCityNeighborhoodsIntoTable(true)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap"
                            >
                              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Carregar bairros de {city.trim()}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={handleAddNeighborhoodRule}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-brand-700 dark:text-brand-300 bg-white dark:bg-slate-900 border border-brand-200 dark:border-brand-800 hover:bg-brand-50 rounded-lg whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Adicionar Bairro</span>
                          </button>
                        </div>
                      </div>

                      {/* Quick picker of real neighborhoods from the store's configured city */}
                      {cityNeighborhoods.length > 0 && (() => {
                        const activeSet = new Set(
                          neighborhoodFees.map((r) =>
                            normalizeLocationText(r.neighborhood),
                          ),
                        );
                        const normFilter = normalizeLocationText(neighborhoodFilter);
                        const available = cityNeighborhoods.filter((nb) => {
                          if (activeSet.has(normalizeLocationText(nb))) return false;
                          if (!normFilter) return true;
                          return normalizeLocationText(nb).includes(normFilter);
                        });
                        return (
                          <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2.5">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                                Bairros disponíveis em {city.trim()} ({available.length} restantes)
                              </span>
                              <input
                                type="text"
                                value={neighborhoodFilter}
                                onChange={(e) => setNeighborhoodFilter(e.target.value)}
                                placeholder={`Filtrar bairros de ${city.trim()}...`}
                                className="w-full sm:w-56 px-2.5 py-1 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
                              />
                            </div>
                            {available.length > 0 ? (
                              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pr-1">
                                {available.slice(0, 40).map((nb) => (
                                  <button
                                    key={nb}
                                    type="button"
                                    onClick={() => handleAddCityNeighborhoodChip(nb)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-brand-950/50 dark:hover:text-brand-300 border border-slate-200 dark:border-slate-700 rounded-md transition-colors"
                                  >
                                    <Plus className="w-3 h-3" aria-hidden="true" />
                                    <span>{nb}</span>
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                {normFilter
                                  ? 'Nenhum bairro encontrado com esse filtro. Você pode adicioná-lo manualmente no botão "Adicionar Bairro".'
                                  : `Todos os bairros listados de ${city.trim()} já estão na tabela abaixo.`}
                              </p>
                            )}
                          </div>
                        );
                      })()}

                      {cityNeighborhoods.length > 0 && (
                        <datalist id="cfg-city-neighborhoods-datalist">
                          {cityNeighborhoods.map((nb) => (
                            <option key={nb} value={nb} />
                          ))}
                        </datalist>
                      )}

                      {neighborhoodFees.length > 0 && (
                        <div className="grid grid-cols-12 gap-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500 px-0.5">
                          <span className="col-span-5">Bairro ({city.trim() || 'Cidade'})</span>
                          <span className="col-span-3">Taxa (R$)</span>
                          <span className="col-span-3">Prazo (min)</span>
                          <span className="col-span-1 text-right">Ação</span>
                        </div>
                      )}

                      <div className="space-y-2">
                        {neighborhoodFees.map((rule, idx) => (
                          <div
                            key={rule.id}
                            className="grid grid-cols-12 gap-2 items-center"
                          >
                            <div className="col-span-5">
                              <input
                                type="text"
                                list="cfg-city-neighborhoods-datalist"
                                value={rule.neighborhood}
                                placeholder={
                                  city.trim()
                                    ? `Bairro de ${city.trim()}`
                                    : 'Nome do bairro'
                                }
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setNeighborhoodFees((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, neighborhood: val } : item,
                                    ),
                                  );
                                }}
                                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                              />
                            </div>
                            <div className="col-span-3">
                              <input
                                type="number"
                                min="0"
                                step="0.5"
                                value={rule.fee}
                                aria-label="Taxa do bairro"
                                onChange={(e) => {
                                  const val = Number(e.target.value) || 0;
                                  setNeighborhoodFees((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, fee: val } : item,
                                    ),
                                  );
                                }}
                                className="w-full px-2.5 py-1.5 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                              />
                            </div>
                            <div className="col-span-3">
                              <input
                                type="number"
                                min="5"
                                step="5"
                                value={rule.estimatedMinutes ?? 35}
                                aria-label="Prazo em minutos"
                                onChange={(e) => {
                                  const val = Number(e.target.value) || 35;
                                  setNeighborhoodFees((prev) =>
                                    prev.map((item, i) =>
                                      i === idx
                                        ? { ...item, estimatedMinutes: val }
                                        : item,
                                    ),
                                  );
                                }}
                                className="w-full px-2.5 py-1.5 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                              />
                            </div>
                            <div className="col-span-1 flex justify-end">
                              <button
                                type="button"
                                onClick={() =>
                                  setNeighborhoodFees((prev) =>
                                    prev.filter((_, i) => i !== idx),
                                  )
                                }
                                aria-label="Remover bairro"
                                className="p-1.5 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {deliveryFeeMode === 'fixa' && (
                    <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
                      Todas as entregas utilizarão a taxa única de{' '}
                      <strong className="font-mono-tabular text-slate-900 dark:text-white">
                        {formatCurrencyBRL(Number(deliveryFee) || 0)}
                      </strong>{' '}
                      com previsão média de{' '}
                      <strong className="font-mono-tabular text-slate-900 dark:text-white">
                        {estimatedMinutes || '30'} min
                      </strong>
                      {Number(freeDeliveryMin) > 0
                        ? ` (isenção automática em pedidos a partir de ${formatCurrencyBRL(Number(freeDeliveryMin))}).`
                        : '.'}
                    </div>
                  )}
                </div>

                <div className="pt-2 flex justify-end">
                  <button
                    type="submit"
                    disabled={savingStore}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg disabled:opacity-60 whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{savingStore ? 'Salvando...' : 'Salvar Taxas e Entrega'}</span>
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* SECTOR 4: VISUAL E MARCA */}
          {activeTab === 'visual' && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              <section className="xl:col-span-7 bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Identidade Visual e Imagens
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Gerencie o logo exibido nos painéis e a capa do Cardápio Online do cliente.
                  </p>
                </div>

                <form
                  onSubmit={(e) => handleSaveStore(e, 'Visual e Marca')}
                  className="p-6 space-y-6"
                >
                  {/* Company Logo Configuration */}
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          Logo da Empresa
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Exibido no painel administrativo, no cardápio digital e nos portais da equipe.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {logoImage.trim() && (
                          <button
                            type="button"
                            onClick={async () => {
                              setLogoImage('');
                              setLogoImgFailed(false);
                              await onUpdateStore({ logoImage: '' });
                            }}
                            className="px-2.5 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg"
                          >
                            Remover
                          </button>
                        )}
                        <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-brand-700 dark:text-brand-300 bg-brand-50 dark:bg-brand-950/50 border border-brand-200 dark:border-brand-800 hover:bg-brand-100 dark:hover:bg-brand-900/50 rounded-lg cursor-pointer whitespace-nowrap">
                          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{uploadingLogo ? 'Enviando...' : 'Enviar Logo'}</span>
                          <input
                            type="file"
                            accept="image/*"
                            onChange={handleLogoFileUpload}
                            className="sr-only"
                          />
                        </label>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <div className="w-12 h-12 rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0">
                        {logoImage.trim() && !logoImgFailed ? (
                          <img
                            src={logoImage}
                            alt={`Logo ${name}`}
                            referrerPolicy="no-referrer"
                            onError={() => setLogoImgFailed(true)}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-sm font-extrabold text-brand-600 dark:text-brand-400">
                            {(name || 'P').trim().charAt(0).toUpperCase()}
                          </span>
                        )}
                      </div>
                      <input
                        id="cfg-store-logo"
                        value={logoImage}
                        onChange={(e) => {
                          setLogoImage(e.target.value);
                          setLogoImgFailed(false);
                        }}
                        placeholder="Ou cole a URL do logo (https://...)"
                        className="flex-1 px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                    </div>
                  </div>

                  {/* Cover Image */}
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          Capa do Cardápio Online
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Banner exibido no topo da página de pedidos do cliente.
                        </p>
                      </div>
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-brand-700 dark:text-brand-300 bg-brand-50 dark:bg-brand-950/50 border border-brand-200 dark:border-brand-800 hover:bg-brand-100 dark:hover:bg-brand-900/50 rounded-lg cursor-pointer whitespace-nowrap">
                        <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{uploadingCover ? 'Enviando...' : 'Enviar Nova Capa'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleCoverFileUpload}
                          className="sr-only"
                        />
                      </label>
                    </div>

                    <div>
                      <label
                        htmlFor="cfg-store-hero"
                        className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                      >
                        Link (URL) da imagem de capa
                      </label>
                      <input
                        id="cfg-store-hero"
                        value={heroImage}
                        onChange={(e) => {
                          setHeroImage(e.target.value);
                          setHeroImgFailed(false);
                        }}
                        placeholder="https://... ou /images/..."
                        className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                    </div>

                    <div>
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                        Ou escolha uma capa pronta:
                      </p>
                      <div className="grid grid-cols-4 gap-2">
                        {COVER_PRESETS.map((preset) => {
                          const selected = heroImage === preset.url;
                          return (
                            <button
                              key={preset.url}
                              type="button"
                              onClick={() => handleSelectCoverPreset(preset.url)}
                              title={preset.label}
                              className={`relative aspect-video rounded-lg overflow-hidden border-2 transition-all ${
                                selected
                                  ? 'border-brand-600 ring-2 ring-brand-500/30'
                                  : 'border-slate-200 dark:border-slate-700 opacity-80 hover:opacity-100'
                              }`}
                            >
                              <img
                                src={preset.url}
                                alt={preset.label}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 flex justify-end">
                    <button
                      type="submit"
                      disabled={savingStore}
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg disabled:opacity-60 whitespace-nowrap"
                    >
                      <Save className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{savingStore ? 'Salvando...' : 'Salvar Visual e Marca'}</span>
                    </button>
                  </div>
                </form>
              </section>

              <aside className="xl:col-span-5 bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">
                    Prévia da Vitrine do Cliente
                  </p>
                </div>
                <div className="aspect-video w-full bg-slate-100 dark:bg-slate-800 relative overflow-hidden">
                  {heroImgFailed || !heroImage.trim() ? (
                    <div className="w-full h-full flex flex-col items-center justify-center text-slate-500 p-4 text-center">
                      <Store className="w-8 h-8 mb-2" aria-hidden="true" />
                      <span className="text-sm font-medium">{name || store.name}</span>
                    </div>
                  ) : (
                    <img
                      src={heroImage}
                      alt={name || store.name}
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImgFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  )}
                </div>
                <div className="p-5 space-y-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg overflow-hidden bg-brand-600 text-white flex items-center justify-center shrink-0">
                      {logoImage.trim() && !logoImgFailed ? (
                        <img
                          src={logoImage}
                          alt={name || store.name}
                          referrerPolicy="no-referrer"
                          onError={() => setLogoImgFailed(true)}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="text-sm font-extrabold">
                          {(name || 'P').trim().charAt(0).toUpperCase()}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {segment || store.segment} ·{' '}
                        {[neighborhood, city ? `${city}${storeState ? ` - ${storeState}` : ''}` : '']
                          .filter(Boolean)
                          .join(', ') || store.neighborhood}
                      </p>
                      <h3 className="mt-0.5 text-base font-bold text-slate-900 dark:text-white truncate">
                        {name || store.name}
                      </h3>
                    </div>
                  </div>
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5 text-xs">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Cobrança de frete</span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {deliveryFeeMode === 'distancia'
                          ? `Por distância (até ${maxDeliveryKm} km)`
                          : deliveryFeeMode === 'bairro'
                            ? `Por bairro (${neighborhoodFees.length})`
                            : `Fixa (${formatCurrencyBRL(Number(deliveryFee) || 0)})`}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Frete grátis acima de</span>
                      <span className="font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-400">
                        {formatCurrencyBRL(Number(freeDeliveryMin) || 0)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Tempo médio</span>
                      <span className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
                        {estimatedMinutes || store.estimatedMinutes} min
                      </span>
                    </div>
                  </div>
                </div>
              </aside>
            </div>
          )}

          {/* SECTOR 5: LINKS E PORTAIS */}
          {activeTab === 'links' && (
            <div className="space-y-6">
              {/* Custom Domain Setup for this Restaurant */}
              <form
                onSubmit={handleSaveTenantDomains}
                className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Globe
                        className="w-4 h-4 text-brand-600 dark:text-brand-400"
                        aria-hidden="true"
                      />
                      <span>Domínio Próprio do Restaurante</span>
                    </h2>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Configure o domínio próprio da sua loja para que o cardápio e os portais internos exibam o seu endereço (ex.:{' '}
                      <code className="font-mono text-slate-700 dark:text-slate-300">
                        meurestaurante.com.br
                      </code>{' '}
                      e{' '}
                      <code className="font-mono text-slate-700 dark:text-slate-300">
                        painel.meurestaurante.com.br
                      </code>
                      ) no lugar de{' '}
                      <code className="font-mono text-slate-700 dark:text-slate-300">
                        {branding.baseDomain || 'gastroo.com.br'}
                      </code>
                      .
                    </p>
                  </div>
                  {tenantContext?.planName && (
                    <span className="inline-flex items-center px-2.5 py-1 text-[11px] font-semibold rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0">
                      Pacote {tenantContext.planName}
                    </span>
                  )}
                </div>

                {!customDomainAllowedByPlan && (
                  <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-300">
                    Seu pacote atual usa o endereço padrão da plataforma. Para vincular um domínio próprio, ative a opção &ldquo;Domínio próprio&rdquo; no pacote ou faça upgrade.
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="tenant-custom-menu-domain"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      Domínio do Cardápio Público
                    </label>
                    <input
                      id="tenant-custom-menu-domain"
                      type="text"
                      value={customDomainInput}
                      onChange={(e) => setCustomDomainInput(e.target.value)}
                      disabled={!canManageCustomDomains || !customDomainAllowedByPlan}
                      placeholder="ex.: bellabistro.com.br"
                      className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 disabled:opacity-60"
                    />
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Endereço onde seus clientes abrem o cardápio direto na raiz (<code>https://seudominio.com.br</code>).
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="tenant-custom-panel-domain"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      Domínio do Painel &amp; Portais Internos
                    </label>
                    <input
                      id="tenant-custom-panel-domain"
                      type="text"
                      value={panelDomainInput}
                      onChange={(e) => setPanelDomainInput(e.target.value)}
                      disabled={!canManageCustomDomains || !customDomainAllowedByPlan}
                      placeholder="ex.: painel.bellabistro.com.br"
                      className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 disabled:opacity-60"
                    />
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Usado no painel administrativo e nos portais <code>/motoboy</code>, <code>/cozinha</code> e <code>/equipe</code>.
                    </p>
                  </div>
                </div>

                {domainFeedback && (
                  <div
                    className={`p-3 rounded-lg text-xs font-medium border ${
                      domainFeedback.type === 'ok'
                        ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-300'
                        : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-300'
                    }`}
                  >
                    {domainFeedback.message}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Dica DNS: após salvar aqui, aponte o registro <strong>A</strong> ou <strong>CNAME</strong> do seu domínio para este servidor e adicione o domínio no proxy (TinyCP/Nginx/Apache).
                  </p>
                  {canManageCustomDomains && customDomainAllowedByPlan && (
                    <button
                      type="submit"
                      disabled={savingDomains}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-60 rounded-lg whitespace-nowrap shrink-0"
                    >
                      <Save className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {savingDomains ? 'Salvando...' : 'Salvar Domínios'}
                      </span>
                    </button>
                  )}
                </div>
              </form>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Customer Menu Portal */}
              <section className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3.5">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Link2 className="w-4 h-4 text-brand-600 dark:text-brand-400" aria-hidden="true" />
                    <span>Cardápio Online do Cliente</span>
                  </h2>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Envie este link no WhatsApp, Instagram ou QR Code para o cliente montar e acompanhar pedidos direto.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={customerMenuUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    aria-label="Link público do cardápio para clientes"
                    className="flex-1 min-w-0 px-3 py-2 text-xs font-mono-tabular bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200"
                  />
                  <button
                    type="button"
                    onClick={() => handleCopyPortalLink('cliente', customerMenuUrl)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg whitespace-nowrap shrink-0"
                  >
                    {copiedLinkKey === 'cliente' ? (
                      <>
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Copiar</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <a
                    href={customerMenuUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Abrir Cardápio</span>
                  </a>
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(
                      `Peça pelo nosso cardápio digital (${store.name}): ${customerMenuUrl}`,
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 rounded-lg whitespace-nowrap"
                  >
                    <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Compartilhar WhatsApp</span>
                  </a>
                </div>
              </section>

              {/* Courier Portal */}
              <section className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3.5">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Bike className="w-4 h-4 text-brand-600 dark:text-brand-400" aria-hidden="true" />
                    <span>Portal do Motoboy (GPS)</span>
                  </h2>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Link exclusivo para entregadores visualizarem rotas GPS, concluírem entregas e consultarem repasses.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={courierPortalUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    aria-label="Link exclusivo do portal do motoboy"
                    className="flex-1 min-w-0 px-3 py-2 text-xs font-mono-tabular bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200"
                  />
                  <button
                    type="button"
                    onClick={() => handleCopyPortalLink('motoboy', courierPortalUrl)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
                  >
                    {copiedLinkKey === 'motoboy' ? (
                      <>
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Copiar</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="pt-1">
                  <a
                    href={courierPortalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-brand-700 dark:text-brand-300 bg-brand-50 dark:bg-brand-950/50 border border-brand-200 dark:border-brand-800 hover:bg-brand-100 rounded-lg whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Abrir Portal do Motoboy</span>
                  </a>
                </div>
              </section>

              {/* Kitchen Portal */}
              <section className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3.5">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <ChefHat className="w-4 h-4 text-brand-600 dark:text-brand-400" aria-hidden="true" />
                    <span>Portal da Cozinha &amp; Desperdícios</span>
                  </h2>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Tela do tablet da cozinha com alertas de pedidos prioritários em tempo real, checklists, baixa de desperdício e gráficos.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={kitchenPortalUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    aria-label="Link exclusivo do portal da cozinha"
                    className="flex-1 min-w-0 px-3 py-2 text-xs font-mono-tabular bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200"
                  />
                  <button
                    type="button"
                    onClick={() => handleCopyPortalLink('cozinha', kitchenPortalUrl)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
                  >
                    {copiedLinkKey === 'cozinha' ? (
                      <>
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Copiar</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="pt-1">
                  <a
                    href={kitchenPortalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Abrir Portal da Cozinha</span>
                  </a>
                </div>
              </section>

              {/* Staff Portal */}
              <section className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3.5">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Users className="w-4 h-4 text-brand-600 dark:text-brand-400" aria-hidden="true" />
                    <span>Portal do Funcionário</span>
                  </h2>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Acesso pelo celular para colaboradores acompanharem tarefas, checklists, descartes e extrato de vales e pagamentos.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={staffPortalUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    aria-label="Link exclusivo do portal do funcionário"
                    className="flex-1 min-w-0 px-3 py-2 text-xs font-mono-tabular bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200"
                  />
                  <button
                    type="button"
                    onClick={() => handleCopyPortalLink('equipe', staffPortalUrl)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
                  >
                    {copiedLinkKey === 'equipe' ? (
                      <>
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Copiar</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="pt-1">
                  <a
                    href={staffPortalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Abrir Portal do Funcionário</span>
                  </a>
                </div>
              </section>
              </div>
            </div>
          )}

          {/* TAB 2: ATENDENTE VIRTUAL IA (BRENDA) + SIMULADOR DE TESTES */}
          {activeTab === 'ia' && (
            <div className="space-y-6">
              <form
                onSubmit={handleSaveEvolutionConfig}
                className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-3.5">
                    <div className="w-12 h-12 rounded-xl overflow-hidden bg-brand-50 dark:bg-brand-950/50 border border-slate-200 dark:border-slate-700 shrink-0 flex items-center justify-center">
                      {avatarFailed ? (
                        <Bot className="w-6 h-6 text-brand-600 dark:text-brand-400" aria-hidden="true" />
                      ) : (
                        <img
                          src={BRENDA_AVATAR_URL}
                          alt={`Atendente ${assistantName || 'Brenda'}`}
                          referrerPolicy="no-referrer"
                          onError={() => setAvatarFailed(true)}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                    <div>
                      <h2 className="text-base font-bold text-slate-900 dark:text-white">
                        Personalidade e Regras da {assistantName || 'Brenda'}
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Motor: {envStatus.openAiConfigured ? `OpenAI (${envStatus.openAiModel})` : 'Assistente Local Conversacional (configure OpenAI na aba Credenciais)'}
                      </p>
                    </div>
                  </div>

                  {onOpenChatInbox && (
                    <button
                      type="button"
                      onClick={onOpenChatInbox}
                      className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-brand-700 dark:text-brand-300 bg-brand-50 dark:bg-brand-950/50 border border-brand-200 dark:border-brand-800 rounded-lg whitespace-nowrap shrink-0 self-start sm:self-auto"
                    >
                      <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Abrir Chat WhatsApp</span>
                    </button>
                  )}
                </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div>
                  <label
                    htmlFor="cfg-ai-name"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Nome da Atendente Virtual
                  </label>
                  <input
                    id="cfg-ai-name"
                    value={assistantName}
                    onChange={(e) => setAssistantName(e.target.value)}
                    placeholder="Ex.: Brenda"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>

                <div>
                  <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Tom de Voz no WhatsApp
                  </span>
                  <div className="grid grid-cols-3 gap-2">
                    {TONE_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setTone(opt.id)}
                        className={`px-2.5 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                          tone === opt.id
                            ? 'bg-brand-50 dark:bg-brand-950/50 border-brand-500 text-brand-700 dark:text-brand-300'
                            : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label
                  htmlFor="cfg-ai-instructions"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Instruções Específicas do Restaurante
                </label>
                <textarea
                  id="cfg-ai-instructions"
                  rows={3}
                  value={customInstructions}
                  onChange={(e) => setCustomInstructions(e.target.value)}
                  placeholder="Ex.: Responder de forma natural, só enviar o cardápio quando pedirem, sugerir Suco Natural de Laranja..."
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
              </div>

              <div className="p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
                <label className="flex items-center justify-between gap-4 cursor-pointer">
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                      Aviso automático no 1º contato do cliente (ex.: fase de testes)
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Garante o envio desta mensagem junto da primeira resposta ao cliente (1 vez por atendimento, sem repetir nas próximas mensagens).
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={firstContactNoticeEnabled}
                    onChange={(e) =>
                      setFirstContactNoticeEnabled(e.target.checked)
                    }
                    className="accent-brand-600 w-4 h-4 shrink-0"
                  />
                </label>

                {firstContactNoticeEnabled && (
                  <div>
                    <label
                      htmlFor="cfg-first-contact-notice"
                      className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1"
                    >
                      Mensagem exibida no primeiro contato
                    </label>
                    <textarea
                      id="cfg-first-contact-notice"
                      rows={2}
                      maxLength={500}
                      value={firstContactNoticeMessage}
                      onChange={(e) =>
                        setFirstContactNoticeMessage(e.target.value)
                      }
                      placeholder={DEFAULT_FIRST_CONTACT_NOTICE}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="flex items-center justify-between gap-4 p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg cursor-pointer">
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                      Atendimento automático 24h
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Responde mensagens recebidas no webhook da Evolution API.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={autoReplyEnabled}
                    onChange={(e) => setAutoReplyEnabled(e.target.checked)}
                    className="accent-brand-600 w-4 h-4 shrink-0"
                  />
                </label>

                <label className="flex items-center justify-between gap-4 p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg cursor-pointer">
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                      Fechar pedidos direto no chat
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Cria pedidos no Gestor e baixa insumos da Ficha Técnica.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={allowAiOrderCreation}
                    onChange={(e) => setAllowAiOrderCreation(e.target.checked)}
                    className="accent-brand-600 w-4 h-4 shrink-0"
                  />
                </label>

                <label className="flex items-center justify-between gap-4 p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg cursor-pointer">
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                      Sugerir bebidas e extras (Upsell)
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Oferece acompanhamentos no momento certo para elevar o ticket.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={upsellEnabled}
                    onChange={(e) => setUpsellEnabled(e.target.checked)}
                    className="accent-brand-600 w-4 h-4 shrink-0"
                  />
                </label>

                <label className="flex items-center justify-between gap-4 p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg cursor-pointer">
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                      Transbordo automático para humano
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Pausa a IA quando o cliente pedir para falar com a equipe.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={humanHandoffEnabled}
                    onChange={(e) => setHumanHandoffEnabled(e.target.checked)}
                    className="accent-brand-600 w-4 h-4 shrink-0"
                  />
                </label>
              </div>

                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={busyAction !== null}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg disabled:opacity-60"
                  >
                    <Save className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {busyAction === 'update_config'
                        ? 'Salvando...'
                        : 'Salvar Regras da Atendente'}
                    </span>
                  </button>
                </div>
              </form>

              <AiSimulatorPanel
                state={state}
                onAppendLogs={onAppendLogs}
                onOrderCreatedFromBot={onOrderCreatedFromBot}
                onOpenOrders={onOpenOrders}
              />
            </div>
          )}

          {/* TAB 3: WHATSAPP, ANTI-BAN & MENSAGENS AUTOMÁTICAS */}
          {activeTab === 'whatsapp' && (
            <div className="space-y-6">
              {/* Connection Card */}
              <section className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      Conexão WhatsApp (Evolution API v2)
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      Situação:{' '}
                      <span
                        className={`font-semibold ${
                          evolution.connectionStatus === 'conectado'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : evolution.connectionStatus === 'desconectado'
                              ? 'text-red-700 dark:text-red-400'
                              : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {statusText}
                      </span>
                    </p>
                  </div>
                  <Smartphone className="w-5 h-5 text-slate-400 shrink-0" aria-hidden="true" />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="cfg-evo-instance"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Nome da Instância
                    </label>
                    <input
                      id="cfg-evo-instance"
                      value={instanceName}
                      onChange={(e) => setInstanceName(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cfg-evo-webhook"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Endpoint Webhook (MESSAGES_UPSERT)
                    </label>
                    <input
                      id="cfg-evo-webhook"
                      value={
                        webhookUrlInput ||
                        (origin
                          ? `${origin}/api/evolution/webhook${tenantWebhookSuffix}`
                          : evolution.webhookUrl)
                      }
                      onChange={(e) => setWebhookUrlInput(e.target.value)}
                      placeholder="https://seu-dominio.com.br/api/evolution/webhook"
                      className="w-full px-3 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200"
                    />
                    {webhookStatus && (
                      <div className="mt-1.5 space-y-1 text-[11px]">
                        {envStatus.evolutionConfigured ? (
                          <p
                            className={
                              webhookStatus.webhookMatchesApp
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }
                          >
                            {webhookStatus.webhookMatchesApp
                              ? `Ativo na Evolution (${webhookStatus.remoteWebhook?.url}) · eventos: ${webhookStatus.remoteWebhook?.events.join(', ')}`
                              : webhookStatus.remoteWebhook?.url
                                ? `Na Evolution: ${webhookStatus.remoteWebhook.url} (${webhookStatus.remoteWebhook.enabled ? 'ativo' : 'desativado'} · eventos: ${webhookStatus.remoteWebhook.events.length > 0 ? webhookStatus.remoteWebhook.events.join(', ') : 'nenhum'}) — clique em "Registrar Webhook"`
                                : webhookStatus.webhookCheckError
                                  ? `Falha ao consultar Evolution: ${webhookStatus.webhookCheckError}`
                                  : 'Ainda não registrado na Evolution — clique em "Registrar Webhook"'}
                          </p>
                        ) : (
                          <p className="text-amber-700 dark:text-amber-400">
                            Evolution API ainda não está configurada na aba &ldquo;Credenciais e APIs&rdquo; (ou no arquivo .env do servidor).
                          </p>
                        )}
                        {webhookStatus.telemetry && (
                          <p className="text-slate-500 dark:text-slate-400">
                            {webhookStatus.telemetry.totalReceived > 0
                              ? `Recebidos neste servidor: ${webhookStatus.telemetry.totalReceived} · último: ${webhookStatus.telemetry.lastEvent || '-'} (${webhookStatus.telemetry.lastOutcome || '-'})${webhookStatus.telemetry.lastReceivedAt ? ` às ${formatTimeBR(webhookStatus.telemetry.lastReceivedAt)}` : ''}`
                              : 'Nenhum evento recebido da Evolution desde o último reinício.'}
                          </p>
                        )}
                        {webhookStatus.telemetry?.recentEvents &&
                          webhookStatus.telemetry.recentEvents.length > 0 && (
                            <div className="mt-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                Últimos eventos no Webhook
                              </p>
                              {webhookStatus.telemetry.recentEvents
                                .slice(0, 5)
                                .map((ev, idx) => (
                                  <div
                                    key={`${ev.at}-${idx}`}
                                    className="text-[11px] font-mono-tabular text-slate-700 dark:text-slate-300 flex flex-wrap items-center gap-x-2"
                                  >
                                    <span className="text-slate-400">
                                      {formatTimeBR(ev.at)}
                                    </span>
                                    <span className="font-semibold">
                                      {ev.event}
                                    </span>
                                    <span className="text-brand-700 dark:text-brand-400">
                                      {ev.outcome}
                                    </span>
                                    {ev.phone && <span>· {ev.phone}</span>}
                                    {ev.detail && (
                                      <span className="text-slate-500 font-sans">
                                        ({ev.detail})
                                      </span>
                                    )}
                                  </div>
                                ))}
                            </div>
                          )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleInstanceAction('connect')}
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg disabled:opacity-60"
                  >
                    <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {busyAction === 'connect' ? 'Gerando...' : 'Gerar QR Code / Conectar'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleInstanceAction('configure_webhook')}
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg"
                  >
                    <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Registrar Webhook</span>
                  </button>

                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void refreshEvolutionInstanceStatus(true)}
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg disabled:opacity-60"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {busyAction === 'refresh_status'
                        ? 'Atualizando...'
                        : 'Atualizar Status'}
                    </span>
                  </button>

                  {evolution.connectionStatus === 'conectado' && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => handleInstanceAction('disconnect')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg disabled:opacity-60"
                    >
                      <Power className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {busyAction === 'disconnect'
                          ? 'Desconectando...'
                          : 'Desconectar'}
                      </span>
                    </button>
                  )}
                </div>

                {evolution.connectionStatus === 'aguardando_qr' && (
                  <div className="p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col sm:flex-row items-center gap-5">
                    {qrBase64 ? (
                      <img
                        src={
                          qrBase64.startsWith('data:')
                            ? qrBase64
                            : `data:image/png;base64,${qrBase64}`
                        }
                        alt="QR Code WhatsApp Evolution API"
                        referrerPolicy="no-referrer"
                        className="w-36 h-36 rounded-lg border border-slate-200 bg-white p-1"
                      />
                    ) : (
                      <div className="w-36 h-36 rounded-lg border border-slate-200 dark:border-slate-700 bg-white p-3 flex flex-col items-center justify-center text-slate-900 shrink-0">
                        <QrCode className="w-24 h-24" aria-hidden="true" />
                        <span className="text-[10px] font-mono-tabular mt-1">
                          {instanceName}
                        </span>
                      </div>
                    )}
                    <div className="space-y-2.5 text-xs">
                      <p className="font-semibold text-slate-900 dark:text-white">
                        Escaneie no WhatsApp → Aparelhos Conectados
                      </p>
                      <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                        Com a Evolution API configurada na aba Credenciais, o QR Code real aparece aqui. Para validar localmente, conclua o pareamento simulado:
                      </p>
                      <button
                        type="button"
                        onClick={() => handleInstanceAction('simulate_scan')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Simular Pareamento Concluído</span>
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* Daily Menu Format (Text vs Per-Weekday Image) */}
              <section className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <ImageIcon
                        className="w-4 h-4 text-brand-600 dark:text-brand-400"
                        aria-hidden="true"
                      />
                      <h2 className="text-base font-bold text-slate-900 dark:text-white">
                        Cardápio Diário no WhatsApp (Texto ou Imagem)
                      </h2>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Escolha como a atendente envia o cardápio quando o cliente
                      pede as opções do dia: lista automática em texto ou uma
                      imagem diferente para cada dia da semana.
                    </p>
                  </div>
                  <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400 shrink-0">
                    {
                      DAILY_MENU_WEEKDAYS.filter((d) =>
                        Boolean(dailyMenuImagesByDay[d.key]),
                      ).length
                    }
                    /7 dias com imagem
                  </span>
                </div>

                {/* Format selector */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setDailyMenuFormat('texto')}
                    aria-pressed={dailyMenuFormat === 'texto'}
                    className={`text-left p-4 rounded-xl border transition-colors ${
                      dailyMenuFormat === 'texto'
                        ? 'border-brand-600 bg-brand-50/70 dark:bg-brand-950/30 dark:border-brand-500'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                        <MessageSquare
                          className="w-4 h-4 text-brand-600 dark:text-brand-400"
                          aria-hidden="true"
                        />
                        Enviar em Texto
                      </span>
                      {dailyMenuFormat === 'texto' && (
                        <CheckCircle2
                          className="w-4 h-4 text-brand-600 dark:text-brand-400"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Lista automaticamente os pratos ativos de hoje com
                      tamanhos, valores e link do cardápio digital.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDailyMenuFormat('imagem')}
                    aria-pressed={dailyMenuFormat === 'imagem'}
                    className={`text-left p-4 rounded-xl border transition-colors ${
                      dailyMenuFormat === 'imagem'
                        ? 'border-brand-600 bg-brand-50/70 dark:bg-brand-950/30 dark:border-brand-500'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                        <ImageIcon
                          className="w-4 h-4 text-brand-600 dark:text-brand-400"
                          aria-hidden="true"
                        />
                        Enviar como Imagem do Dia
                      </span>
                      {dailyMenuFormat === 'imagem' && (
                        <CheckCircle2
                          className="w-4 h-4 text-brand-600 dark:text-brand-400"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Envia a arte/foto configurada para o dia da semana atual.
                      Se algum dia estiver sem imagem, envia em texto
                      automaticamente.
                    </p>
                  </button>
                </div>

                {/* Caption & 7-day image slots */}
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="cfg-daily-menu-caption"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Legenda enviada junto com a imagem do cardápio
                    </label>
                    <textarea
                      id="cfg-daily-menu-caption"
                      rows={2}
                      value={dailyMenuCaption}
                      onChange={(e) => setDailyMenuCaption(e.target.value)}
                      placeholder={DEFAULT_DAILY_MENU_CAPTION}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Variáveis: <code className="font-mono">{'{cliente}'}</code>,{' '}
                      <code className="font-mono">{'{loja}'}</code>,{' '}
                      <code className="font-mono">{'{dia}'}</code> e{' '}
                      <code className="font-mono">{'{link_cardapio}'}</code>.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    {DAILY_MENU_WEEKDAYS.map((day) => {
                      const imgSrc = dailyMenuImagesByDay[day.key] || '';
                      const isToday =
                        getStoreAvailability(state.store).currentDayIndex ===
                        day.dayIndex;
                      const isUploading = uploadingMenuDay === day.key;
                      return (
                        <div
                          key={day.key}
                          className={`rounded-xl border p-3 flex flex-col gap-2.5 ${
                            isToday
                              ? 'border-brand-400 dark:border-brand-600 bg-brand-50/40 dark:bg-brand-950/20'
                              : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-900 dark:text-white">
                              {day.label}
                            </span>
                            {isToday && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-brand-600 text-white">
                                Hoje
                              </span>
                            )}
                          </div>

                          <div className="relative aspect-[4/5] w-full rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-center">
                            {imgSrc ? (
                              <img
                                src={imgSrc}
                                alt={`Cardápio de ${day.label}`}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="text-center px-3 space-y-1">
                                <ImageIcon
                                  className="w-6 h-6 mx-auto text-slate-300 dark:text-slate-700"
                                  aria-hidden="true"
                                />
                                <p className="text-[11px] text-slate-400 dark:text-slate-500">
                                  Sem imagem
                                  <br />
                                  (usa texto)
                                </p>
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 mt-auto">
                            <label className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer">
                              <Upload
                                className="w-3 h-3"
                                aria-hidden="true"
                              />
                              <span>
                                {isUploading
                                  ? 'Enviando...'
                                  : imgSrc
                                    ? 'Trocar'
                                    : 'Enviar'}
                              </span>
                              <input
                                type="file"
                                accept="image/jpeg,image/png,image/webp"
                                className="sr-only"
                                disabled={isUploading}
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  void handleUploadDailyMenuImage(day.key, f);
                                  e.target.value = '';
                                }}
                              />
                            </label>
                            {imgSrc && (
                              <button
                                type="button"
                                aria-label={`Remover imagem de ${day.label}`}
                                onClick={() =>
                                  setDailyMenuImagesByDay((prev) => {
                                    const next = { ...prev };
                                    delete next[day.key];
                                    return next;
                                  })
                                }
                                className="p-1.5 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg border border-transparent hover:border-red-200 dark:hover:border-red-900"
                              >
                                <Trash2
                                  className="w-3.5 h-3.5"
                                  aria-hidden="true"
                                />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    disabled={busyAction !== null || uploadingMenuDay !== null}
                    onClick={() => void handleSaveDailyMenuConfig()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg disabled:opacity-60"
                  >
                    <Save className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {busyAction === 'save_daily_menu'
                        ? 'Salvando...'
                        : 'Salvar Cardápio Diário'}
                    </span>
                  </button>
                </div>
              </section>

              {/* Anti-Ban + Templates Form */}
              <form
                onSubmit={handleSaveEvolutionConfig}
                className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start"
              >
                <section className="xl:col-span-6 bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck
                      className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0"
                      aria-hidden="true"
                    />
                    <div>
                      <h2 className="text-base font-bold text-slate-900 dark:text-white">
                        Proteção Anti-Ban & Digitação Humana
                      </h2>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        Emite presença <code className="font-mono-tabular">composing</code>, varia o tempo de escrita conforme o texto, espaça disparos e bloqueia grupos e opt-out.
                      </p>
                    </div>
                  </div>

                  <label className="flex items-center justify-between gap-4 p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg cursor-pointer">
                    <div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">
                        Simular &ldquo;digitando...&rdquo; antes de responder
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Chama <code className="font-mono-tabular">/chat/sendPresence</code> antes do envio.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={typingPresenceEnabled}
                      onChange={(e) => setTypingPresenceEnabled(e.target.checked)}
                      className="accent-brand-600 w-4 h-4 shrink-0"
                    />
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label
                        htmlFor="cfg-typing-min"
                        className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Delay mínimo (ms)
                      </label>
                      <input
                        id="cfg-typing-min"
                        type="number"
                        min={600}
                        max={15000}
                        step={200}
                        value={typingMinDelayMs}
                        onChange={(e) =>
                          setTypingMinDelayMs(Math.max(600, Number(e.target.value) || 1800))
                        }
                        className="w-full px-3 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="cfg-typing-max"
                        className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Delay máximo (ms)
                      </label>
                      <input
                        id="cfg-typing-max"
                        type="number"
                        min={1200}
                        max={25000}
                        step={200}
                        value={typingMaxDelayMs}
                        onChange={(e) =>
                          setTypingMaxDelayMs(Math.max(1200, Number(e.target.value) || 4800))
                        }
                        className="w-full px-3 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="cfg-antiban-pacing"
                        className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Cadência anti-rajada (ms)
                      </label>
                      <input
                        id="cfg-antiban-pacing"
                        type="number"
                        min={0}
                        max={30000}
                        step={200}
                        value={antiBanPacingMs}
                        onChange={(e) =>
                          setAntiBanPacingMs(Math.max(0, Number(e.target.value) || 0))
                        }
                        className="w-full px-3 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                    </div>
                  </div>

                  <label className="flex items-center justify-between gap-4 p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg cursor-pointer">
                    <div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">
                        Desativar pré-visualização de links (linkPreview: false)
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Reduz risco de filtro antispam ao enviar link do cardápio.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={disableLinkPreview}
                      onChange={(e) => setDisableLinkPreview(e.target.checked)}
                      className="accent-brand-600 w-4 h-4 shrink-0"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-4 p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg cursor-pointer">
                    <div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">
                        Opt-out automático (&ldquo;PARAR&rdquo; / &ldquo;SAIR&rdquo;) + Filtro de grupos
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Bloqueia disparos para quem pedir saída e ignora grupos (@g.us).
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={optOutEnabled}
                      onChange={(e) => setOptOutEnabled(e.target.checked)}
                      className="accent-brand-600 w-4 h-4 shrink-0"
                    />
                  </label>

                  {(evolution.optOutPhones ?? []).length > 0 && (
                    <div className="p-3 bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg space-y-2">
                      <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                        Contatos em Opt-Out ({evolution.optOutPhones?.length ?? 0})
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {(evolution.optOutPhones ?? []).map((optPhone) => (
                          <div
                            key={optPhone}
                            className="inline-flex items-center gap-2 px-2.5 py-1 bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 rounded-md text-xs font-mono-tabular"
                          >
                            <span className="text-slate-800 dark:text-slate-200">
                              {optPhone}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleRemoveOptOut(optPhone)}
                              className="text-brand-600 dark:text-brand-400 font-sans font-semibold hover:underline"
                            >
                              Liberar
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>

                <section className="xl:col-span-6 bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      Mensagens Automáticas por Status
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      Variáveis: <code className="font-mono-tabular">{'{cliente}'}</code> ·{' '}
                      <code className="font-mono-tabular">{'{numero}'}</code> ·{' '}
                      <code className="font-mono-tabular">{'{total}'}</code> ·{' '}
                      <code className="font-mono-tabular">{'{entregador}'}</code>
                    </p>
                  </div>

                  <label className="flex items-center justify-between gap-4 p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg cursor-pointer">
                    <div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">
                        Avisar cliente a cada atualização do pedido
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Disparo automático ao aceitar, preparar, finalizar ou despachar.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={autoNotifyOnStatus}
                      onChange={(e) => setAutoNotifyOnStatus(e.target.checked)}
                      className="accent-brand-600 w-4 h-4 shrink-0"
                    />
                  </label>

                  <div className="space-y-3">
                    {(
                      [
                        { key: 'pendente', label: 'Pedido Recebido (Pendente)' },
                        { key: 'preparo', label: 'Em Preparo na Cozinha' },
                        { key: 'pronto', label: 'Pronto p/ Retirada ou Coleta' },
                        { key: 'entrega', label: 'Saiu para Entrega' },
                        { key: 'finalizado', label: 'Pedido Entregue' },
                      ] as const
                    ).map((field) => (
                      <div key={field.key}>
                        <label
                          htmlFor={`cfg-tpl-${field.key}`}
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                        >
                          {field.label}
                        </label>
                        <textarea
                          id={`cfg-tpl-${field.key}`}
                          rows={2}
                          value={templates[field.key]}
                          onChange={(e) =>
                            setTemplates((prev) => ({
                              ...prev,
                              [field.key]: e.target.value,
                            }))
                          }
                          className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                        />
                      </div>
                    ))}
                  </div>

                  <div className="flex justify-end pt-1">
                    <button
                      type="submit"
                      disabled={busyAction !== null}
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg disabled:opacity-60"
                    >
                      <Save className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {busyAction === 'update_config'
                          ? 'Salvando...'
                          : 'Salvar Anti-Ban e Templates'}
                      </span>
                    </button>
                  </div>
                </section>
              </form>

              {/* Post-Closing Review & Google Link Automation */}
              <section className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Star
                        className="w-4 h-4 text-amber-500 fill-amber-500"
                        aria-hidden="true"
                      />
                      <h2 className="text-base font-bold text-slate-900 dark:text-white">
                        Avaliação Pós-Fechamento &amp; Link do Google
                      </h2>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Envia automaticamente no WhatsApp um pedido de avaliação
                      para todos os clientes que pediram no dia, após o horário
                      de fechamento da loja. O link do Google só é enviado para
                      quem ainda não avaliou lá.
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={busyAction === 'save_post_closing_review'}
                    onClick={() => {
                      const nextEnabled = !postClosingEnabled;
                      setPostClosingEnabled(nextEnabled);
                      void handleSavePostClosingReview(nextEnabled);
                    }}
                    aria-pressed={postClosingEnabled}
                    className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors shrink-0 disabled:opacity-60 ${
                      postClosingEnabled
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                        : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                    }`}
                  >
                    <Power className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {postClosingEnabled
                        ? 'Disparo Automático Ativo'
                        : 'Disparo Automático Desativado'}
                    </span>
                  </button>
                </div>

                {/* Today's schedule & eligible count preview */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Agenda de Hoje
                    </p>
                    <p className="mt-1 text-sm font-bold text-slate-900 dark:text-white font-mono-tabular">
                      {postClosingStatus?.window?.closingTimeLabel
                        ? `Fecha ${postClosingStatus.window.closingTimeLabel}${
                            postClosingStatus.window.closingSource === 'manual'
                              ? ' (manual)'
                              : ''
                          } → Dispara ${postClosingStatus.window.triggerTimeLabel}`
                        : 'Sem fechamento previsto hoje'}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {postClosingStatus?.window?.currentTimeLabel
                        ? `Agora na loja: ${postClosingStatus.window.currentTimeLabel} · `
                        : ''}
                      {postClosingStatus?.window?.closingSource === 'manual'
                        ? 'Usando horário de fechamento manual'
                        : 'Horários em Configurações → Horários'}
                    </p>
                  </div>

                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Clientes Elegíveis Hoje
                    </p>
                    <p className="mt-1 text-sm font-bold text-slate-900 dark:text-white font-mono-tabular">
                      {postClosingStatus?.eligibleTodayCount ?? 0} cliente(s)
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {postClosingStatus?.withGoogleLinkCount ?? 0} com link
                      Google ·{' '}
                      {postClosingStatus?.withoutGoogleLinkCount ?? 0} sem link
                    </p>
                  </div>

                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Enviados Hoje / Última Execução
                    </p>
                    <p className="mt-1 text-sm font-bold text-slate-900 dark:text-white font-mono-tabular">
                      {postClosingStatus?.alreadySentTodayCount ?? 0} enviado(s)
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 break-words">
                      {evolution.postClosingReview?.lastRunSummary ||
                        'Nenhum disparo registrado ainda'}
                    </p>
                  </div>
                </div>

                {postClosingStatus?.statusReason ? (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-300">
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      Status do agendador:{' '}
                    </span>
                    {postClosingStatus.statusReason}
                  </div>
                ) : null}

                {/* Timing & Google Review URL */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                  <div className="md:col-span-4 space-y-1.5">
                    <label
                      htmlFor="cfg-post-closing-delay"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Minutos após o fechamento
                    </label>
                    <input
                      id="cfg-post-closing-delay"
                      type="number"
                      min={5}
                      max={240}
                      value={postClosingDelayMin}
                      onChange={(e) =>
                        setPostClosingDelayMin(
                          Math.max(5, Math.min(240, Number(e.target.value) || 30)),
                        )
                      }
                      className="w-full px-3 py-2 text-sm font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Padrão: 30 minutos após encerrar o expediente do dia.
                    </p>
                  </div>

                  <div className="md:col-span-8 space-y-1.5">
                    <label
                      htmlFor="cfg-google-review-url"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Link de Avaliação no Google (Google Meu Negócio)
                    </label>
                    <input
                      id="cfg-google-review-url"
                      type="url"
                      value={googleReviewUrl}
                      onChange={(e) => setGoogleReviewUrl(e.target.value)}
                      placeholder="https://g.page/r/SEU-CODIGO-GOOGLE/review"
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Enviado somente para clientes que ainda não estão marcados
                      como &ldquo;Avaliou no Google&rdquo; no CRM (ou quando o
                      próprio cliente responde no WhatsApp que já avaliou).
                    </p>
                  </div>
                </div>

                {/* Templates */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="cfg-review-msg-google"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Mensagem para quem ainda NÃO avaliou no Google
                    </label>
                    <textarea
                      id="cfg-review-msg-google"
                      rows={5}
                      value={reviewMsgWithGoogle}
                      onChange={(e) => setReviewMsgWithGoogle(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Variáveis: <code className="font-mono">{'{cliente}'}</code>,{' '}
                      <code className="font-mono">{'{loja}'}</code> e{' '}
                      <code className="font-mono">{'{link_google}'}</code>.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="cfg-review-msg-no-google"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Mensagem para quem JÁ avaliou no Google (sem repetir o link)
                    </label>
                    <textarea
                      id="cfg-review-msg-no-google"
                      rows={5}
                      value={reviewMsgWithoutGoogle}
                      onChange={(e) =>
                        setReviewMsgWithoutGoogle(e.target.value)
                      }
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Variáveis: <code className="font-mono">{'{cliente}'}</code>{' '}
                      e <code className="font-mono">{'{loja}'}</code>.
                    </p>
                  </div>
                </div>

                {/* Action buttons */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleRunPostClosingReviewsNow()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg disabled:opacity-60"
                  >
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {busyAction === 'run_post_closing_reviews'
                        ? 'Disparando avaliações...'
                        : 'Disparar Agora (Clientes de Hoje)'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleSavePostClosingReview()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg disabled:opacity-60"
                  >
                    <Save className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {busyAction === 'save_post_closing_review'
                        ? 'Salvando...'
                        : 'Salvar Avaliação Pós-Fechamento'}
                    </span>
                  </button>
                </div>
              </section>

              {/* Audit Logs */}
              <section className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Auditoria de Eventos e Disparos WhatsApp
                  </h2>
                  <span className="text-xs font-mono-tabular text-slate-500">
                    {state.whatsappLogs.length} registros
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 px-5">Hora</th>
                        <th className="py-2.5 px-4">Cliente / Telefone</th>
                        <th className="py-2.5 px-4">Evento</th>
                        <th className="py-2.5 px-4">Mensagem</th>
                        <th className="py-2.5 px-5 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                      {state.whatsappLogs.slice(0, 15).map((log) => (
                        <tr
                          key={log.id}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                        >
                          <td className="py-3 px-5 font-mono-tabular text-slate-500 whitespace-nowrap">
                            {formatTimeBR(log.timestamp)}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-medium text-slate-900 dark:text-white">
                              {log.customerName}
                            </div>
                            <div className="font-mono-tabular text-slate-500">
                              {log.phone}
                            </div>
                          </td>
                          <td className="py-3 px-4 font-mono-tabular text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            <div>
                              {log.direction === 'inbound' ? 'Entrada' : 'Saída'} ·{' '}
                              {log.event}
                            </div>
                            {log.delayMs ? (
                              <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                                <Clock className="w-3 h-3" aria-hidden="true" />
                                <span>Digitação {(log.delayMs / 1000).toFixed(1)}s</span>
                              </div>
                            ) : null}
                          </td>
                          <td className="py-3 px-4 max-w-md text-slate-700 dark:text-slate-300">
                            <p className="line-clamp-2">{log.message}</p>
                          </td>
                          <td className="py-3 px-5 text-right font-medium whitespace-nowrap">
                            <span
                              className={
                                log.status === 'enviada' || log.status === 'recebida'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : log.status === 'erro'
                                    ? 'text-red-700 dark:text-red-400'
                                    : 'text-slate-600 dark:text-slate-400'
                              }
                            >
                              {log.status === 'enviada'
                                ? 'Enviada'
                                : log.status === 'recebida'
                                  ? 'Recebida'
                                  : log.status === 'erro'
                                    ? 'Erro'
                                    : 'Simulada'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {/* TAB 4: CREDENCIAIS & APIS (OPENAI, EVOLUTION API & GOOGLE MAPS) */}
          {activeTab === 'apis' && (
            <section className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-brand-600 dark:text-brand-400" aria-hidden="true" />
                    <span>Credenciais de APIs (OpenAI & Evolution API)</span>
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Configure suas chaves diretamente pelo painel administrativo. Elas ficam armazenadas apenas no servidor, sem precisar editar arquivos .env.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 text-xs shrink-0">
                  <span
                    className={`font-semibold ${
                      envStatus.openAiConfigured
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-500'
                    }`}
                  >
                    OpenAI: {envStatus.openAiConfigured ? 'Conectada' : 'Não configurada'}
                  </span>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span
                    className={`font-semibold ${
                      envStatus.evolutionConfigured
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-500'
                    }`}
                  >
                    Evolution: {envStatus.evolutionConfigured ? 'Configurada' : 'Simulador'}
                  </span>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                    Mapas: OpenStreetMap (Grátis)
                  </span>
                </div>
              </div>

              <form
                onSubmit={handleSaveApiCredentials}
                className="grid grid-cols-1 lg:grid-cols-2 gap-6"
              >
                <div className="p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                      OpenAI (Atendente {assistantName || 'Brenda'})
                    </h3>
                    {envStatus.openAiConfigured && (
                      <span className="text-[11px] font-mono-tabular text-emerald-700 dark:text-emerald-400">
                        Ativa: {envStatus.openAiKeyPreview}
                      </span>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="cfg-openai-key"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      OpenAI API Key
                    </label>
                    <input
                      id="cfg-openai-key"
                      type="password"
                      value={openAiApiKeyInput}
                      onChange={(e) => setOpenAiApiKeyInput(e.target.value)}
                      placeholder={
                        envStatus.openAiConfigured
                          ? `Salva (${envStatus.openAiKeyPreview}) — digite para substituir`
                          : 'sk-proj-...'
                      }
                      className="w-full px-3 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="cfg-openai-model"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Modelo OpenAI
                    </label>
                    <select
                      id="cfg-openai-model"
                      value={openAiModelInput}
                      onChange={(e) => setOpenAiModelInput(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                    >
                      <option value="gpt-4o-mini">gpt-4o-mini (Rápido e econômico)</option>
                      <option value="gpt-4o">gpt-4o (Máxima precisão)</option>
                      <option value="gpt-4.1-mini">gpt-4.1-mini</option>
                      <option value="gpt-4.1">gpt-4.1</option>
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => handleTestApiConnection('test_openai')}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                    >
                      {busyAction === 'test_openai' ? 'Testando...' : 'Testar OpenAI'}
                    </button>
                    {envStatus.openAiConfigured && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          handleSaveApiCredentials(undefined, { clearOpenAiKey: true })
                        }
                        className="px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg"
                      >
                        Remover chave
                      </button>
                    )}
                  </div>
                </div>

                <div className="p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                      Servidor Evolution API v2
                    </h3>
                    {envStatus.evolutionConfigured && (
                      <span className="text-[11px] font-mono-tabular text-emerald-700 dark:text-emerald-400">
                        Chave: {envStatus.evolutionKeyPreview}
                      </span>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="cfg-evo-url"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      URL Base da Evolution API
                    </label>
                    <input
                      id="cfg-evo-url"
                      type="url"
                      value={evolutionApiUrlInput}
                      onChange={(e) => setEvolutionApiUrlInput(e.target.value)}
                      placeholder="https://api.seudominio.com"
                      className="w-full px-3 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="cfg-evo-key"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Global API Key (apikey)
                    </label>
                    <input
                      id="cfg-evo-key"
                      type="password"
                      value={evolutionApiKeyInput}
                      onChange={(e) => setEvolutionApiKeyInput(e.target.value)}
                      placeholder={
                        envStatus.evolutionKeyPreview
                          ? `Salva (${envStatus.evolutionKeyPreview}) — digite para substituir`
                          : 'Cole a Global API Key da sua Evolution API'
                      }
                      className="w-full px-3 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => handleTestApiConnection('test_evolution')}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                    >
                      {busyAction === 'test_evolution'
                        ? 'Testando...'
                        : 'Testar Evolution API'}
                    </button>
                    {envStatus.evolutionKeyPreview && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          handleSaveApiCredentials(undefined, { clearEvolutionKey: true })
                        }
                        className="px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg"
                      >
                        Remover chave
                      </button>
                    )}
                  </div>
                </div>

                {/* OpenStreetMap + OSRM 100% Free Maps & Routing Card */}
                <div className="lg:col-span-2 p-4 bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-800/60 rounded-xl space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                      Mapas, Cálculo de Frete por KM e Rotas do Motoboy — 100% Gratuito
                    </h3>
                    <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                      Ativo · OpenStreetMap + OSRM (R$ 0)
                    </span>
                  </div>
                  <p className="text-[11px] text-emerald-800/90 dark:text-emerald-300/90 leading-relaxed">
                    O mapa visual, o cálculo automático de distância por km e a otimização de rotas com múltiplas paradas funcionam gratuitamente via OpenStreetMap e OSRM, sem precisar de chave paga ou cartão cadastrado. O motoboy também pode abrir a navegação por voz gratuitamente no Google Maps ou Waze do celular.
                  </p>
                </div>

                <div className="lg:col-span-2 flex justify-end">
                  <button
                    type="submit"
                    disabled={busyAction !== null}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg disabled:opacity-60"
                  >
                    <Save className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {busyAction === 'save_api_credentials'
                        ? 'Salvando...'
                        : 'Salvar Credenciais das APIs'}
                    </span>
                  </button>
                </div>
              </form>
            </section>
          )}

          {activeTab === 'dados' && onResetWorkspace && (
            <section className="space-y-6">
              <div className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
                <div className="flex items-start gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                  <AlertTriangle
                    className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      Zerar dados para começar um novo restaurante
                    </h2>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      Remove pedidos, clientes, pontos de fidelidade, financeiro, desperdícios, movimentações de estoque e histórico do WhatsApp para iniciar uma operação limpa. Seus logins, cargos e credenciais de API continuam preservados.
                    </p>
                  </div>
                </div>

                {/* Contadores atuais */}
                <div className="grid grid-cols-2 sm:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 bg-slate-50/60 dark:bg-slate-900/40">
                  <div className="p-3.5">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Pedidos
                    </p>
                    <p className="mt-0.5 text-lg font-bold font-mono-tabular text-slate-900 dark:text-white">
                      {state.orders.length}
                    </p>
                  </div>
                  <div className="p-3.5">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Clientes CRM
                    </p>
                    <p className="mt-0.5 text-lg font-bold font-mono-tabular text-slate-900 dark:text-white">
                      {state.customers.length}
                    </p>
                  </div>
                  <div className="p-3.5">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Pratos / Insumos
                    </p>
                    <p className="mt-0.5 text-lg font-bold font-mono-tabular text-slate-900 dark:text-white">
                      {state.menuItems.length} / {state.ingredients.length}
                    </p>
                  </div>
                  <div className="p-3.5">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Lançamentos / Equipe
                    </p>
                    <p className="mt-0.5 text-lg font-bold font-mono-tabular text-slate-900 dark:text-white">
                      {state.financialEntries.length} /{' '}
                      {state.employees.length + state.couriers.length}
                    </p>
                  </div>
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!onResetWorkspace) return;
                    setResettingWorkspace(true);
                    setFeedback(null);
                    try {
                      const res = await onResetWorkspace({
                        mode: 'clean',
                        storeName: resetStoreName.trim() || store.name,
                        clearCatalogAndStock,
                        clearTeam,
                        confirmText: resetConfirmInput.trim(),
                      });
                      if (!res.ok) {
                        setFeedback({
                          type: 'error',
                          message:
                            res.error || 'Não foi possível zerar os dados.',
                        });
                        return;
                      }
                      if (resetStoreName.trim()) {
                        setName(resetStoreName.trim());
                      }
                      setResetConfirmInput('');
                      setConfirmRestoreDemo(false);
                      setFeedback({
                        type: 'ok',
                        message:
                          'Dados zerados com sucesso. O sistema está limpo e pronto para iniciar a nova operação.',
                      });
                    } finally {
                      setResettingWorkspace(false);
                    }
                  }}
                  className="space-y-4"
                >
                  <div>
                    <label
                      htmlFor="reset-store-name"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Nome do novo restaurante / loja
                    </label>
                    <input
                      id="reset-store-name"
                      type="text"
                      value={resetStoreName}
                      onChange={(e) => setResetStoreName(e.target.value)}
                      placeholder="Ex.: Bella Bistrô"
                      className="w-full max-w-md px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="space-y-2.5 pt-1">
                    <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      O que limpar além de pedidos, financeiro, CRM e desperdícios:
                    </p>

                    <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={clearCatalogAndStock}
                        onChange={(e) =>
                          setClearCatalogAndStock(e.target.checked)
                        }
                        className="mt-0.5 rounded border-slate-300 dark:border-slate-700 text-brand-600 focus:ring-brand-500"
                      />
                      <span>
                        <strong className="font-semibold text-slate-900 dark:text-white">
                          Zerar Cardápio, Categorias, Cupons e Insumos de Estoque
                        </strong>{' '}
                        (desmarque se você já cadastrou seus próprios pratos e quer mantê-los)
                      </span>
                    </label>

                    <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={clearTeam}
                        onChange={(e) => setClearTeam(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300 dark:border-slate-700 text-brand-600 focus:ring-brand-500"
                      />
                      <span>
                        <strong className="font-semibold text-slate-900 dark:text-white">
                          Zerar Funcionários, Entregadores e Modelos de Checklists
                        </strong>{' '}
                        (os logins em Acessos e Cargos permanecem ativos)
                      </span>
                    </label>
                  </div>

                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                    <div>
                      <label
                        htmlFor="reset-confirm-input"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Confirmação de segurança: digite{' '}
                        <span className="font-mono-tabular font-bold text-red-700 dark:text-red-400">
                          ZERAR
                        </span>{' '}
                        abaixo
                      </label>
                      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                        <input
                          id="reset-confirm-input"
                          type="text"
                          value={resetConfirmInput}
                          onChange={(e) => setResetConfirmInput(e.target.value)}
                          placeholder="Digite ZERAR"
                          className="w-full sm:w-56 px-3 py-2 text-sm font-mono-tabular uppercase bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                        />
                        <button
                          type="submit"
                          disabled={
                            resettingWorkspace ||
                            resetConfirmInput.trim().toUpperCase() !== 'ZERAR'
                          }
                          className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {resettingWorkspace
                              ? 'Zerando sistema...'
                              : 'Zerar Dados e Começar do Zero'}
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>
                </form>
              </div>

              <div className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Restaurar dados de demonstração
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Caso queira recarregar os pratos, pedidos e lançamentos de exemplo para testes ou treinamento da equipe.
                  </p>
                </div>

                {confirmRestoreDemo ? (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={resettingWorkspace}
                      onClick={async () => {
                        if (!onResetWorkspace) return;
                        setResettingWorkspace(true);
                        setFeedback(null);
                        try {
                          const res = await onResetWorkspace({
                            mode: 'demo',
                            clearCatalogAndStock: false,
                            clearTeam: false,
                            confirmText: 'DEMO',
                          });
                          if (!res.ok) {
                            setFeedback({
                              type: 'error',
                              message:
                                res.error ||
                                'Não foi possível restaurar os dados de exemplo.',
                            });
                            return;
                          }
                          setConfirmRestoreDemo(false);
                          setFeedback({
                            type: 'ok',
                            message:
                              'Dados de demonstração restaurados com sucesso.',
                          });
                        } finally {
                          setResettingWorkspace(false);
                        }
                      }}
                      className="px-3.5 py-2 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg whitespace-nowrap"
                    >
                      Confirmar Restauração
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRestoreDemo(false)}
                      className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={resettingWorkspace}
                    onClick={() => setConfirmRestoreDemo(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap shrink-0 self-start sm:self-auto"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Restaurar Demonstração</span>
                  </button>
                )}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
