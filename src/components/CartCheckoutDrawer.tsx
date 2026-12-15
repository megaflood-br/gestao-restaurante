'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  CreditCard,
  MapPin,
  Minus,
  Navigation,
  Plus,
  QrCode,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatCurrencyBRL,
  formatTimeBR,
  getOrderPaymentLabel,
  ORDER_STATUS_META,
} from '@/lib/formatters';
import {
  calculateDeliveryQuote,
  computeOrderEstimatedMinutes,
  computePaymentFee,
  findPaymentMethodConfig,
  formatPaymentFeeTag,
  getEnabledPaymentMethods,
} from '@/lib/delivery-pricing';
import {
  getCuratedNeighborhoodsForCity,
  isLegacySaoPauloSeedNeighborhoods,
  isSameCity,
  parseStoreLocation,
} from '@/lib/brazil-cities';
import { getStoreAvailability } from '@/lib/store-hours';
import type {
  Coupon,
  CrmCustomer,
  DeliveryMode,
  LoyaltyReward,
  LoyaltyTransaction,
  MenuItem,
  Order,
  OrderItem,
  PaymentMethod,
  StockIngredient,
  StockMovement,
  StoreSettings,
  WhatsappLog,
} from '@/types/delivery';

export interface OrderCreatedSideEffects {
  whatsappLog?: WhatsappLog | null;
  stockMovements?: StockMovement[];
  ingredients?: StockIngredient[];
  customers?: CrmCustomer[];
  loyaltyRewards?: LoyaltyReward[];
  loyaltyTransactions?: LoyaltyTransaction[];
  customerPointsEarned?: number;
}

interface CartCheckoutDrawerProps {
  open: boolean;
  onClose: () => void;
  cart: OrderItem[];
  onUpdateItemQty: (id: string, delta: number) => void;
  onRemoveItem: (id: string) => void;
  onClearCart: () => void;
  store: StoreSettings;
  coupons: Coupon[];
  menuItems?: MenuItem[];
  onOrderCreated: (order: Order, sideEffects?: OrderCreatedSideEffects) => void;
}

