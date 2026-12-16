'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Calendar,
  Check,
  Clock,
  Flame,
  History,
  Minus,
  Navigation,
  Percent,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { formatCurrencyBRL, ORDER_SOURCE_LABEL } from '@/lib/formatters';
import { authFetch } from '@/lib/auth-client';
import {
  calculateDeliveryQuote,
  computePaymentFee,
  findPaymentMethodConfig,
  formatPaymentFeeTag,
  getStorePaymentMethods,
} from '@/lib/delivery-pricing';
import {
  getCuratedNeighborhoodsForCity,
  isLegacySaoPauloSeedNeighborhoods,
  isSameCity,
  parseStoreLocation,
} from '@/lib/brazil-cities';
import {
  formatMenuItemDaysLabel,
  getStoreAvailability,
  isMenuItemAvailableOnDay,
  normalizeMenuItemDays,
} from '@/lib/store-hours';
import {
  computeRewardDiscountOnOrder,
  findCustomerByPhone,
  formatPhoneBR,
  getAvailableRewardsForCustomer,
  getBillingCycleLabel,
  isRecurringBillingCustomer,
  normalizePhoneDigits,
} from '@/lib/crm-engine';
import { ProductCustomizeModal } from '@/components/ProductCustomizeModal';
import type {
  CrmCustomer,
  DeliveryMode,
  DeliveryStoreState,
  LoyaltyReward,
  LoyaltyTransaction,
  MenuItem,
  Order,
  OrderItem,
  OrderPaymentStatus,
  OrderPriority,
  OrderSource,
  OrderStatus,
  PaymentMethod,
  StockIngredient,
  StockMovement,
  WhatsappLog,
} from '@/types/delivery';
import type { OrderCreatedSideEffects } from '@/components/CartCheckoutDrawer';

interface ManualOrderModalProps {
  open: boolean;
  onClose: () => void;
  state: DeliveryStoreState;
  preselectedCustomer?: CrmCustomer | null;
  initialRetroactive?: boolean;
  onOrderCreated: (order: Order, sideEffects?: OrderCreatedSideEffects) => void;
}

