import type {
  DeliveryMode,
  DistanceFeeTier,
  NeighborhoodFeeRule,
  PaymentMethod,
  StoreSettings,
} from '@/types/delivery';

import {
  detectForeignCityInText,
  isSameCity,
  parseStoreLocation,
} from '@/lib/brazil-cities';

export interface DeliveryQuote {
  deliveryFee: number;
  freeDeliveryApplied: boolean;
  matchedRuleLabel: string;
  estimatedMinutes: number;
  outOfRange: boolean;
  cityBlocked?: boolean;
  cityBlockedReason?: string;
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function sortDistanceTiers(tiers?: DistanceFeeTier[]): DistanceFeeTier[] {
  if (!Array.isArray(tiers)) return [];
  return [...tiers]
    .filter((t) => Number.isFinite(t.maxKm) && t.maxKm > 0 && Number.isFinite(t.fee))
    .sort((a, b) => a.maxKm - b.maxKm);
}

export function findNeighborhoodRule(
  rules: NeighborhoodFeeRule[] | undefined,
  neighborhood: string | undefined,
): NeighborhoodFeeRule | null {
  if (!Array.isArray(rules) || !neighborhood?.trim()) return null;
  const target = normalizeText(neighborhood);
  if (!target) return null;

  const exact = rules.find((r) => normalizeText(r.neighborhood) === target);
  if (exact) return exact;

  return (
    rules.find((r) => {
      const ruleNorm = normalizeText(r.neighborhood);
      return (
        ruleNorm.length >= 3 &&
        (target.includes(ruleNorm) || ruleNorm.includes(target))
      );
    }) ?? null
  );
}

export function calculateDeliveryQuote(params: {
  store: StoreSettings;
  subtotal: number;
  deliveryMode: DeliveryMode;
  neighborhood?: string;
  distanceKm?: number | null;
  destinationCity?: string;
  destinationAddress?: string;
}): DeliveryQuote {
  const {
    store,
    subtotal,
    deliveryMode,
    neighborhood,
    distanceKm,
    destinationCity,
    destinationAddress,
  } = params;

  if (deliveryMode === 'retirada' || deliveryMode === 'salao') {
    return {
      deliveryFee: 0,
      freeDeliveryApplied: false,
      matchedRuleLabel:
        deliveryMode === 'salao'
          ? 'Almoço no salão (sem taxa)'
          : 'Retirada no balcão (sem taxa)',
      estimatedMinutes: store.estimatedMinutes,
      outOfRange: false,
      cityBlocked: false,
    };
  }

  // Enforce city restriction if enabled (default: true)
  const storeLoc = parseStoreLocation(store);
  if (storeLoc.restrictDeliveryToCity && storeLoc.city) {
    const explicitForeign =
      destinationCity?.trim() && !isSameCity(destinationCity, storeLoc.city)
        ? destinationCity.trim()
        : null;
    const textForeign =
      !explicitForeign && (destinationAddress || neighborhood)
        ? detectForeignCityInText(
            [destinationAddress, neighborhood].filter(Boolean).join(', '),
            storeLoc.city,
          )
        : null;
    const foreignCity = explicitForeign || textForeign;
    if (foreignCity) {
      const reason = `Entregamos apenas em ${storeLoc.formattedCity || storeLoc.city}. Não realizamos entregas para ${foreignCity}.`;
      return {
        deliveryFee: Number(store.deliveryFee.toFixed(2)),
        freeDeliveryApplied: false,
        matchedRuleLabel: `Fora da cidade atendida (${foreignCity})`,
        estimatedMinutes: store.estimatedMinutes,
        outOfRange: true,
        cityBlocked: true,
        cityBlockedReason: reason,
      };
    }
  }

  const mode = store.deliveryFeeMode ?? 'fixa';
  const sortedTiers = sortDistanceTiers(store.distanceFeeTiers);
  const maxKmLimit =
    typeof store.maxDeliveryKm === 'number' && store.maxDeliveryKm > 0
      ? store.maxDeliveryKm
      : sortedTiers.length > 0
        ? sortedTiers[sortedTiers.length - 1].maxKm
        : 15;

  let baseFee = store.deliveryFee;
  let estimatedMinutes = store.estimatedMinutes;
  let matchedRuleLabel = storeLoc.city
    ? `Taxa fixa · ${storeLoc.formattedCity}`
    : `Taxa fixa padrão`;
  let outOfRange = false;

  if (mode === 'distancia') {
    if (typeof distanceKm === 'number' && Number.isFinite(distanceKm) && distanceKm >= 0) {
      if (distanceKm > maxKmLimit) {
        outOfRange = true;
        const lastTier = sortedTiers[sortedTiers.length - 1];
        baseFee = lastTier ? lastTier.fee : store.deliveryFee;
        estimatedMinutes = lastTier?.estimatedMinutes ?? store.estimatedMinutes;
        matchedRuleLabel = `${distanceKm.toFixed(1)} km (acima do raio máx. de ${maxKmLimit} km)`;
      } else {
        const tier = sortedTiers.find((t) => distanceKm <= t.maxKm);
        if (tier) {
          baseFee = tier.fee;
          estimatedMinutes = tier.estimatedMinutes ?? store.estimatedMinutes;
          matchedRuleLabel = `${distanceKm.toFixed(1)} km · Faixa até ${tier.maxKm} km`;
        } else if (sortedTiers.length > 0) {
          const fallbackTier = sortedTiers[sortedTiers.length - 1];
          baseFee = fallbackTier.fee;
          estimatedMinutes = fallbackTier.estimatedMinutes ?? store.estimatedMinutes;
          matchedRuleLabel = `${distanceKm.toFixed(1)} km · Faixa até ${fallbackTier.maxKm} km`;
        }
      }
    } else {
      // Fallback before address is calculated
      const firstTier = sortedTiers[0];
      baseFee = firstTier ? firstTier.fee : store.deliveryFee;
      matchedRuleLabel =
        sortedTiers.length > 0
          ? `Por distância (a partir de ${sortedTiers[0].maxKm} km)`
          : 'Taxa por distância';
    }
  } else if (mode === 'bairro') {
    const matched = findNeighborhoodRule(store.neighborhoodFees, neighborhood);
    if (matched) {
      baseFee = matched.fee;
      estimatedMinutes = matched.estimatedMinutes ?? store.estimatedMinutes;
      matchedRuleLabel = storeLoc.city
        ? `Bairro ${matched.neighborhood} (${storeLoc.city})`
        : `Bairro ${matched.neighborhood}`;
    } else {
      matchedRuleLabel = neighborhood?.trim()
        ? `Bairro fora da lista (taxa padrão)`
        : storeLoc.city
          ? `Selecione um bairro de ${storeLoc.city}`
          : `Taxa por bairro (padrão)`;
    }
  }

  const freeDeliveryApplied =
    store.freeDeliveryMin > 0 && subtotal >= store.freeDeliveryMin && !outOfRange;

  return {
    deliveryFee: freeDeliveryApplied ? 0 : Number(baseFee.toFixed(2)),
    freeDeliveryApplied,
    matchedRuleLabel: freeDeliveryApplied
      ? `Frete grátis (acima de R$ ${store.freeDeliveryMin.toFixed(2).replace('.', ',')})`
      : matchedRuleLabel,
    estimatedMinutes,
    outOfRange,
    cityBlocked: false,
  };
}

export const ALL_PAYMENT_METHODS: PaymentMethod[] = [
  'pix',
  'cartao_entrega',
  'dinheiro',
  'pagamento_online',
];

export function getAcceptedPaymentMethods(
  store?: Pick<StoreSettings, 'acceptedPaymentMethods'> | null,
): PaymentMethod[] {
  const configured = store?.acceptedPaymentMethods;
  if (Array.isArray(configured) && configured.length > 0) {
    const unique: PaymentMethod[] = [];
    for (const method of configured) {
      if (
        (ALL_PAYMENT_METHODS as readonly string[]).includes(method) &&
        !unique.includes(method)
      ) {
        unique.push(method);
      }
    }
    if (unique.length > 0) return unique;
  }
  return [...ALL_PAYMENT_METHODS];
}

export interface OrderEtaBreakdown {
  prepMinutes: number;
  deliveryMinutes: number;
  totalEstimatedMinutes: number;
}

export function computeOrderEstimatedMinutes(params: {
  itemsPrepMinutes: number[];
  deliveryMode: DeliveryMode;
  deliveryTravelMinutes?: number | null;
  storeDefaultMinutes?: number;
}): OrderEtaBreakdown {
  const validPrepValues = params.itemsPrepMinutes.filter(
    (v) => typeof v === 'number' && Number.isFinite(v) && v > 0,
  );
  const maxItemPrep =
    validPrepValues.length > 0 ? Math.round(Math.max(...validPrepValues)) : 0;
  const fallbackStoreMin = Math.max(
    5,
    Math.round(params.storeDefaultMinutes || 30),
  );

  if (params.deliveryMode === 'retirada' || params.deliveryMode === 'salao') {
    const prepMinutes = maxItemPrep > 0 ? maxItemPrep : fallbackStoreMin;
    return {
      prepMinutes,
      deliveryMinutes: 0,
      totalEstimatedMinutes: prepMinutes,
    };
  }

  const deliveryMinutes =
    typeof params.deliveryTravelMinutes === 'number' &&
    Number.isFinite(params.deliveryTravelMinutes) &&
    params.deliveryTravelMinutes > 0
      ? Math.round(params.deliveryTravelMinutes)
      : 0;

  if (maxItemPrep > 0) {
    return {
      prepMinutes: maxItemPrep,
      deliveryMinutes,
      totalEstimatedMinutes: maxItemPrep + deliveryMinutes,
    };
  }

  return {
    prepMinutes: 0,
    deliveryMinutes: deliveryMinutes || fallbackStoreMin,
    totalEstimatedMinutes: deliveryMinutes || fallbackStoreMin,
  };
}