function emvField(id: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${id}${len}${value}`;
}

function computeCrc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function normalizePixKeyForEmv(rawKey: string, keyType?: StoreSettings['pixKeyType']): string {
  const trimmed = rawKey.trim();
  if (keyType === 'cpf' || keyType === 'cnpj') {
    return trimmed.replace(/\D/g, '');
  }
  if (keyType === 'telefone') {
    const digits = trimmed.replace(/\D/g, '');
    if (!digits) return trimmed;
    return digits.startsWith('55') ? `+${digits}` : `+55${digits}`;
  }
  return trimmed;
}

function buildPixPayload(
  orderNumber: number,
  amount: number,
  store: StoreSettings,
  storeCity?: string,
): string {
  const rawPixKey = store.pixKey?.trim();
  if (!rawPixKey) return '';

  const pixKey = normalizePixKeyForEmv(rawPixKey, store.pixKeyType);
  const cleanRecipient = (store.pixRecipientName?.trim() || store.name || 'RESTAURANTE')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, '')
    .trim()
    .slice(0, 25) || 'RESTAURANTE';
  const cleanCity = (storeCity || 'BRASIL')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, '')
    .trim()
    .slice(0, 15) || 'BRASIL';
  const txid = `PED${orderNumber}`.replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';
  const merchantAccount = emvField(
    '26',
    `${emvField('00', 'br.gov.bcb.pix')}${emvField('01', pixKey)}`,
  );
  const amountField = amount > 0 ? emvField('54', amount.toFixed(2)) : '';
  const additionalData = emvField('62', emvField('05', txid));
  const bodyWithoutCrc =
    emvField('00', '01') +
    merchantAccount +
    emvField('52', '0000') +
    emvField('53', '986') +
    amountField +
    emvField('58', 'BR') +
    emvField('59', cleanRecipient) +
    emvField('60', cleanCity) +
    additionalData +
    '6304';

  return `${bodyWithoutCrc}${computeCrc16Ccitt(bodyWithoutCrc)}`;
}

export function CartCheckoutDrawer({
  open,
  onClose,
  cart,
  onUpdateItemQty,
  onRemoveItem,
  onClearCart,
  store,
  coupons,
  menuItems,
  onOrderCreated,
}: CartCheckoutDrawerProps) {
  const [step, setStep] = useState<'cart' | 'checkout' | 'confirmed'>('cart');
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>('entrega');
  const [tableNumber, setTableNumber] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [cep, setCep] = useState('');
  const [cepLoading, setCepLoading] = useState(false);
  const [cepCity, setCepCity] = useState('');
  const [cepError, setCepError] = useState('');
  const [address, setAddress] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const [complement, setComplement] = useState('');
  const [notes, setNotes] = useState('');

  const storeLoc = useMemo(() => parseStoreLocation(store), [store]);
  const [fallbackCityNeighborhoods, setFallbackCityNeighborhoods] = useState<string[]>(
    () => getCuratedNeighborhoodsForCity(storeLoc.city),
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
          setFallbackCityNeighborhoods(data.neighborhoods);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, storeLoc.city, storeLoc.state]);

  const neighborhoodOptions = useMemo(() => {
    const useStoreRules =
      Array.isArray(store.neighborhoodFees) &&
      store.neighborhoodFees.length > 0 &&
      !(
        storeLoc.city &&
        !isSameCity(storeLoc.city, 'São Paulo') &&
        isLegacySaoPauloSeedNeighborhoods(store.neighborhoodFees)
      );
    const list = useStoreRules
      ? store.neighborhoodFees!.map((r) => r.neighborhood)
      : fallbackCityNeighborhoods;
    return Array.from(new Set(list.filter((n) => n.trim().length > 0)));
  }, [store.neighborhoodFees, storeLoc.city, fallbackCityNeighborhoods]);

  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<Coupon | null>(null);
  const [couponError, setCouponError] = useState('');

  const enabledPaymentMethods = useMemo(
    () => getEnabledPaymentMethods(store),
    [store],
  );
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(
    () => getEnabledPaymentMethods(store)[0]?.id ?? 'pix',
  );
  useEffect(() => {
    if (!enabledPaymentMethods.some((pm) => pm.id === paymentMethod)) {
      setPaymentMethod(enabledPaymentMethods[0]?.id ?? 'pix');
    }
  }, [enabledPaymentMethods, paymentMethod]);

  const selectedPaymentConfig = useMemo(
    () =>
      enabledPaymentMethods.find((pm) => pm.id === paymentMethod) ??
      findPaymentMethodConfig(store, paymentMethod),
    [enabledPaymentMethods, paymentMethod, store],
  );

  const [cardBrandOnDelivery, setCardBrandOnDelivery] = useState('Crédito');
  const [needsChange, setNeedsChange] = useState(false);
  const [changeFor, setChangeFor] = useState('');
  const [onlineCardLast4, setOnlineCardLast4] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);
  const [confirmedEta, setConfirmedEta] = useState<{
    prepMinutes: number;
    deliveryMinutes: number;
    totalEstimatedMinutes: number;
  } | null>(null);
  const [copiedPix, setCopiedPix] = useState(false);

  // Distance-based delivery quote state
  const [calculatedDistanceKm, setCalculatedDistanceKm] = useState<number | null>(
    null,
  );
  const [calculatedDurationMin, setCalculatedDurationMin] = useState<
    number | null
  >(null);
  const [calculatingDistance, setCalculatingDistance] = useState(false);
  const [distanceNote, setDistanceNote] = useState<string | null>(null);
  const [distanceOutOfRange, setDistanceOutOfRange] = useState(false);

  const subtotal = useMemo(
    () => Number(cart.reduce((sum, item) => sum + item.totalPrice, 0).toFixed(2)),
    [cart],
  );

  const discount = useMemo(() => {
    if (!appliedCoupon || subtotal < appliedCoupon.minOrderValue) return 0;
    if (appliedCoupon.type === 'percent') {
      return Number(((subtotal * appliedCoupon.value) / 100).toFixed(2));
    }
    return Math.min(subtotal, appliedCoupon.value);
  }, [appliedCoupon, subtotal]);

  const quote = useMemo(
    () =>
      calculateDeliveryQuote({
        store,
        subtotal,
        deliveryMode,
        neighborhood,
        distanceKm: calculatedDistanceKm,
        destinationCity: cepCity || undefined,
        destinationAddress: address,
      }),
    [store, subtotal, deliveryMode, neighborhood, calculatedDistanceKm, cepCity, address],
  );

  const etaBreakdown = useMemo(() => {
    const prepMinutesList = cart
      .map((item) => {
        const matched = menuItems?.find((m) => m.id === item.menuItemId);
        return matched?.prepMinutes ?? 0;
      })
      .filter((v) => v > 0);
    return computeOrderEstimatedMinutes({
      itemsPrepMinutes: prepMinutesList,
      deliveryMode,
      deliveryTravelMinutes:
        deliveryMode === 'entrega'
          ? quote.estimatedMinutes || calculatedDurationMin
          : 0,
      storeDefaultMinutes: store.estimatedMinutes,
    });
  }, [
    cart,
    menuItems,
    deliveryMode,
    quote.estimatedMinutes,
    calculatedDurationMin,
    store.estimatedMinutes,
  ]);

  const deliveryFee = quote.deliveryFee;

  const baseTotal = Math.max(0, Number((subtotal + deliveryFee - discount).toFixed(2)));
  const paymentFeeCalc = useMemo(
    () => computePaymentFee(baseTotal, selectedPaymentConfig),
    [baseTotal, selectedPaymentConfig],
  );
  const total = Number((baseTotal + paymentFeeCalc.customerSurcharge).toFixed(2));
  const isCashPayment =
    paymentMethod === 'dinheiro' || selectedPaymentConfig?.kind === 'dinheiro';
  const isPixPayment =
    paymentMethod === 'pix' || selectedPaymentConfig?.kind === 'pix';
  const isOnlinePayment =
    paymentMethod === 'pagamento_online' || selectedPaymentConfig?.kind === 'online';
  const changeAmount =
    isCashPayment && needsChange && Number(changeFor) > total
      ? Number((Number(changeFor) - total).toFixed(2))
      : 0;

  const availability = getStoreAvailability(store);
  const isStoreOpen = availability.isOpen;

  if (!open) return null;

  const handleLookupCep = async (rawCep: string) => {
    const digits = rawCep.replace(/\D/g, '');
    setCepError('');
    if (digits.length !== 8) {
      setCepCity('');
      return;
    }
    setCepLoading(true);
    try {
      const res = await fetch(`/api/maps/neighborhoods?cep=${digits}`);
      const data = (await res.json()) as {
        ok?: boolean;
        address?: string;
        neighborhood?: string;
        city?: string;
        uf?: string;
        error?: string;
      };
      if (!res.ok || !data?.ok || !data.city) {
        setCepError(data?.error || 'CEP não encontrado.');
        setCepCity('');
        return;
      }
      setCepCity(data.city);
      if (data.address && !address.trim()) {
        setAddress(data.address);
      }
      if (data.neighborhood) {
        setNeighborhood(data.neighborhood);
      }
      if (
        storeLoc.restrictDeliveryToCity &&
        storeLoc.city &&
        !isSameCity(data.city, storeLoc.city)
      ) {
        setCepError(
          `Entregamos apenas em ${storeLoc.formattedCity || storeLoc.city}. O CEP informado pertence a ${data.city}${data.uf ? ` (${data.uf})` : ''}.`,
        );
      }
    } catch {
      setCepError('Não foi possível consultar o CEP.');
    } finally {
      setCepLoading(false);
    }
  };

  const handleCalculateDistanceFee = async () => {
    if (!address.trim()) return;
    setCalculatingDistance(true);
    setDistanceNote(null);
    setDistanceOutOfRange(false);
    try {
      const fullDest = [
        address.trim(),
        neighborhood.trim(),
        cepCity || storeLoc.formattedCity || storeLoc.city,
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
          destinationCity: cepCity || undefined,
          cep: cep || undefined,
          neighborhood: neighborhood.trim(),
          subtotal,
          deliveryMode: 'entrega',
          storeOverride: store,
        }),
      });
      const data = await res.json();
      if (data?.ok) {
        if (data.cityBlocked) {
          setCalculatedDistanceKm(null);
          setDistanceOutOfRange(true);
          setDistanceNote(
            data.cityBlockedReason ||
              `Entregamos apenas em ${storeLoc.formattedCity || storeLoc.city}.`,
          );
        } else if (typeof data.distanceKm === 'number') {
          setCalculatedDistanceKm(data.distanceKm);
          setCalculatedDurationMin(data.routeDurationMinutes ?? data.estimatedMinutes ?? null);
          setDistanceOutOfRange(Boolean(data.outOfRange));
          setDistanceNote(
            data.outOfRange
              ? `${data.distanceKm.toFixed(1)} km — acima do raio máximo (${store.maxDeliveryKm ?? 12} km).`
              : `${data.distanceKm.toFixed(1)} km (~${data.routeDurationMinutes ?? data.estimatedMinutes} min) · ${data.matchedRuleLabel}`,
          );
        } else {
          setCalculatedDistanceKm(null);
          setDistanceNote(
            data.apiError ||
              'Não foi possível obter a distância exata; aplicando taxa padrão.',
          );
        }
      }
    } catch {
      setDistanceNote('Falha ao consultar distância. Aplicando taxa padrão.');
    } finally {
      setCalculatingDistance(false);
    }
  };

  const handleApplyCoupon = () => {
    setCouponError('');
    const code = couponInput.trim().toUpperCase();
    if (!code) return;
    const found = coupons.find((c) => c.code.toUpperCase() === code && c.active);
    if (!found) {
      setCouponError('Cupom inválido ou expirado.');
      return;
    }
    if (subtotal < found.minOrderValue) {
      setCouponError(
        `Válido para pedidos a partir de ${formatCurrencyBRL(found.minOrderValue)}.`,
      );
      return;
    }
    setAppliedCoupon(found);
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitError('');

    if (!isStoreOpen) {
      setSubmitError(
        availability.closedReason || 'A loja está fechada no momento.',
      );
      return;
    }

    if (deliveryMode === 'entrega' && quote.cityBlocked) {
      setSubmitError(
        quote.cityBlockedReason ||
          `Entregamos apenas em ${storeLoc.formattedCity || storeLoc.city}.`,
      );
      return;
    }

    if (isCashPayment && needsChange && Number(changeFor) < total) {
      setSubmitError('Informe um valor para troco maior que o total do pedido.');
      return;
    }

    setSubmitting(true);
    try {
      const extraNoteParts: string[] = [];
      if (notes.trim()) extraNoteParts.push(notes.trim());
      if (paymentMethod === 'cartao_entrega') {
        extraNoteParts.push(`Maquininha: ${cardBrandOnDelivery}`);
      }
      if (isOnlinePayment && onlineCardLast4.trim()) {
        extraNoteParts.push(
          `Pago online (Cartão final ${onlineCardLast4.trim()})`,
        );
      }

      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: deliveryMode === 'salao' ? 'salao' : 'cardapio',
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
              ? storeLoc.neighborhood || storeLoc.city || store.neighborhood
              : neighborhood,
          city: deliveryMode === 'entrega' ? cepCity || storeLoc.city || undefined : undefined,
          cep: deliveryMode === 'entrega' && cep.trim() ? cep.trim() : undefined,
          complement,
          deliveryMode,
          tableNumber:
            deliveryMode === 'salao' && tableNumber.trim()
              ? tableNumber.trim()
              : undefined,
          paymentMethod,
          changeFor:
            isCashPayment && needsChange
              ? Number(changeFor)
              : undefined,
          couponCode: appliedCoupon?.code,
          distanceKm:
            deliveryMode === 'entrega' && calculatedDistanceKm !== null
              ? calculatedDistanceKm
              : undefined,
          deliveryFee,
          notes: extraNoteParts.join(' · ') || undefined,
          items: cart,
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
        setSubmitError(payload.error ?? 'Não foi possível concluir o pedido.');
        setSubmitting(false);
        return;
      }

      setConfirmedEta(etaBreakdown);
      setConfirmedOrder(payload.order);
      onOrderCreated(payload.order, {
        whatsappLog: payload.whatsappLog,
        stockMovements: payload.stockMovements,
        ingredients: payload.ingredients,
        customers: payload.customers,
        loyaltyRewards: payload.loyaltyRewards,
        loyaltyTransactions: payload.loyaltyTransactions,
        customerPointsEarned: payload.customerPointsEarned,
      });
      onClearCart();
      setStep('confirmed');
    } catch {
      setSubmitError('Falha de comunicação ao enviar o pedido.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetAndClose = () => {
    if (step === 'confirmed') {
      setStep('cart');
      setConfirmedOrder(null);
      setConfirmedEta(null);
    }
    onClose();
  };

  const pixCode = confirmedOrder
    ? buildPixPayload(
        confirmedOrder.orderNumber,
        confirmedOrder.total,
        store,
        storeLoc.city,
      )
    : '';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cart-drawer-title"
    >
      <div
        className="fixed inset-0 bg-slate-950/55"
        onClick={handleResetAndClose}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-lg bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 h-full flex flex-col">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <ShoppingBag className="w-5 h-5 text-brand-600 dark:text-brand-400" aria-hidden="true" />
            <h2
              id="cart-drawer-title"
              className="text-base font-bold text-slate-900 dark:text-white"
            >
              {step === 'cart'
                ? 'Sua Sacola'
                : step === 'checkout'
                  ? 'Finalizar Pedido'
                  : `Pedido #${confirmedOrder?.orderNumber} Recebido`}
            </h2>
          </div>

          <button
            type="button"
            onClick={handleResetAndClose}
            aria-label="Fechar sacola"
            className="p-2 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* STEP 1: CART */}
        {step === 'cart' && (
          <>
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {cart.length === 0 ? (
                <div className="py-16 text-center space-y-2">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Sua sacola está vazia
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Escolha pratos do cardápio digital para montar seu pedido.
                  </p>
                </div>
              ) : (
                <>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {cart.map((item) => (
                      <div key={item.id} className="py-4 first:pt-0 space-y-2">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900 dark:text-white">
                              {item.name}
                            </p>
                            {item.selectedAddons.length > 0 && (
                              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                                {item.selectedAddons
                                  .map((a) => a.optionName)
                                  .join(' · ')}
                              </p>
                            )}
                            {item.notes && (
                              <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-400">
                                Obs.: {item.notes}
                              </p>
                            )}
                          </div>
                          <span className="text-sm font-mono-tabular font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                            {formatCurrencyBRL(item.totalPrice)}
                          </span>
                        </div>

                        <div className="flex items-center justify-between pt-1">
                          <div className="inline-flex items-center border border-slate-200 dark:border-slate-700 rounded-lg">
                            <button
                              type="button"
                              onClick={() => onUpdateItemQty(item.id, -1)}
                              aria-label="Remover uma unidade"
                              className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="px-2.5 text-xs font-mono-tabular font-semibold">
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => onUpdateItemQty(item.id, 1)}
                              aria-label="Adicionar uma unidade"
                              className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => onRemoveItem(item.id)}
                            className="inline-flex items-center gap-1 text-xs text-red-600 dark:text-red-400 hover:underline"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Remover</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Coupon Box */}
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                    <label
                      htmlFor="coupon-input"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Cupom de desconto (ex.: BEMVINDO10 ou ALMOCO5)
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="coupon-input"
                        value={couponInput}
                        onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                        placeholder="Digite o código"
                        className="flex-1 px-3 py-2 text-sm font-mono-tabular uppercase bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                      {appliedCoupon ? (
                        <button
                          type="button"
                          onClick={() => {
                            setAppliedCoupon(null);
                            setCouponInput('');
                          }}
                          className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-lg"
                        >
                          Remover
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={handleApplyCoupon}
                          className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 rounded-lg"
                        >
                          Aplicar
                        </button>
                      )}
                    </div>
                    {couponError && (
                      <p className="text-xs text-red-600 dark:text-red-400">{couponError}</p>
                    )}
                    {appliedCoupon && (
                      <p className="text-xs text-emerald-700 dark:text-emerald-400">
                        Cupom {appliedCoupon.code} aplicado: -{formatCurrencyBRL(discount)}
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>

            {cart.length > 0 && (
              <div className="p-6 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-3">
                <div className="space-y-1 text-xs">
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>Subtotal</span>
                    <span className="font-mono-tabular">{formatCurrencyBRL(subtotal)}</span>
                  </div>
                  {discount > 0 && (
                    <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                      <span>Desconto ({appliedCoupon?.code})</span>
                      <span className="font-mono-tabular">-{formatCurrencyBRL(discount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>{quote.matchedRuleLabel}</span>
                    <span className="font-mono-tabular">
                      {deliveryFee === 0 ? 'Grátis' : formatCurrencyBRL(deliveryFee)}
                    </span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-sm font-bold text-slate-900 dark:text-white">
                    <span>Total</span>
                    <span className="font-mono-tabular">{formatCurrencyBRL(total)}</span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={!isStoreOpen}
                  onClick={() => setStep('checkout')}
                  className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg disabled:opacity-50"
                >
                  {isStoreOpen
                    ? 'Continuar para Pagamento'
                    : `Loja Fechada (${store.openingHours})`}
                </button>
              </div>
            )}
          </>
        )}

        {/* STEP 2: CHECKOUT */}
        {step === 'checkout' && (
          <form onSubmit={handleSubmitOrder} className="flex-1 flex flex-col min-h-0">
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {/* Delivery Mode */}
              <div>
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                  Como deseja receber ou consumir seu pedido?
                </p>
                <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setDeliveryMode('entrega')}
                    className={`py-2 px-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                      deliveryMode === 'entrega'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Entrega ({deliveryFee === 0 ? 'Grátis' : formatCurrencyBRL(deliveryFee)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeliveryMode('retirada')}
                    className={`py-2 px-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                      deliveryMode === 'retirada'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Retirada (Grátis)
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeliveryMode('salao')}
                    className={`py-2 px-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                      deliveryMode === 'salao'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    No Salão (Grátis)
                  </button>
                </div>
              </div>

              {/* Customer Info */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="chk-name"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Seu Nome
                  </label>
                  <input
                    id="chk-name"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Ex.: Mariana Alves"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
                <div>
                  <label
                    htmlFor="chk-phone"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    WhatsApp (p/ atualizações)
                  </label>
                  <input
                    id="chk-phone"
                    required
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="(11) 99999-9999"
                    className="w-full px-3 py-2 text-sm font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
              </div>

              {deliveryMode === 'entrega' ? (
                <div className="space-y-3">
                  {storeLoc.city && storeLoc.restrictDeliveryToCity && (
                    <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400 shrink-0" aria-hidden="true" />
                        <span>
                          Entregas apenas em{' '}
                          <strong className="text-slate-900 dark:text-white">
                            {storeLoc.formattedCity || storeLoc.city}
                          </strong>
                        </span>
                      </span>
                    </div>
                  )}

                  <div className="grid grid-cols-12 gap-3">
                    <div className="col-span-5">
                      <label
                        htmlFor="chk-cep"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        CEP (opcional)
                      </label>
                      <input
                        id="chk-cep"
                        value={cep}
                        onChange={(e) => {
                          const raw = e.target.value.replace(/\D/g, '').slice(0, 8);
                          const formatted =
                            raw.length > 5
                              ? `${raw.slice(0, 5)}-${raw.slice(5)}`
                              : raw;
                          setCep(formatted);
                          setCepError('');
                          if (raw.length === 8) {
                            handleLookupCep(raw);
                          } else {
                            setCepCity('');
                          }
                        }}
                        placeholder="00000-000"
                        className="w-full px-3 py-2 text-sm font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                    </div>
                    <div className="col-span-7">
                      <label
                        htmlFor="chk-address"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Endereço e Número
                      </label>
                      <input
                        id="chk-address"
                        required
                        value={address}
                        onChange={(e) => {
                          setAddress(e.target.value);
                          setCalculatedDistanceKm(null);
                          setDistanceNote(null);
                        }}
                        placeholder="Rua, Avenida e número"
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                    </div>
                  </div>

                  {cepLoading && (
                    <p className="text-[11px] text-slate-500">Consultando CEP...</p>
                  )}

                  {(cepError || quote.cityBlocked) && (
                    <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 text-xs font-medium text-red-700 dark:text-red-300">
                      {cepError || quote.cityBlockedReason}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="chk-neighborhood"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Bairro{storeLoc.city ? ` (${storeLoc.city})` : ''}
                      </label>
                      <input
                        id="chk-neighborhood"
                        required
                        list="chk-neighborhood-options"
                        value={neighborhood}
                        onChange={(e) => {
                          setNeighborhood(e.target.value);
                          setCalculatedDistanceKm(null);
                          setDistanceNote(null);
                        }}
                        placeholder={
                          neighborhoodOptions[0]
                            ? `Ex.: ${neighborhoodOptions[0]}`
                            : 'Ex.: Centro'
                        }
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                      {neighborhoodOptions.length > 0 && (
                        <datalist id="chk-neighborhood-options">
                          {neighborhoodOptions.map((nb) => (
                            <option key={nb} value={nb} />
                          ))}
                        </datalist>
                      )}
                    </div>
                    <div>
                      <label
                        htmlFor="chk-complement"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Complemento
                      </label>
                      <input
                        id="chk-complement"
                        value={complement}
                        onChange={(e) => setComplement(e.target.value)}
                        placeholder="Apto / Bloco"
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                      />
                    </div>
                  </div>

                  {/* Dynamic Distance / Neighborhood Fee Feedback */}
                  {store.deliveryFeeMode === 'distancia' && (
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                          <Navigation className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" aria-hidden="true" />
                          <span>Frete calculado pela distância</span>
                        </span>
                        <button
                          type="button"
                          disabled={calculatingDistance || address.trim().length < 4}
                          onClick={handleCalculateDistanceFee}
                          className="px-3 py-1 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 rounded-md disabled:opacity-50 whitespace-nowrap"
                        >
                          {calculatingDistance ? 'Calculando...' : 'Calcular Frete'}
                        </button>
                      </div>
                      {distanceNote ? (
                        <p
                          className={`text-xs font-mono-tabular ${
                            distanceOutOfRange
                              ? 'text-amber-700 dark:text-amber-400 font-semibold'
                              : 'text-emerald-700 dark:text-emerald-400 font-medium'
                          }`}
                        >
                          {distanceNote} ·{' '}
                          <strong>
                            {deliveryFee === 0 ? 'Grátis' : formatCurrencyBRL(deliveryFee)}
                          </strong>
                        </p>
                      ) : (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Informe seu endereço e toque em Calcular Frete para obter a taxa exata em km ({calculatedDurationMin ? `~${calculatedDurationMin} min` : `taxa base ${formatCurrencyBRL(deliveryFee)}`}).
                        </p>
                      )}
                    </div>
                  )}

                  {store.deliveryFeeMode === 'bairro' && (
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" aria-hidden="true" />
                        <span>{quote.matchedRuleLabel}</span>
                      </span>
                      <strong className="font-mono-tabular text-slate-900 dark:text-white">
                        {deliveryFee === 0 ? 'Grátis' : formatCurrencyBRL(deliveryFee)}
                      </strong>
                    </div>
                  )}
                </div>
              ) : deliveryMode === 'salao' ? (
                <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">
                      Almoço no Salão (Consumo no Local)
                    </p>
                    <p className="mt-0.5">
                      {store.address} · {store.neighborhood} · sem taxa de entrega.
                    </p>
                  </div>
                  <div>
                    <label
                      htmlFor="chk-table"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Número da Mesa (opcional)
                    </label>
                    <input
                      id="chk-table"
                      value={tableNumber}
                      onChange={(e) => setTableNumber(e.target.value)}
                      placeholder="Ex.: Mesa 04 (deixe em branco se ainda estiver chegando)"
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>
                </div>
              ) : (
                <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-slate-600 dark:text-slate-300">
                  <p className="font-semibold text-slate-900 dark:text-white">
                    Endereço para Retirada
                  </p>
                  <p className="mt-0.5">
                    {store.address} · {store.neighborhood} (previsão ~{etaBreakdown.totalEstimatedMinutes} min)
                  </p>
                </div>
              )}

              {/* Payment Methods */}
              <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Forma de Pagamento
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {enabledPaymentMethods.map((method) => {
                    const feeTag = method.passFeeToCustomer
                      ? formatPaymentFeeTag(method)
                      : null;
                    return (
                      <button
                        key={method.id}
                        type="button"
                        onClick={() => setPaymentMethod(method.id)}
                        className={`px-3 py-2.5 text-xs font-medium text-left rounded-lg border transition-colors ${
                          paymentMethod === method.id
                            ? 'bg-brand-50 border-brand-600 text-brand-800 dark:bg-brand-950/50 dark:border-brand-500 dark:text-brand-300'
                            : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <span className="block font-semibold">{method.name}</span>
                        {feeTag && (
                          <span className="block text-[10px] font-mono-tabular text-amber-700 dark:text-amber-400 mt-0.5">
                            +{feeTag}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {paymentFeeCalc.passedToCustomer && paymentFeeCalc.customerSurcharge > 0 && (
                  <div className="px-3 py-2 bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg flex items-center justify-between text-xs text-amber-900 dark:text-amber-200">
                    <span>
                      Taxa da forma de pagamento ({formatPaymentFeeTag(selectedPaymentConfig!)})
                    </span>
                    <strong className="font-mono-tabular">
                      +{formatCurrencyBRL(paymentFeeCalc.customerSurcharge)}
                    </strong>
                  </div>
                )}

                {isPixPayment && (
                  <div className="p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
                    <QrCode className="w-4 h-4 shrink-0 mt-0.5 text-brand-600 dark:text-brand-400" />
                    <span>
                      Ao confirmar o pedido, exibiremos o código Pix Copia e Cola exato no valor de{' '}
                      <strong className="font-mono-tabular">{formatCurrencyBRL(total)}</strong>.
                    </span>
                  </div>
                )}

                {paymentMethod === 'cartao_entrega' && (
                  <div className="p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg space-y-2">
                    <label
                      htmlFor="card-brand"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Modalidade na maquininha
                    </label>
                    <select
                      id="card-brand"
                      value={cardBrandOnDelivery}
                      onChange={(e) => setCardBrandOnDelivery(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    >
                      <option value="Crédito">Cartão de Crédito</option>
                      <option value="Débito">Cartão de Débito</option>
                      <option value="Vale-Refeição">Vale-Refeição (VR / Alelo / Sodexo)</option>
                    </select>
                  </div>
                )}

                {isCashPayment && (
                  <div className="p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg space-y-2.5">
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={needsChange}
                        onChange={(e) => setNeedsChange(e.target.checked)}
                        className="accent-brand-600 w-4 h-4"
                      />
                      <span>Preciso de troco</span>
                    </label>
                    {needsChange && (
                      <div className="space-y-1">
                        <label
                          htmlFor="change-for"
                          className="block text-xs text-slate-600 dark:text-slate-400"
                        >
                          Troco para quanto? (R$)
                        </label>
                        <input
                          id="change-for"
                          type="number"
                          min={total}
                          step="1"
                          required
                          value={changeFor}
                          onChange={(e) => setChangeFor(e.target.value)}
                          placeholder="Ex.: 100"
                          className="w-full px-3 py-2 text-sm font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                        />
                        {changeAmount > 0 && (
                          <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400 font-mono-tabular">
                            Entregador levará {formatCurrencyBRL(changeAmount)} de troco
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {isOnlinePayment && (
                  <div className="p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg space-y-2 text-xs">
                    <div className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                      <CreditCard className="w-4 h-4 text-brand-600 dark:text-brand-400" />
                      <span>Pagamento Online</span>
                    </div>
                    <input
                      type="text"
                      maxLength={4}
                      value={onlineCardLast4}
                      onChange={(e) => setOnlineCardLast4(e.target.value.replace(/\D/g, ''))}
                      placeholder="4 últimos dígitos do cartão (opcional)"
                      className="w-full px-3 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="chk-notes"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Observações gerais do pedido
                </label>
                <input
                  id="chk-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ex.: Interfone 42, não tocar campainha..."
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
              </div>

              {submitError && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400">
                  {submitError}
                </p>
              )}
            </div>

            <div className="p-6 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center gap-3">
              <button
                type="button"
                onClick={() => setStep('cart')}
                className="px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                Voltar
              </button>
              <button
                type="submit"
                disabled={submitting || (deliveryMode === 'entrega' && Boolean(quote.cityBlocked))}
                className="flex-1 py-2.5 px-4 text-sm font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg font-mono-tabular disabled:opacity-60"
              >
                {submitting
                  ? 'Enviando Pedido...'
                  : deliveryMode === 'entrega' && quote.cityBlocked
                    ? 'Fora da cidade atendida'
                    : `Confirmar · ${formatCurrencyBRL(total)}`}
              </button>
            </div>
          </form>
        )}

        {/* STEP 3: CONFIRMED & TRACKING */}
        {step === 'confirmed' && confirmedOrder && (
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            <div className="p-4 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl space-y-1">
              <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300 font-semibold text-sm">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Pedido #{confirmedOrder.orderNumber} enviado para a cozinha</span>
              </div>
              <p className="text-xs text-emerald-700 dark:text-emerald-400">
                Previsão:{' '}
                {confirmedEta && confirmedEta.prepMinutes > 0 && confirmedEta.deliveryMinutes > 0
                  ? `~${confirmedEta.totalEstimatedMinutes} min (preparo ${confirmedEta.prepMinutes} min + entrega ${confirmedEta.deliveryMinutes} min)`
                  : `~${confirmedEta?.totalEstimatedMinutes ?? store.estimatedMinutes} min`}{' '}
                · Enviaremos atualizações no WhatsApp {confirmedOrder.customerPhone}.
              </p>
            </div>

            {(confirmedOrder.paymentMethod === 'pix' ||
              findPaymentMethodConfig(store, confirmedOrder.paymentMethod)?.kind ===
                'pix') && (
              <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900 dark:text-white">
                    Pagamento via Pix Copia e Cola
                  </span>
                  <span className="text-xs font-mono-tabular font-bold text-slate-900 dark:text-white">
                    {formatCurrencyBRL(confirmedOrder.total)}
                  </span>
                </div>
                {pixCode ? (
                  <>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
                      <p>
                        <strong>Chave Pix:</strong>{' '}
                        <span className="font-mono-tabular">{store.pixKey}</span>
                      </p>
                      <p>
                        <strong>Favorecido:</strong>{' '}
                        {store.pixRecipientName?.trim() || store.name}
                        {store.pixBankName?.trim() ? ` · ${store.pixBankName.trim()}` : ''}
                      </p>
                      {store.pixInstructions?.trim() && (
                        <p className="text-slate-500 dark:text-slate-400">
                          {store.pixInstructions.trim()}
                        </p>
                      )}
                    </div>
                    <p className="text-[11px] font-mono-tabular break-all p-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-600 dark:text-slate-400">
                      {pixCode}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(pixCode).catch(() => {});
                        setCopiedPix(true);
                        setTimeout(() => setCopiedPix(false), 2500);
                      }}
                      className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 rounded-lg"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>{copiedPix ? 'Código Pix Copiado!' : 'Copiar Código Pix'}</span>
                    </button>
                  </>
                ) : (
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    A chave Pix da loja ainda não foi cadastrada. Enviaremos os dados de pagamento pelo WhatsApp em instantes.
                  </p>
                )}
              </div>
            )}

            <div className="space-y-2 text-xs border-t border-slate-200 dark:border-slate-800 pt-4">
              <div className="flex justify-between">
                <span className="text-slate-500">Status atual</span>
                <span className={`font-semibold ${ORDER_STATUS_META[confirmedOrder.status].textClass}`}>
                  {ORDER_STATUS_META[confirmedOrder.status].label} · {formatTimeBR(confirmedOrder.createdAt)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Pagamento</span>
                <span className="font-medium text-slate-900 dark:text-white">
                  {getOrderPaymentLabel(confirmedOrder, store)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Recebimento</span>
                <span className="font-medium text-slate-900 dark:text-white">
                  {confirmedOrder.address}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleResetAndClose}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg"
            >
              Voltar ao Cardápio
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