function toLocalDateInput(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toLocalTimeInput(date: Date): string {
  const h = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${h}:${min}`;
}

function getDefaultRetroDate(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return toLocalDateInput(d);
}

function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function getCartItemSignature(item: OrderItem): string {
  const addonsKey = [...(item.selectedAddons ?? [])]
    .map((a) => `${a.groupId}:${a.optionId}`)
    .sort()
    .join('|');
  const noteKey = (item.notes ?? '').trim().toLowerCase();
  return `${item.menuItemId}::${addonsKey}::${noteKey}`;
}

function formatMenuItemVariantPreview(item: MenuItem): {
  priceSummary: string;
  extraGroupsCount: number;
} {
  const basePrice = item.promoPrice ?? item.price;
  const groups = item.addonGroups ?? [];
  if (groups.length === 0) {
    return {
      priceSummary: formatCurrencyBRL(basePrice),
      extraGroupsCount: 0,
    };
  }

  const sizeGroup =
    groups.find((g) =>
      /tamanho|por[cç][aã]o|marmita|peso|medida/i.test(g.title),
    ) ??
    groups.find(
      (g) =>
        g.required &&
        Math.max(1, g.maxSelect || 1) === 1 &&
        g.options.some((o) => o.available && o.price > 0),
    );

  if (sizeGroup) {
    const availOpts = sizeGroup.options.filter((o) => o.available);
    if (availOpts.length > 0) {
      const summary = availOpts
        .map((opt) => `${opt.name}: ${formatCurrencyBRL(basePrice + opt.price)}`)
        .join(' · ');
      return {
        priceSummary: summary,
        extraGroupsCount: Math.max(0, groups.length - 1),
      };
    }
  }

  return {
    priceSummary: formatCurrencyBRL(basePrice),
    extraGroupsCount: groups.length,
  };
}

export function ManualOrderModal({
  open,
  onClose,
  state,
  preselectedCustomer,
  initialRetroactive = false,
  onOrderCreated,
}: ManualOrderModalProps) {
  const [isRetroactive, setIsRetroactive] = useState(initialRetroactive);
  const [retroDate, setRetroDate] = useState<string>(() => getDefaultRetroDate());
  const [retroTime, setRetroTime] = useState<string>('12:30');
  const [retroStatus, setRetroStatus] = useState<OrderStatus>('finalizado');
  const [retroCourierId, setRetroCourierId] = useState<string>('');
  const [retroNote, setRetroNote] = useState<string>('');
  const [deductStock, setDeductStock] = useState<boolean>(false);
  const [platformFeeMode, setPlatformFeeMode] = useState<'fixed' | 'percent'>('fixed');
  const [platformFeeInput, setPlatformFeeInput] = useState<string>('');
  const [platformFeeNote, setPlatformFeeNote] = useState<string>('');

  const [source, setSource] = useState<OrderSource>('balcao');
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>('entrega');
  const [tableNumber, setTableNumber] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [crmSearch, setCrmSearch] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [nameDropdownOpen, setNameDropdownOpen] = useState(false);
  const [phoneDropdownOpen, setPhoneDropdownOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const [address, setAddress] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const configuredPaymentMethods = useMemo(
    () => getStorePaymentMethods(state.store),
    [state.store],
  );
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(
    () =>
      getStorePaymentMethods(state.store).find((m) => m.enabled)?.id ??
      getStorePaymentMethods(state.store)[0]?.id ??
      'pix',
  );
  const [paymentStatus, setPaymentStatus] = useState<OrderPaymentStatus>(
    initialRetroactive ? 'pago' : 'pendente',
  );
  const [priority, setPriority] = useState<OrderPriority>('normal');
  const [priorityReason, setPriorityReason] = useState('');
  const [notes, setNotes] = useState('');
  const [selectedRewardId, setSelectedRewardId] = useState<string>('');
  const [saveToCrm, setSaveToCrm] = useState(true);
  const [cartItems, setCartItems] = useState<OrderItem[]>([]);
  const [customizingItem, setCustomizingItem] = useState<MenuItem | null>(null);
  const [menuSearch, setMenuSearch] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [distanceKm, setDistanceKm] = useState<number | null>(null);
  const [calculatingDist, setCalculatingDist] = useState(false);
  const [distanceHint, setDistanceHint] = useState<string | null>(null);

  const applyCustomerToForm = (customer: CrmCustomer | null) => {
    setNameDropdownOpen(false);
    setPhoneDropdownOpen(false);
    setHighlightedIdx(0);
    if (!customer) {
      setSelectedCustomerId('');
      setSelectedRewardId('');
      return;
    }
    setSelectedCustomerId(customer.id);
    setCustomerName(customer.name);
    setCustomerPhone(customer.phone);
    setAddress(customer.address || '');
    setNeighborhood(customer.neighborhood || '');
    setNotes(customer.notes || '');
    setSelectedRewardId('');
    setDistanceKm(null);
    setDistanceHint(null);
    if (isRecurringBillingCustomer(customer)) {
      setPaymentStatus('pendente');
    }
  };

  useEffect(() => {
    if (open) {
      setIsRetroactive(initialRetroactive);
      setPaymentStatus(initialRetroactive ? 'pago' : 'pendente');
      setError('');
      if (initialRetroactive) {
        setRetroDate(getDefaultRetroDate());
        setRetroTime('12:30');
        setRetroStatus('finalizado');
        setDeductStock(false);
        setPlatformFeeMode('fixed');
        setPlatformFeeInput('');
        setPlatformFeeNote('');
      }
    }
  }, [open, initialRetroactive]);

  useEffect(() => {
    if (open && preselectedCustomer) {
      applyCustomerToForm(preselectedCustomer);
    }
  }, [open, preselectedCustomer]);

  const storeLoc = useMemo(() => parseStoreLocation(state.store), [state.store]);
  const [cityNeighborhoodList, setCityNeighborhoodList] = useState<string[]>(() =>
    getCuratedNeighborhoodsForCity(storeLoc.city),
  );

  useEffect(() => {
    if (!open || !storeLoc.city) return;
    let cancelled = false;
    const params = new URLSearchParams({ city: storeLoc.city });
    if (storeLoc.state) params.set('uf', storeLoc.state);
    fetch(`/api/maps/neighborhoods?${params.toString()}`)
      .then((res) => res.json())
      .then((data: { ok?: boolean; neighborhoods?: string[] }) => {
        if (!cancelled && data?.ok && Array.isArray(data.neighborhoods)) {
          setCityNeighborhoodList(data.neighborhoods);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, storeLoc.city, storeLoc.state]);

  const neighborhoodOptions = useMemo(() => {
    const useStoreRules =
      Array.isArray(state.store.neighborhoodFees) &&
      state.store.neighborhoodFees.length > 0 &&
      !(
        storeLoc.city &&
        !isSameCity(storeLoc.city, 'São Paulo') &&
        isLegacySaoPauloSeedNeighborhoods(state.store.neighborhoodFees)
      );
    const list = useStoreRules
      ? state.store.neighborhoodFees!.map((r) => r.neighborhood)
      : cityNeighborhoodList;
    return Array.from(new Set(list.filter((n) => n.trim().length > 0)));
  }, [state.store.neighborhoodFees, storeLoc.city, cityNeighborhoodList]);

  const customers = state.customers ?? [];
  const currentDayIndex = useMemo(
    () => getStoreAvailability(state.store).currentDayIndex,
    [state.store],
  );

  const filteredCrmCustomers = useMemo(() => {
    const q = normalizeSearchText(crmSearch);
    const digits = normalizePhoneDigits(crmSearch);
    if (!q) return customers;
    return customers.filter(
      (c) =>
        normalizeSearchText(c.name).includes(q) ||
        (digits.length >= 2 && normalizePhoneDigits(c.phone).includes(digits)) ||
        normalizeSearchText(c.neighborhood).includes(q),
    );
  }, [customers, crmSearch]);

  const nameSuggestions = useMemo(() => {
    const q = normalizeSearchText(customerName);
    const qDigits = normalizePhoneDigits(customerName);
    const base = !q
      ? customers.slice(0, 6)
      : customers.filter(
          (c) =>
            normalizeSearchText(c.name).includes(q) ||
            (qDigits.length >= 3 &&
              normalizePhoneDigits(c.phone).includes(qDigits)) ||
            normalizeSearchText(c.neighborhood).includes(q) ||
            normalizeSearchText(c.address).includes(q),
        );
    return base.slice(0, 7);
  }, [customers, customerName]);

  const phoneSuggestions = useMemo(() => {
    const digits = normalizePhoneDigits(customerPhone);
    if (digits.length < 2) return [];
    return customers
      .filter((c) => normalizePhoneDigits(c.phone).includes(digits))
      .slice(0, 6);
  }, [customers, customerPhone]);

  const matchedCustomer = useMemo(() => {
    if (selectedCustomerId) {
      return customers.find((c) => c.id === selectedCustomerId) ?? null;
    }
    return findCustomerByPhone(customers, customerPhone) ?? null;
  }, [customers, selectedCustomerId, customerPhone]);

  const eligibleRewards = useMemo(() => {
    if (!matchedCustomer) return [];
    return getAvailableRewardsForCustomer(
      matchedCustomer.pointsBalance,
      state.loyaltyRewards,
    );
  }, [matchedCustomer, state.loyaltyRewards]);

  const selectedReward = useMemo(() => {
    if (!selectedRewardId) return undefined;
    return eligibleRewards.find((r) => r.id === selectedRewardId);
  }, [eligibleRewards, selectedRewardId]);

  const filteredMenuItems = useMemo(() => {
    const q = normalizeSearchText(menuSearch);
    if (!q) return state.menuItems;
    return state.menuItems.filter(
      (item) =>
        normalizeSearchText(item.name).includes(q) ||
        normalizeSearchText(item.description ?? '').includes(q),
    );
  }, [state.menuItems, menuSearch]);

  const selectedItems: OrderItem[] = cartItems;

  if (!open) return null;

  const subtotal = selectedItems.reduce((sum, i) => sum + i.totalPrice, 0);
  const quote = calculateDeliveryQuote({
    store: state.store,
    subtotal,
    deliveryMode,
    neighborhood,
    distanceKm,
    destinationAddress: address,
  });

  const rewardEffect = computeRewardDiscountOnOrder({
    reward: selectedReward,
    subtotal,
    deliveryFee: quote.deliveryFee,
  });

  const deliveryFee = rewardEffect.freeDelivery ? 0 : quote.deliveryFee;
  const rewardDiscount = rewardEffect.freeDelivery ? 0 : rewardEffect.discount;
  const baseTotal = Math.max(
    0,
    Number((subtotal + deliveryFee - rewardDiscount).toFixed(2)),
  );
  const selectedPaymentConfig =
    configuredPaymentMethods.find((m) => m.id === paymentMethod) ??
    findPaymentMethodConfig(state.store, paymentMethod);
  const paymentFeeCalc = computePaymentFee(baseTotal, selectedPaymentConfig);
  const total = Number((baseTotal + paymentFeeCalc.customerSurcharge).toFixed(2));
  const isMarketplaceSource =
    source === 'ifood' || source === '99food' || source === 'outra_plataforma';
  const parsedPlatformFeeValue = Number(
    platformFeeInput.replace(',', '.').trim(),
  );
  const hasValidPlatformFee =
    (isRetroactive || isMarketplaceSource) &&
    Number.isFinite(parsedPlatformFeeValue) &&
    parsedPlatformFeeValue > 0;
  const platformFeePercent =
    hasValidPlatformFee && platformFeeMode === 'percent'
      ? Math.min(100, Number(parsedPlatformFeeValue.toFixed(2)))
      : undefined;
  const platformFeeAmount = hasValidPlatformFee
    ? Math.min(
        total,
        platformFeeMode === 'percent'
          ? Number(((baseTotal * (platformFeePercent ?? 0)) / 100).toFixed(2))
          : Number(parsedPlatformFeeValue.toFixed(2)),
      )
    : 0;
  const netTotalForStore = Math.max(
    0,
    Number((paymentFeeCalc.netTotal - platformFeeAmount).toFixed(2)),
  );

  const handleAddOrderItem = (newItem: OrderItem) => {
    const newSig = getCartItemSignature(newItem);
    setCartItems((prev) => {
      const idx = prev.findIndex((i) => getCartItemSignature(i) === newSig);
      if (idx === -1) {
        return [...prev, newItem];
      }
      const existing = prev[idx];
      const nextQty = existing.quantity + newItem.quantity;
      const updated: OrderItem = {
        ...existing,
        quantity: nextQty,
        totalPrice: Number((existing.unitPrice * nextQty).toFixed(2)),
      };
      return prev.map((entry, i) => (i === idx ? updated : entry));
    });
  };

  const updateSimpleItemQty = (item: MenuItem, delta: number) => {
    const unit = item.promoPrice ?? item.price;
    setCartItems((prev) => {
      const idx = prev.findIndex(
        (entry) =>
          entry.menuItemId === item.id &&
          (entry.selectedAddons?.length ?? 0) === 0 &&
          !entry.notes,
      );
      if (idx === -1) {
        if (delta <= 0) return prev;
        return [
          ...prev,
          {
            id: `manual-${item.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            menuItemId: item.id,
            name: item.name,
            quantity: delta,
            unitPrice: unit,
            totalPrice: Number((unit * delta).toFixed(2)),
            selectedAddons: [],
          },
        ];
      }
      const existing = prev[idx];
      const nextQty = existing.quantity + delta;
      if (nextQty <= 0) {
        return prev.filter((_, i) => i !== idx);
      }
      const updated: OrderItem = {
        ...existing,
        quantity: nextQty,
        totalPrice: Number((existing.unitPrice * nextQty).toFixed(2)),
      };
      return prev.map((entry, i) => (i === idx ? updated : entry));
    });
  };

  const updateCartItemQty = (cartItemId: string, delta: number) => {
    setCartItems((prev) =>
      prev
        .map((entry) => {
          if (entry.id !== cartItemId) return entry;
          const nextQty = entry.quantity + delta;
          if (nextQty <= 0) return null;
          return {
            ...entry,
            quantity: nextQty,
            totalPrice: Number((entry.unitPrice * nextQty).toFixed(2)),
          };
        })
        .filter((entry): entry is OrderItem => entry !== null),
    );
  };

  const removeCartItem = (cartItemId: string) => {
    setCartItems((prev) => prev.filter((entry) => entry.id !== cartItemId));
  };

  const handleCalculateDistance = async () => {
    if (!address.trim()) return;
    setCalculatingDist(true);
    setDistanceHint(null);
    try {
      const fullDest = [
        address.trim(),
        neighborhood.trim(),
        storeLoc.formattedCity || storeLoc.city,
        'Brasil',
      ]
        .filter(Boolean)
        .join(', ');
      const res = await fetch('/api/maps/distance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          destinationAddress: fullDest,
          destinationStreet: address.trim(),
          neighborhood: neighborhood.trim(),
          subtotal,
          deliveryMode: 'entrega',
          storeOverride: state.store,
        }),
      });
      const data = await res.json();
      if (data?.ok && data.cityBlocked) {
        setDistanceKm(null);
        setDistanceHint(
          data.cityBlockedReason ||
            `Entregamos apenas em ${storeLoc.formattedCity || storeLoc.city}.`,
        );
      } else if (data?.ok && typeof data.distanceKm === 'number') {
        setDistanceKm(data.distanceKm);
        setDistanceHint(`${data.distanceKm.toFixed(1)} km · ${data.matchedRuleLabel}`);
      } else {
        setDistanceHint(data?.apiError || 'Aplicando taxa padrão.');
      }
    } catch {
      setDistanceHint('Aplicando taxa padrão.');
    } finally {
      setCalculatingDist(false);
    }
  };

  const todayDateInput = toLocalDateInput(new Date());

  const applyRetroPreset = (daysAgo: number, fallbackTime?: string) => {
    const d = new Date();
    if (daysAgo === 0) {
      d.setHours(Math.max(0, d.getHours() - 1));
      setRetroDate(toLocalDateInput(d));
      setRetroTime(toLocalTimeInput(d));
    } else {
      d.setDate(d.getDate() - daysAgo);
      setRetroDate(toLocalDateInput(d));
      if (fallbackTime) setRetroTime(fallbackTime);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError('');
    if (selectedItems.length === 0) {
      setError('Adicione ao menos 1 prato para criar a comanda.');
      return;
    }
    if (deliveryMode === 'entrega' && quote.cityBlocked) {
      setError(
        quote.cityBlockedReason ||
          `Entregamos apenas em ${storeLoc.formattedCity || storeLoc.city}.`,
      );
      return;
    }

    let retroactiveIso: string | undefined;
    if (isRetroactive) {
      if (!retroDate || !retroTime) {
        setError('Informe a data e o horário da comanda retroativa.');
        return;
      }
      const parsed = new Date(`${retroDate}T${retroTime}:00`);
      if (Number.isNaN(parsed.getTime())) {
        setError('Data ou horário retroativo inválido.');
        return;
      }
      if (parsed.getTime() > Date.now() + 5 * 60 * 1000) {
        setError('A data e o horário do lançamento retroativo não podem ser futuros.');
        return;
      }
      retroactiveIso = parsed.toISOString();
    }

    setSubmitting(true);
    try {
      const res = await authFetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source,
          customerId: matchedCustomer?.id,
          customerName,
          customerPhone,
          address:
            deliveryMode === 'retirada'
              ? 'Retirada no Balcão'
              : deliveryMode === 'salao'
                ? tableNumber.trim()
                  ? `Salão · ${tableNumber.trim()}`
                  : 'Almoço no Salão'
                : address,
          neighborhood:
            deliveryMode === 'retirada' || deliveryMode === 'salao'
              ? storeLoc.neighborhood || storeLoc.city || state.store.neighborhood
              : neighborhood,
          city: deliveryMode === 'entrega' ? storeLoc.city || undefined : undefined,
          deliveryMode,
          tableNumber:
            deliveryMode === 'salao' && tableNumber.trim()
              ? tableNumber.trim()
              : undefined,
          paymentMethod,
          paymentStatus,
          distanceKm:
            deliveryMode === 'entrega' && distanceKm !== null ? distanceKm : undefined,
          deliveryFee,
          loyaltyRewardId: selectedReward?.id,
          saveToCrm,
          priority: isRetroactive ? 'normal' : priority,
          priorityReason:
            !isRetroactive && priority === 'prioritario'
              ? priorityReason.trim() || 'Pedido marcado como prioritário'
              : undefined,
          notes,
          items: selectedItems,
          ...(platformFeeAmount > 0
            ? {
                platformFeeAmount,
                platformFeePercent,
                platformFeeNote: platformFeeNote.trim() || undefined,
              }
            : {}),
          ...(isRetroactive
            ? {
                retroactive: true,
                retroactiveDate: retroactiveIso,
                retroactiveStatus: retroStatus,
                retroactiveNote: retroNote.trim() || undefined,
                courierId:
                  deliveryMode === 'entrega' && retroCourierId
                    ? retroCourierId
                    : undefined,
                deductStock,
                skipWhatsappNotification: true,
              }
            : {}),
        }),
      });
      const payload = (await res.json()) as {
        ok: boolean;
        order?: Order;
        whatsappLog?: WhatsappLog | null;
        stockMovements?: StockMovement[];
        ingredients?: StockIngredient[];
        customers?: CrmCustomer[];
        loyaltyRewards?: LoyaltyReward[];
        loyaltyTransactions?: LoyaltyTransaction[];
        customerPointsEarned?: number;
        error?: string;
      };
      if (!res.ok || !payload.order) {
        setError(payload.error ?? 'Erro ao registrar comanda.');
        setSubmitting(false);
        return;
      }

      onOrderCreated(payload.order, {
        whatsappLog: payload.whatsappLog,
        stockMovements: payload.stockMovements,
        ingredients: payload.ingredients,
        customers: payload.customers,
        loyaltyRewards: payload.loyaltyRewards,
        loyaltyTransactions: payload.loyaltyTransactions,
        customerPointsEarned: payload.customerPointsEarned,
      });
      setCartItems([]);
      setCustomizingItem(null);
      setMenuSearch('');
      setSelectedCustomerId('');
      setSelectedRewardId('');
      setCrmSearch('');
      setCustomerName('');
      setCustomerPhone('');
      setAddress('');
      setNeighborhood('');
      setPriority('normal');
      setPriorityReason('');
      setNotes('');
      setTableNumber('');
      setRetroNote('');
      setRetroCourierId('');
      setPlatformFeeMode('fixed');
      setPlatformFeeInput('');
      setPlatformFeeNote('');
      setPaymentStatus('pendente');
      onClose();
    } catch {
      setError('Falha ao salvar comanda.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manual-order-title"
    >
      <div
        className="fixed inset-0 bg-slate-950/55"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-2xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div>
            <h2
              id="manual-order-title"
              className="text-base font-bold text-slate-900 dark:text-white"
            >
              {isRetroactive
                ? 'Lançar Comanda Retroativa'
                : 'Novo Pedido Manual (Balcão / CRM / WhatsApp)'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isRetroactive
                ? 'Registre comandas de datas anteriores para manter caixa, relatórios financeiros e histórico do CRM sempre completos.'
                : 'Selecione um cliente cadastrado no CRM para preencher dados e resgatar prêmios, ou cadastre um novo.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar pedido manual"
            className="p-2 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto p-6 space-y-5">
            {/* Launch Mode Switcher: Current vs Retroactive Comanda */}
            <div className="space-y-3">
              <div
                role="group"
                aria-label="Tipo de lançamento"
                className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl"
              >
                <button
                  type="button"
                  onClick={() => {
                    setIsRetroactive(false);
                    setPaymentStatus('pendente');
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    !isRetroactive
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Pedido Atual (Agora)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsRetroactive(true);
                    setPaymentStatus('pago');
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    isRetroactive
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <History className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Comanda Retroativa</span>
                </button>
              </div>

              {isRetroactive && (
                <div className="p-4 rounded-xl border border-amber-300 dark:border-amber-800/80 bg-amber-50/70 dark:bg-amber-950/30 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-amber-950 dark:text-amber-200 inline-flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" aria-hidden="true" />
                      <span>Data, Horário e Controle da Comanda Retroativa</span>
                    </span>
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={() => applyRetroPreset(0)}
                        className="px-2 py-0.5 text-[11px] font-medium bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40 rounded-md whitespace-nowrap"
                      >
                        Hoje (mais cedo)
                      </button>
                      <button
                        type="button"
                        onClick={() => applyRetroPreset(1, '12:30')}
                        className="px-2 py-0.5 text-[11px] font-medium bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40 rounded-md whitespace-nowrap"
                      >
                        Ontem
                      </button>
                      <button
                        type="button"
                        onClick={() => applyRetroPreset(2, '12:30')}
                        className="px-2 py-0.5 text-[11px] font-medium bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40 rounded-md whitespace-nowrap"
                      >
                        Anteontem
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label
                        htmlFor="retro-date"
                        className="block text-[11px] font-medium text-amber-950 dark:text-amber-200 mb-1"
                      >
                        Data da Comanda
                      </label>
                      <input
                        id="retro-date"
                        type="date"
                        required={isRetroactive}
                        max={todayDateInput}
                        value={retroDate}
                        onChange={(e) => setRetroDate(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 rounded-lg text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="retro-time"
                        className="block text-[11px] font-medium text-amber-950 dark:text-amber-200 mb-1"
                      >
                        Horário
                      </label>
                      <div className="relative">
                        <Clock
                          className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          id="retro-time"
                          type="time"
                          required={isRetroactive}
                          value={retroTime}
                          onChange={(e) => setRetroTime(e.target.value)}
                          className="w-full pl-8 pr-2.5 py-1.5 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 rounded-lg text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>
                    <div>
                      <label
                        htmlFor="retro-status"
                        className="block text-[11px] font-medium text-amber-950 dark:text-amber-200 mb-1"
                      >
                        Status da Comanda
                      </label>
                      <select
                        id="retro-status"
                        value={retroStatus}
                        onChange={(e) =>
                          setRetroStatus(e.target.value as OrderStatus)
                        }
                        className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 rounded-lg text-slate-900 dark:text-slate-100"
                      >
                        <option value="finalizado">Finalizado (Concluído)</option>
                        <option value="pendente">Pendente</option>
                        <option value="preparo">Em Preparo</option>
                        <option value="pronto">Pronto</option>
                        <option value="entrega">Em Rota</option>
                        <option value="cancelado">Cancelado</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="retro-note"
                        className="block text-[11px] font-medium text-amber-950 dark:text-amber-200 mb-1"
                      >
                        Nº / Ref. Comanda ou Pedido (opcional)
                      </label>
                      <input
                        id="retro-note"
                        value={retroNote}
                        onChange={(e) => setRetroNote(e.target.value)}
                        placeholder={
                          isMarketplaceSource
                            ? `Ex.: Pedido ${ORDER_SOURCE_LABEL[source]} #4821`
                            : 'Ex.: Comanda papel #14 · Turno Almoço'
                        }
                        className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 rounded-lg text-slate-900 dark:text-slate-100"
                      />
                    </div>

                    {deliveryMode === 'entrega' && state.couriers.length > 0 && (
                      <div>
                        <label
                          htmlFor="retro-courier"
                          className="block text-[11px] font-medium text-amber-950 dark:text-amber-200 mb-1"
                        >
                          Entregador (opcional)
                        </label>
                        <select
                          id="retro-courier"
                          value={retroCourierId}
                          onChange={(e) => setRetroCourierId(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 rounded-lg text-slate-900 dark:text-slate-100"
                        >
                          <option value="">Sem entregador vinculado</option>
                          {state.couriers.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} ({c.vehicle})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  {/* Platform & marketplace discount/commission */}
                  <div className="p-3 rounded-lg bg-white/90 dark:bg-slate-900/80 border border-amber-200/90 dark:border-amber-800/70 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-amber-950 dark:text-amber-200 inline-flex items-center gap-1.5">
                        <Percent className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" aria-hidden="true" />
                        <span>Plataforma &amp; Descontos Cobrados (iFood, 99Food, etc.)</span>
                      </span>
                      <div className="flex flex-wrap items-center gap-1">
                        {(
                          [
                            { id: 'balcao', label: 'Balcão' },
                            { id: 'ifood', label: 'iFood' },
                            { id: '99food', label: '99Food' },
                            { id: 'outra_plataforma', label: 'Outra' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setSource(opt.id);
                              if (
                                (opt.id === 'ifood' ||
                                  opt.id === '99food' ||
                                  opt.id === 'outra_plataforma') &&
                                deliveryMode === 'salao'
                              ) {
                                setDeliveryMode('entrega');
                              }
                            }}
                            className={`px-2 py-0.5 text-[11px] font-semibold rounded-md border transition-colors whitespace-nowrap ${
                              source === opt.id
                                ? 'bg-amber-600 text-white border-amber-600'
                                : 'bg-white dark:bg-slate-950 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                      <div className="sm:col-span-4">
                        <label
                          htmlFor="retro-platform-fee-mode"
                          className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                        >
                          Tipo de Desconto
                        </label>
                        <div
                          id="retro-platform-fee-mode"
                          className="grid grid-cols-2 gap-1 p-0.5 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                        >
                          <button
                            type="button"
                            onClick={() => setPlatformFeeMode('fixed')}
                            className={`py-1 text-[11px] font-semibold rounded-md transition-colors ${
                              platformFeeMode === 'fixed'
                                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            Valor (R$)
                          </button>
                          <button
                            type="button"
                            onClick={() => setPlatformFeeMode('percent')}
                            className={`py-1 text-[11px] font-semibold rounded-md transition-colors ${
                              platformFeeMode === 'percent'
                                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            Percentual (%)
                          </button>
                        </div>
                      </div>

                      <div className="sm:col-span-4">
                        <label
                          htmlFor="retro-platform-fee"
                          className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                        >
                          {platformFeeMode === 'percent'
                            ? 'Comissão / Taxa (%)'
                            : 'Desconto Cobrado (R$)'}
                        </label>
                        <input
                          id="retro-platform-fee"
                          type="number"
                          inputMode="decimal"
                          min={0}
                          max={platformFeeMode === 'percent' ? 100 : undefined}
                          step="0.01"
                          value={platformFeeInput}
                          onChange={(e) => setPlatformFeeInput(e.target.value)}
                          placeholder={
                            platformFeeMode === 'percent' ? 'Ex.: 23,00' : 'Ex.: 12,50'
                          }
                          className="w-full px-2.5 py-1.5 text-xs font-mono-tabular bg-white dark:bg-slate-950 border border-amber-200 dark:border-amber-800 rounded-lg text-slate-900 dark:text-slate-100"
                        />
                      </div>

                      <div className="sm:col-span-4">
                        <label
                          htmlFor="retro-platform-fee-note"
                          className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                        >
                          Detalhe (opcional)
                        </label>
                        <input
                          id="retro-platform-fee-note"
                          value={platformFeeNote}
                          onChange={(e) => setPlatformFeeNote(e.target.value)}
                          placeholder="Ex.: Comissão + cupom"
                          className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-amber-200 dark:border-amber-800 rounded-lg text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>

                    {platformFeeAmount > 0 ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-amber-200/70 dark:border-amber-800/60 text-[11px] font-mono-tabular">
                        <span className="text-red-700 dark:text-red-400 font-semibold">
                          Desconto {ORDER_SOURCE_LABEL[source]}: −{formatCurrencyBRL(platformFeeAmount)}
                          {platformFeePercent ? ` (${platformFeePercent}%)` : ''}
                        </span>
                        <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                          Líquido loja: {formatCurrencyBRL(netTotalForStore)}
                        </span>
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Informe o total retido pela plataforma (comissão, taxa de pagamento online, subsídio de cupom) para descontar automaticamente do líquido nos relatórios financeiros e fluxo de caixa.
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5 pt-1 border-t border-amber-200/80 dark:border-amber-800/60">
                    <label className="flex items-center gap-2 text-xs text-amber-950 dark:text-amber-100 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={deductStock}
                        onChange={(e) => setDeductStock(e.target.checked)}
                        className="accent-amber-600 w-3.5 h-3.5 shrink-0"
                      />
                      <span>
                        Baixar insumos do estoque atual pela Ficha Técnica
                      </span>
                    </label>
                    <p className="text-[11px] text-amber-900/85 dark:text-amber-300/90">
                      Não envia aviso no WhatsApp nem toca alerta na cozinha. Contabiliza nos relatórios financeiros e CRM na data selecionada.
                    </p>
                  </div>
                </div>
              )}
            </div>
            {/* CRM Customer Selector */}
            <div className="p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="man-crm-select"
                  className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5"
                >
                  <UserCheck className="w-3.5 h-3.5 text-brand-600" aria-hidden="true" />
                  <span>Cliente Cadastrado (CRM)</span>
                </label>
                {matchedCustomer && (
                  <span className="text-[11px] font-mono-tabular font-semibold text-brand-600 dark:text-brand-400">
                    {matchedCustomer.pointsBalance} pts · {matchedCustomer.ordersCount} pedidos
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="relative">
                  <Search
                    className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={crmSearch}
                    onChange={(e) => setCrmSearch(e.target.value)}
                    placeholder="Filtrar cliente CRM..."
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
                <select
                  id="man-crm-select"
                  value={matchedCustomer?.id ?? ''}
                  onChange={(e) => {
                    const found =
                      customers.find((c) => c.id === e.target.value) ?? null;
                    applyCustomerToForm(found);
                  }}
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                >
                  <option value="">-- Novo cliente / digitar abaixo --</option>
                  {filteredCrmCustomers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} · {formatPhoneBR(c.phone)} ({c.pointsBalance} pts)
                    </option>
                  ))}
                </select>
              </div>

              {matchedCustomer && eligibleRewards.length > 0 && (
                <div className="pt-1 flex flex-col sm:flex-row sm:items-center gap-2">
                  <label
                    htmlFor="man-reward-select"
                    className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 shrink-0"
                  >
                    <Award className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Oferecer / Resgatar Prêmio:</span>
                  </label>
                  <select
                    id="man-reward-select"
                    value={selectedRewardId}
                    onChange={(e) => setSelectedRewardId(e.target.value)}
                    className="flex-1 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800 rounded-lg"
                  >
                    <option value="">Não resgatar prêmio agora</option>
                    {eligibleRewards.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.title} (-{r.pointsCost} pts)
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="man-source"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Origem do Pedido
                </label>
                <select
                  id="man-source"
                  value={source}
                  onChange={(e) => {
                    const next = e.target.value as OrderSource;
                    setSource(next);
                    if (next === 'salao') {
                      setDeliveryMode('salao');
                    }
                  }}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                >
                  <option value="balcao">Balcão / Telefone</option>
                  <option value="salao">Salão / Mesa (Almoço no Local)</option>
                  <option value="whatsapp">WhatsApp (Atendimento Manual)</option>
                  <option value="ifood">iFood</option>
                  <option value="99food">99Food</option>
                  <option value="outra_plataforma">Outra Plataforma (Rappi, Aiqfome, etc.)</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="man-mode"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Modalidade
                </label>
                <select
                  id="man-mode"
                  value={deliveryMode}
                  onChange={(e) => {
                    const next = e.target.value as DeliveryMode;
                    setDeliveryMode(next);
                    if (next === 'salao' && source === 'balcao') {
                      setSource('salao');
                    } else if (next !== 'salao' && source === 'salao') {
                      setSource('balcao');
                    }
                  }}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                >
                  <option value="entrega">Entrega Motoboy</option>
                  <option value="retirada">Retirada no Balcão</option>
                  <option value="salao">Almoço no Salão / Mesa</option>
                </select>
              </div>
            </div>

            {deliveryMode === 'salao' && (
              <div className="p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="man-table"
                    className="text-xs font-semibold text-slate-800 dark:text-slate-200"
                  >
                    Mesa / Identificação no Salão (opcional)
                  </label>
                  <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                    Sem taxa de entrega
                  </span>
                </div>
                <input
                  id="man-table"
                  value={tableNumber}
                  onChange={(e) => setTableNumber(e.target.value)}
                  placeholder="Ex.: Mesa 04, Varanda, Mesa Família..."
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
                <div className="flex flex-wrap gap-1.5">
                  {['Mesa 01', 'Mesa 02', 'Mesa 03', 'Mesa 04', 'Mesa 05', 'Mesa 06', 'Mesa 07', 'Mesa 08'].map(
                    (mesa) => (
                      <button
                        key={mesa}
                        type="button"
                        onClick={() => setTableNumber(mesa)}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                          tableNumber === mesa
                            ? 'bg-brand-600 text-white border-brand-600'
                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {mesa}
                      </button>
                    ),
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="relative">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label
                    htmlFor="man-name"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Nome do Cliente
                  </label>
                  {matchedCustomer ? (
                    <button
                      type="button"
                      onClick={() => applyCustomerToForm(null)}
                      className="text-[11px] font-medium text-brand-600 dark:text-brand-400 hover:underline"
                    >
                      Desvincular CRM
                    </button>
                  ) : (
                    <span className="text-[11px] text-slate-400">
                      Autocompletar no CRM
                    </span>
                  )}
                </div>
                <input
                  id="man-name"
                  required
                  autoComplete="off"
                  role="combobox"
                  aria-expanded={nameDropdownOpen && nameSuggestions.length > 0}
                  aria-autocomplete="list"
                  aria-controls="man-name-autocomplete"
                  value={customerName}
                  onFocus={() => {
                    if (customers.length > 0 && !selectedCustomerId) {
                      setNameDropdownOpen(true);
                      setHighlightedIdx(0);
                    }
                  }}
                  onBlur={() => {
                    setTimeout(() => setNameDropdownOpen(false), 120);
                  }}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCustomerName(val);
                    if (selectedCustomerId) setSelectedCustomerId('');
                    setNameDropdownOpen(true);
                    setHighlightedIdx(0);
                  }}
                  onKeyDown={(e) => {
                    if (!nameDropdownOpen || nameSuggestions.length === 0) {
                      return;
                    }
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setHighlightedIdx((prev) =>
                        (prev + 1) % nameSuggestions.length,
                      );
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setHighlightedIdx((prev) =>
                        (prev - 1 + nameSuggestions.length) %
                        nameSuggestions.length,
                      );
                    } else if (e.key === 'Enter') {
                      const picked = nameSuggestions[highlightedIdx];
                      if (picked) {
                        e.preventDefault();
                        applyCustomerToForm(picked);
                      }
                    } else if (e.key === 'Escape') {
                      setNameDropdownOpen(false);
                    }
                  }}
                  placeholder="Digite o nome para buscar ou cadastrar..."
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
                />

                {nameDropdownOpen && nameSuggestions.length > 0 && (
                  <div
                    id="man-name-autocomplete"
                    role="listbox"
                    className="absolute left-0 right-0 top-full mt-1 z-30 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800"
                  >
                    {nameSuggestions.map((c, idx) => {
                      const isActive = idx === highlightedIdx;
                      const isSelected = selectedCustomerId === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => applyCustomerToForm(c)}
                          className={`w-full text-left px-3 py-2.5 text-xs transition-colors flex items-start justify-between gap-2 ${
                            isActive
                              ? 'bg-slate-100 dark:bg-slate-800'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                          }`}
                        >
                          <div className="min-w-0 space-y-0.5">
                            <p className="font-semibold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                              <span>{c.name}</span>
                              {isSelected && (
                                <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              )}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              <span className="font-mono-tabular">
                                {formatPhoneBR(c.phone)}
                              </span>
                              {c.neighborhood ? ` · ${c.neighborhood}` : ''}
                              {c.address ? ` · ${c.address}` : ''}
                            </p>
                          </div>
                          <span className="text-[11px] font-mono-tabular font-semibold text-brand-600 dark:text-brand-400 shrink-0">
                            {c.pointsBalance} pts
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="relative">
                <label
                  htmlFor="man-phone"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Telefone / WhatsApp
                  {isRetroactive || deliveryMode === 'salao' ? ' (opcional)' : ''}
                </label>
                <input
                  id="man-phone"
                  required={!isRetroactive && deliveryMode !== 'salao'}
                  autoComplete="off"
                  value={customerPhone}
                  onFocus={() => {
                    if (phoneSuggestions.length > 0 && !selectedCustomerId) {
                      setPhoneDropdownOpen(true);
                      setHighlightedIdx(0);
                    }
                  }}
                  onBlur={() => {
                    setTimeout(() => setPhoneDropdownOpen(false), 120);
                  }}
                  onChange={(e) => {
                    setCustomerPhone(e.target.value);
                    if (selectedCustomerId) setSelectedCustomerId('');
                    setPhoneDropdownOpen(true);
                    setHighlightedIdx(0);
                  }}
                  onKeyDown={(e) => {
                    if (!phoneDropdownOpen || phoneSuggestions.length === 0) {
                      return;
                    }
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setHighlightedIdx((prev) =>
                        (prev + 1) % phoneSuggestions.length,
                      );
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setHighlightedIdx((prev) =>
                        (prev - 1 + phoneSuggestions.length) %
                        phoneSuggestions.length,
                      );
                    } else if (e.key === 'Enter') {
                      const picked = phoneSuggestions[highlightedIdx];
                      if (picked) {
                        e.preventDefault();
                        applyCustomerToForm(picked);
                      }
                    } else if (e.key === 'Escape') {
                      setPhoneDropdownOpen(false);
                    }
                  }}
                  placeholder="(11) 99999-9999"
                  className="w-full px-3 py-2 text-sm font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
                />

                {phoneDropdownOpen && phoneSuggestions.length > 0 && (
                  <div
                    role="listbox"
                    className="absolute left-0 right-0 top-full mt-1 z-30 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800"
                  >
                    {phoneSuggestions.map((c, idx) => (
                      <button
                        key={c.id}
                        type="button"
                        role="option"
                        aria-selected={selectedCustomerId === c.id}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => applyCustomerToForm(c)}
                        className={`w-full text-left px-3 py-2 text-xs transition-colors flex items-center justify-between gap-2 ${
                          idx === highlightedIdx
                            ? 'bg-slate-100 dark:bg-slate-800'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 dark:text-white truncate">
                            {c.name}
                          </p>
                          <p className="text-[11px] font-mono-tabular text-slate-500 truncate">
                            {formatPhoneBR(c.phone)}
                            {c.neighborhood ? ` · ${c.neighborhood}` : ''}
                          </p>
                        </div>
                        <span className="text-[11px] font-mono-tabular font-semibold text-brand-600 dark:text-brand-400 shrink-0">
                          {c.pointsBalance} pts
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {deliveryMode === 'entrega' && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="man-addr"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Endereço de Entrega
                    </label>
                    <input
                      id="man-addr"
                      required={!isRetroactive}
                      value={address}
                      onChange={(e) => {
                        setAddress(e.target.value);
                        setDistanceKm(null);
                        setDistanceHint(null);
                      }}
                      placeholder={isRetroactive ? 'Rua e número (opcional)' : 'Rua e número'}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="man-neigh"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Bairro{storeLoc.city ? ` (${storeLoc.formattedCity})` : ''}
                    </label>
                    <input
                      id="man-neigh"
                      required={!isRetroactive}
                      list="man-neighborhood-options"
                      value={neighborhood}
                      onChange={(e) => setNeighborhood(e.target.value)}
                      placeholder={
                        neighborhoodOptions[0]
                          ? `Ex.: ${neighborhoodOptions[0]}`
                          : 'Bairro'
                      }
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                    {neighborhoodOptions.length > 0 && (
                      <datalist id="man-neighborhood-options">
                        {neighborhoodOptions.map((nb) => (
                          <option key={nb} value={nb} />
                        ))}
                      </datalist>
                    )}
                  </div>
                </div>

                {quote.cityBlocked && (
                  <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 text-xs font-medium text-red-700 dark:text-red-300">
                    {quote.cityBlockedReason}
                  </div>
                )}

                {state.store.deliveryFeeMode === 'distancia' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-xs">
                    <span className="text-slate-600 dark:text-slate-300 font-mono-tabular">
                      {distanceHint || quote.matchedRuleLabel} ·{' '}
                      <strong>
                        {deliveryFee === 0 ? 'Grátis' : formatCurrencyBRL(deliveryFee)}
                      </strong>
                    </span>
                    <button
                      type="button"
                      disabled={calculatingDist || address.trim().length < 4}
                      onClick={handleCalculateDistance}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 rounded-md disabled:opacity-50"
                    >
                      <Navigation className="w-3 h-3" aria-hidden="true" />
                      <span>{calculatingDist ? 'Calculando...' : 'Calcular km'}</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Itens do Cardápio (tamanhos e acompanhamentos)
                </p>
                {state.menuItems.length > 5 && (
                  <div className="relative w-full sm:w-56">
                    <Search
                      className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={menuSearch}
                      onChange={(e) => setMenuSearch(e.target.value)}
                      placeholder="Buscar prato..."
                      className="w-full pl-8 pr-2.5 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>
                )}
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800 max-h-60 overflow-y-auto">
                {filteredMenuItems.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-slate-500">
                    Nenhum prato encontrado.
                  </div>
                ) : (
                  filteredMenuItems.map((item) => {
                    const hasAddons = (item.addonGroups?.length ?? 0) > 0;
                    const totalQtyForDish = cartItems
                      .filter((ci) => ci.menuItemId === item.id)
                      .reduce((sum, ci) => sum + ci.quantity, 0);
                    const simpleQty = cartItems
                      .filter(
                        (ci) =>
                          ci.menuItemId === item.id &&
                          (ci.selectedAddons?.length ?? 0) === 0 &&
                          !ci.notes,
                      )
                      .reduce((sum, ci) => sum + ci.quantity, 0);
                    const variantPreview = formatMenuItemVariantPreview(item);
                    const availableToday = isMenuItemAvailableOnDay(
                      item,
                      currentDayIndex,
                    );
                    const restrictedDays = normalizeMenuItemDays(item.availableDays);

                    return (
                      <div
                        key={item.id}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-sm"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 min-w-0">
                            <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                              {item.name}
                            </p>
                            {hasAddons && totalQtyForDish > 0 && (
                              <span className="px-1.5 py-0.5 text-[10px] font-mono-tabular font-bold rounded bg-brand-100 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300 shrink-0">
                                {totalQtyForDish}x na comanda
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-mono-tabular text-slate-600 dark:text-slate-400 break-words">
                            {variantPreview.priceSummary}
                            {variantPreview.extraGroupsCount > 0 && (
                              <span className="font-sans text-slate-500">
                                {' '}
                                · +{variantPreview.extraGroupsCount}{' '}
                                {variantPreview.extraGroupsCount === 1
                                  ? 'grupo de opções'
                                  : 'grupos de opções'}
                              </span>
                            )}
                            {restrictedDays && (
                              <span
                                className={
                                  availableToday
                                    ? ' text-emerald-700 dark:text-emerald-400 font-sans'
                                    : ' text-amber-700 dark:text-amber-400 font-sans'
                                }
                              >
                                {' '}
                                ·{' '}
                                {availableToday
                                  ? `Cardápio de hoje (${formatMenuItemDaysLabel(restrictedDays)})`
                                  : `Fora de hoje (${formatMenuItemDaysLabel(restrictedDays)})`}
                              </span>
                            )}
                          </p>
                        </div>

                        {hasAddons ? (
                          <button
                            type="button"
                            onClick={() => setCustomizingItem(item)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-brand-700 dark:text-brand-300 bg-brand-50 dark:bg-brand-950/40 hover:bg-brand-100 dark:hover:bg-brand-950/70 border border-brand-200 dark:border-brand-800/70 rounded-lg shrink-0 whitespace-nowrap transition-colors"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              {totalQtyForDish > 0 ? 'Adicionar outro' : 'Escolher opções'}
                            </span>
                          </button>
                        ) : (
                          <div className="inline-flex items-center border border-slate-200 dark:border-slate-700 rounded-lg shrink-0">
                            <button
                              type="button"
                              onClick={() => updateSimpleItemQty(item, -1)}
                              aria-label={`Remover ${item.name}`}
                              className="p-1.5 text-slate-600 dark:text-slate-300"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="px-2.5 text-xs font-mono-tabular font-semibold">
                              {simpleQty}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateSimpleItemQty(item, 1)}
                              aria-label={`Adicionar ${item.name}`}
                              className="p-1.5 text-slate-600 dark:text-slate-300"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {cartItems.length > 0 && (
                <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      Itens na Comanda (
                      {cartItems.reduce((sum, ci) => sum + ci.quantity, 0)})
                    </p>
                    <span className="text-xs font-mono-tabular font-semibold text-slate-700 dark:text-slate-300">
                      Subtotal: {formatCurrencyBRL(subtotal)}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {cartItems.map((ci) => (
                      <div
                        key={ci.id}
                        className="py-2 first:pt-0.5 last:pb-0 flex items-start justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-slate-900 dark:text-white">
                            {ci.quantity}x {ci.name}
                          </p>
                          {ci.selectedAddons && ci.selectedAddons.length > 0 && (
                            <p className="text-[11px] text-slate-600 dark:text-slate-400">
                              {ci.selectedAddons
                                .map((a) =>
                                  a.price > 0
                                    ? `${a.optionName} (+${formatCurrencyBRL(a.price)})`
                                    : a.optionName,
                                )
                                .join(' · ')}
                            </p>
                          )}
                          {ci.notes && (
                            <p className="text-[11px] text-amber-700 dark:text-amber-400">
                              Obs.: {ci.notes}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
                            {formatCurrencyBRL(ci.totalPrice)}
                          </span>
                          <div className="inline-flex items-center border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 rounded-md">
                            <button
                              type="button"
                              onClick={() => updateCartItemQty(ci.id, -1)}
                              aria-label={`Diminuir quantidade de ${ci.name}`}
                              className="p-1 text-slate-600 dark:text-slate-300"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="px-1.5 text-[11px] font-mono-tabular font-semibold">
                              {ci.quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateCartItemQty(ci.id, 1)}
                              aria-label={`Aumentar quantidade de ${ci.name}`}
                              className="p-1 text-slate-600 dark:text-slate-300"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeCartItem(ci.id)}
                            aria-label={`Remover ${ci.name} da comanda`}
                            className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {matchedCustomer && isRecurringBillingCustomer(matchedCustomer) && (
              <div className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-950 dark:text-amber-200 space-y-0.5">
                <p className="font-bold">
                  Cliente de {getBillingCycleLabel(matchedCustomer.billingCycle)}
                </p>
                <p className="text-[11px] text-amber-900/90 dark:text-amber-300/90">
                  Pedido configurado automaticamente como{' '}
                  <strong>Pendente de Pagamento</strong> para acumular no fechamento da conta no CRM.
                  {matchedCustomer.billingNotes
                    ? ` Regra: ${matchedCustomer.billingNotes}`
                    : ''}
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="man-pay"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Pagamento
                </label>
                <select
                  id="man-pay"
                  value={paymentMethod}
                  onChange={(e) => {
                    const next = e.target.value as PaymentMethod;
                    setPaymentMethod(next);
                    const nextCfg = configuredPaymentMethods.find(
                      (m) => m.id === next,
                    );
                    if (
                      nextCfg?.autoMarkPaid &&
                      !(matchedCustomer && isRecurringBillingCustomer(matchedCustomer))
                    ) {
                      setPaymentStatus('pago');
                    }
                  }}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                >
                  {configuredPaymentMethods.map((pm) => {
                    const tag = formatPaymentFeeTag(pm);
                    return (
                      <option key={pm.id} value={pm.id}>
                        {pm.name}
                        {tag ? ` (taxa ${tag})` : ''}
                        {!pm.enabled ? ' [inativo]' : ''}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div>
                <label
                  htmlFor="man-pay-status"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Situação do Pagamento
                </label>
                <select
                  id="man-pay-status"
                  value={paymentStatus}
                  onChange={(e) =>
                    setPaymentStatus(e.target.value as OrderPaymentStatus)
                  }
                  className={`w-full px-3 py-2 text-sm border rounded-lg font-medium ${
                    paymentStatus === 'pendente'
                      ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                      : 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                  }`}
                >
                  <option value="pago">Pago (Quitado)</option>
                  <option value="pendente">Pendente de Pagamento (A Receber)</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="man-notes"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Observação
                </label>
                <input
                  id="man-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Opcional"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
              </div>
            </div>

            {/* Kitchen Priority Selector (only for live orders) */}
            {!isRetroactive && (
              <div
                className={`p-3.5 rounded-xl border space-y-2.5 ${
                  priority === 'prioritario'
                    ? 'bg-red-50/70 dark:bg-red-950/30 border-red-300 dark:border-red-800'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                    <Flame
                      className={`w-4 h-4 ${
                        priority === 'prioritario'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-400'
                      }`}
                      aria-hidden="true"
                    />
                    <span>Prioridade na Cozinha</span>
                  </span>

                  <div className="inline-flex items-center gap-1 p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setPriority('normal')}
                      className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                        priority === 'normal'
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Normal
                    </button>
                    <button
                      type="button"
                      onClick={() => setPriority('prioritario')}
                      className={`inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                        priority === 'prioritario'
                          ? 'bg-red-600 text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:text-red-600'
                      }`}
                    >
                      <Flame className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Prioritário (Alerta Cozinha)</span>
                    </button>
                  </div>
                </div>

                {priority === 'prioritario' && (
                  <div className="space-y-2 pt-1">
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        'Cliente aguardando no balcão',
                        'Cliente VIP',
                        'Reenvio / Atraso anterior',
                        'Pedido grande / Evento',
                      ].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setPriorityReason(preset)}
                          className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                            priorityReason === preset
                              ? 'bg-red-600 text-white border-red-600'
                              : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                    <input
                      id="man-priority-reason"
                      value={priorityReason}
                      onChange={(e) => setPriorityReason(e.target.value)}
                      placeholder="Motivo da urgência para a cozinha (opcional)..."
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800 rounded-lg"
                    />
                  </div>
                )}
              </div>
            )}

            {!matchedCustomer && (
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={saveToCrm}
                  onChange={(e) => setSaveToCrm(e.target.checked)}
                  className="accent-brand-600 w-4 h-4"
                />
                <span>Cadastrar automaticamente este cliente no CRM e iniciar acúmulo de pontos</span>
              </label>
            )}

            {error && (
              <p className="text-xs font-medium text-red-600 dark:text-red-400">
                {error}
              </p>
            )}
          </div>

          <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-4">
            <div className="text-xs space-y-0.5">
              <div>
                <span className="text-slate-500">Total com taxa: </span>
                <span className="text-base font-bold font-mono-tabular text-slate-900 dark:text-white">
                  {formatCurrencyBRL(total)}
                </span>
                {rewardDiscount > 0 && (
                  <span className="ml-2 font-mono-tabular text-emerald-700 dark:text-emerald-400">
                    (-{formatCurrencyBRL(rewardDiscount)} prêmio)
                  </span>
                )}
                {rewardEffect.freeDelivery && (
                  <span className="ml-2 font-semibold text-emerald-700 dark:text-emerald-400">
                    (Frete Grátis prêmio)
                  </span>
                )}
              </div>
              {paymentFeeCalc.feeAmount > 0 && (
                <p className="text-[11px] font-mono-tabular text-amber-700 dark:text-amber-400">
                  {paymentFeeCalc.passedToCustomer
                    ? `Inclui taxa de pagamento repassada (+${formatCurrencyBRL(paymentFeeCalc.customerSurcharge)})`
                    : `Taxa operadora: -${formatCurrencyBRL(paymentFeeCalc.feeAmount)}${platformFeeAmount === 0 ? ` · Líquido loja: ${formatCurrencyBRL(paymentFeeCalc.netTotal)}` : ''}`}
                </p>
              )}
              {platformFeeAmount > 0 && (
                <p className="text-[11px] font-mono-tabular text-red-700 dark:text-red-400 font-semibold">
                  Desconto plataforma ({ORDER_SOURCE_LABEL[source]}): −{formatCurrencyBRL(platformFeeAmount)} · Líquido loja:{' '}
                  <span className="text-emerald-700 dark:text-emerald-400">
                    {formatCurrencyBRL(netTotalForStore)}
                  </span>
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={submitting || (deliveryMode === 'entrega' && Boolean(quote.cityBlocked))}
                className={`px-4 py-2 text-sm font-semibold text-white rounded-lg disabled:opacity-60 whitespace-nowrap ${
                  isRetroactive
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-brand-600 hover:bg-brand-700'
                }`}
              >
                {submitting
                  ? 'Lançando...'
                  : deliveryMode === 'entrega' && quote.cityBlocked
                    ? 'Fora da cidade atendida'
                    : isRetroactive
                      ? 'Registrar Comanda Retroativa'
                      : 'Criar Pedido'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>

    <ProductCustomizeModal
      item={customizingItem}
      onClose={() => setCustomizingItem(null)}
      onAddToCart={handleAddOrderItem}
    />
    </>
  );
}

