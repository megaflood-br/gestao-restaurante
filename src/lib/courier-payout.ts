import type {
  Courier,
  CourierFeeMode,
  Order,
  StoreSettings,
} from '@/types/delivery';

export function getStoreDateKey(
  dateLike: Date | string,
  timeZone?: string,
): string {
  const tz = timeZone?.trim() || 'America/Sao_Paulo';
  const date = typeof dateLike === 'string' ? new Date(dateLike) : dateLike;
  if (Number.isNaN(date.getTime())) {
    return typeof dateLike === 'string' ? dateLike.slice(0, 10) : '';
  }
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function getEffectiveCourierFeeMode(
  courier?: Pick<Courier, 'feeMode'> | null,
): CourierFeeMode {
  return courier?.feeMode === 'valor_fixo' ? 'valor_fixo' : 'taxa_entrega';
}

export function getCourierFallbackUnitFee(
  courier: Pick<Courier, 'feePerDelivery'> | null | undefined,
  store: Pick<StoreSettings, 'deliveryFee'>,
): number {
  const candidate =
    typeof courier?.feePerDelivery === 'number' &&
    Number.isFinite(courier.feePerDelivery) &&
    courier.feePerDelivery >= 0
      ? courier.feePerDelivery
      : store.deliveryFee;
  return Math.max(0, Number((Number(candidate) || 0).toFixed(2)));
}

export function getOrderCourierFee(
  order: Pick<Order, 'deliveryFee' | 'deliveryMode'>,
  courier: Pick<Courier, 'feeMode' | 'feePerDelivery'> | null | undefined,
  store: Pick<StoreSettings, 'deliveryFee'>,
  override?: {
    mode?: CourierFeeMode;
    fixedUnitFee?: number;
  },
): number {
  const mode = override?.mode ?? getEffectiveCourierFeeMode(courier);

  if (mode === 'valor_fixo') {
    const fixed =
      typeof override?.fixedUnitFee === 'number' &&
      Number.isFinite(override.fixedUnitFee) &&
      override.fixedUnitFee >= 0
        ? override.fixedUnitFee
        : getCourierFallbackUnitFee(courier, store);
    return Number(fixed.toFixed(2));
  }

  // Modo 'taxa_entrega': repassa o valor real da taxa de entrega do pedido
  if (order.deliveryMode !== 'entrega') {
    return 0;
  }
  const orderFee =
    typeof order.deliveryFee === 'number' && Number.isFinite(order.deliveryFee)
      ? Math.max(0, order.deliveryFee)
      : 0;
  return Number(orderFee.toFixed(2));
}

export function getCourierDeliveredOrdersForDate(
  orders: Order[],
  courierId: string,
  dateKey: string,
  timeZone?: string,
): Order[] {
  return orders.filter(
    (o) =>
      o.courierId === courierId &&
      o.status === 'finalizado' &&
      getStoreDateKey(o.createdAt, timeZone) === dateKey,
  );
}

export function calculateCourierDeliveryFeesTotal(params: {
  orders: Array<Pick<Order, 'deliveryFee' | 'deliveryMode'>>;
  deliveriesCount: number;
  courier?: Pick<Courier, 'feeMode' | 'feePerDelivery'> | null;
  store: Pick<StoreSettings, 'deliveryFee'>;
  overrideMode?: CourierFeeMode;
  overrideFixedUnitFee?: number;
}): number {
  const {
    orders,
    deliveriesCount,
    courier,
    store,
    overrideMode,
    overrideFixedUnitFee,
  } = params;
  const qty = Math.max(0, Math.round(deliveriesCount));
  const mode = overrideMode ?? getEffectiveCourierFeeMode(courier);
  const fixedUnit =
    typeof overrideFixedUnitFee === 'number' &&
    Number.isFinite(overrideFixedUnitFee) &&
    overrideFixedUnitFee >= 0
      ? overrideFixedUnitFee
      : getCourierFallbackUnitFee(courier, store);

  if (mode === 'valor_fixo') {
    return Number((qty * fixedUnit).toFixed(2));
  }

  if (qty === 0) return 0;

  const matchedSlice = orders.slice(0, qty);
  const realOrdersTotal = matchedSlice.reduce(
    (sum, order) =>
      sum +
      getOrderCourierFee(order, courier, store, {
        mode: 'taxa_entrega',
        fixedUnitFee: fixedUnit,
      }),
    0,
  );
  const extraCount = Math.max(0, qty - orders.length);
  const extraTotal = extraCount * fixedUnit;

  return Number((realOrdersTotal + extraTotal).toFixed(2));
}

export function getCourierTodaySummary(params: {
  courier: Courier;
  orders: Order[];
  store: StoreSettings;
  todayKey?: string;
}): {
  deliveriesCount: number;
  feesTotal: number;
  deliveredOrders: Order[];
  feeMode: CourierFeeMode;
} {
  const { courier, orders, store } = params;
  const todayKey = params.todayKey ?? getStoreDateKey(new Date(), store.timezone);
  const feeMode = getEffectiveCourierFeeMode(courier);
  const deliveredOrders = getCourierDeliveredOrdersForDate(
    orders,
    courier.id,
    todayKey,
    store.timezone,
  );

  // Se existem pedidos reais atribuídos a este entregador no histórico, confia nos pedidos do dia;
  // caso contrário (ex.: dados de demonstração sem pedidos vinculados), usa o contador do turno.
  const hasAnyCourierOrder = orders.some(
    (o) => o.courierId === courier.id && o.status !== 'cancelado',
  );
  const deliveriesCount = hasAnyCourierOrder
    ? deliveredOrders.length
    : Math.max(deliveredOrders.length, courier.deliveriesToday);

  const feesTotal = calculateCourierDeliveryFeesTotal({
    orders: deliveredOrders,
    deliveriesCount,
    courier,
    store,
    overrideMode: feeMode,
  });

  return {
    deliveriesCount,
    feesTotal,
    deliveredOrders,
    feeMode,
  };
}
