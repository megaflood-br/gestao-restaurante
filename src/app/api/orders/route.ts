import { NextRequest, NextResponse } from 'next/server';
import { getDeliveryStore, persistDeliveryStore } from '@/lib/server-store';
import { withTenantHandler } from '@/lib/tenant-request';
import {
  getEvolutionEnvConfig,
  isPhoneOptedOut,
  sendEvolutionText,
} from '@/lib/evolution-client';
import {
  applyOrderStockDeduction,
  reverseOrderStockDeduction,
} from '@/lib/stock-engine';
import {
  computeRewardDiscountOnOrder,
  findCustomerByPhone,
  getCustomerOrders,
  isRecurringBillingCustomer,
  upsertCustomerAndAwardOrderPoints,
} from '@/lib/crm-engine';
import {
  calculateDeliveryQuote,
  computePaymentFee,
  findPaymentMethodConfig,
  getAcceptedPaymentMethods,
} from '@/lib/delivery-pricing';
import {
  detectForeignCityInText,
  isSameCity,
  parseStoreLocation,
} from '@/lib/brazil-cities';
import {
  formatMenuItemDaysLabel,
  getStoreAvailability,
  isMenuItemAvailableOnDay,
} from '@/lib/store-hours';
import { formatCurrencyBRL, getPaymentMethodLabel } from '@/lib/formatters';
import {
  broadcastOrderEvent,
  getActivePriorityOrders,
} from '@/lib/realtime-bus';
import { authenticateRequest, getRolePolicy } from '@/lib/auth-server';
import { ensurePostClosingReviewSchedulerStarted } from '@/lib/review-campaign';
import type {
  DeliveryMode,
  Order,
  OrderItem,
  OrderPaymentStatus,
  OrderPriority,
  OrderSource,
  OrderStatus,
  PaymentMethod,
} from '@/types/delivery';

const VALID_RETROACTIVE_STATUSES: OrderStatus[] = [
  'finalizado',
  'pendente',
  'preparo',
  'pronto',
  'entrega',
  'cancelado',
];

interface CreateOrderPayload {
  source?: OrderSource;
  customerId?: string;
  customerName: string;
  customerPhone?: string;
  address: string;
  neighborhood: string;
  city?: string;
  cep?: string;
  complement?: string;
  deliveryMode: DeliveryMode;
  tableNumber?: string;
  paymentMethod: PaymentMethod;
  paymentStatus?: OrderPaymentStatus;
  changeFor?: number;
  couponCode?: string;
  loyaltyRewardId?: string;
  saveToCrm?: boolean;
  distanceKm?: number;
  deliveryFee?: number;
  priority?: OrderPriority;
  priorityReason?: string;
  notes?: string;
  items: OrderItem[];
  retroactive?: boolean;
  retroactiveDate?: string;
  retroactiveStatus?: OrderStatus;
  retroactiveNote?: string;
  platformFeeAmount?: number;
  platformFeePercent?: number;
  platformFeeNote?: string;
  courierId?: string;
  deductStock?: boolean;
  skipWhatsappNotification?: boolean;
}

async function handleGET(request: NextRequest) {
  ensurePostClosingReviewSchedulerStarted();
  const db = getDeliveryStore();
  const { searchParams } = new URL(request.url);
  const orderNumberParam = searchParams.get('orderNumber');

  if (orderNumberParam) {
    const num = Number(orderNumberParam);
    const found = db.orders.find((o) => o.orderNumber === num);
    if (!found) {
      return NextResponse.json(
        { ok: false, error: 'Pedido não encontrado.' },
        { status: 404 },
      );
    }
    return NextResponse.json({ ok: true, order: found });
  }

  return NextResponse.json({ ok: true, orders: db.orders });
}

async function handlePOST(request: NextRequest) {
  ensurePostClosingReviewSchedulerStarted();
  try {
    const body = (await request.json()) as CreateOrderPayload;
    const db = getDeliveryStore();
    const isRetroactive = body.retroactive === true;

    let orderTimestamp = new Date().toISOString();
    let resolvedStatus: OrderStatus =
      !isRetroactive && db.store.autoAcceptOrders ? 'preparo' : 'pendente';
    let resolvedCourierId: string | undefined;

    if (isRetroactive) {
      const { user } = authenticateRequest(request);
      if (!user) {
        return NextResponse.json(
          { ok: false, error: 'Sessão expirada. Faça login para lançar comandas retroativas.' },
          { status: 401 },
        );
      }
      const allowedModules = getRolePolicy(user.role).allowedModules;
      if (!allowedModules.includes('pedidos')) {
        return NextResponse.json(
          { ok: false, error: 'Sem permissão para criar comandas retroativas.' },
          { status: 403 },
        );
      }

      if (!body.retroactiveDate || typeof body.retroactiveDate !== 'string') {
        return NextResponse.json(
          { ok: false, error: 'Informe a data e o horário da comanda retroativa.' },
          { status: 400 },
        );
      }

      const parsedDate = new Date(body.retroactiveDate);
      if (Number.isNaN(parsedDate.getTime())) {
        return NextResponse.json(
          { ok: false, error: 'Data/horário retroativo inválido.' },
          { status: 400 },
        );
      }

      const nowMs = Date.now();
      const maxPastMs = nowMs - 5 * 365 * 24 * 60 * 60 * 1000;
      if (parsedDate.getTime() > nowMs + 5 * 60 * 1000) {
        return NextResponse.json(
          { ok: false, error: 'A data do lançamento retroativo não pode ser futura.' },
          { status: 400 },
        );
      }
      if (parsedDate.getTime() < maxPastMs) {
        return NextResponse.json(
          { ok: false, error: 'Data retroativa fora do limite permitido (máximo 5 anos).' },
          { status: 400 },
        );
      }

      orderTimestamp = parsedDate.toISOString();
      resolvedStatus =
        body.retroactiveStatus &&
        VALID_RETROACTIVE_STATUSES.includes(body.retroactiveStatus)
          ? body.retroactiveStatus
          : 'finalizado';

      if (body.courierId && body.deliveryMode === 'entrega') {
        const courierExists = db.couriers.some((c) => c.id === body.courierId);
        if (courierExists) {
          resolvedCourierId = body.courierId;
        }
      }
    }

    const isInHouseChannel =
      body.source === 'balcao' ||
      body.source === 'salao' ||
      body.source === 'ifood' ||
      body.source === '99food' ||
      body.source === 'outra_plataforma' ||
      body.deliveryMode === 'salao';

    const availability = getStoreAvailability(db.store);
    if (!isRetroactive && !availability.isOpen && !isInHouseChannel) {
      return NextResponse.json(
        {
          ok: false,
          error:
            availability.closedReason ||
            'A loja está fechada para novos pedidos no momento.',
        },
        { status: 400 },
      );
    }

    const phoneText = (body.customerPhone ?? '').trim();
    const isPhoneOptional = isRetroactive || body.deliveryMode === 'salao' || body.source === 'salao';
    if (
      !body.customerName?.trim() ||
      (!isPhoneOptional && !phoneText) ||
      !body.items?.length
    ) {
      return NextResponse.json(
        {
          ok: false,
          error: isPhoneOptional
            ? 'Preencha o nome do cliente e ao menos um item na comanda.'
            : 'Preencha nome, telefone e ao menos um item no pedido.',
        },
        { status: 400 },
      );
    }

    if (!isRetroactive && !isInHouseChannel) {
      const acceptedMethods = getAcceptedPaymentMethods(db.store);
      if (!acceptedMethods.includes(body.paymentMethod)) {
        return NextResponse.json(
          {
            ok: false,
            error:
              'A forma de pagamento escolhida não está habilitada nesta loja.',
          },
          { status: 400 },
        );
      }

      for (const orderItem of body.items) {
        const menuMatch = db.menuItems.find((m) => m.id === orderItem.menuItemId);
        if (menuMatch && !isMenuItemAvailableOnDay(menuMatch, availability.currentDayIndex)) {
          return NextResponse.json(
            {
              ok: false,
              error: `O prato "${menuMatch.name}" está disponível apenas em: ${formatMenuItemDaysLabel(menuMatch.availableDays)}.`,
            },
            { status: 400 },
          );
        }
      }
    }

    const subtotal = body.items.reduce((sum, item) => sum + item.totalPrice, 0);
    let discount = 0;
    let appliedCoupon: string | undefined;

    if (body.couponCode?.trim()) {
      const normalized = body.couponCode.trim().toUpperCase();
      const coupon = db.coupons.find(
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

    // Enforce store city delivery restriction on delivery orders
    if (body.deliveryMode === 'entrega') {
      const storeLoc = parseStoreLocation(db.store);
      if (storeLoc.restrictDeliveryToCity && storeLoc.city) {
        let destCity = body.city?.trim() || '';
        const cepDigits = (body.cep ?? '').replace(/\D/g, '');
        if (!destCity && cepDigits.length === 8) {
          try {
            const cepRes = await fetch(
              `https://viacep.com.br/ws/${cepDigits}/json/`,
              { signal: AbortSignal.timeout(3500) },
            );
            if (cepRes.ok) {
              const cepData = (await cepRes.json()) as {
                erro?: boolean;
                localidade?: string;
              };
              if (!cepData.erro && cepData.localidade) {
                destCity = cepData.localidade;
              }
            }
          } catch {
            // Ignore ViaCEP timeout during order submission
          }
        }

        const foreignExplicit =
          destCity && !isSameCity(destCity, storeLoc.city) ? destCity : null;
        const foreignInText =
          !foreignExplicit
            ? detectForeignCityInText(
                [body.address, body.neighborhood].filter(Boolean).join(', '),
                storeLoc.city,
              )
            : null;
        const blockedCity = foreignExplicit || foreignInText;
        if (blockedCity) {
          return NextResponse.json(
            {
              ok: false,
              error: `Entregamos apenas em ${storeLoc.formattedCity || storeLoc.city}. Não realizamos entregas para ${blockedCity}.`,
            },
            { status: 400 },
          );
        }
      }
    }

    const quote = calculateDeliveryQuote({
      store: db.store,
      subtotal,
      deliveryMode: body.deliveryMode,
      neighborhood: body.neighborhood,
      distanceKm: body.distanceKm,
      destinationCity: body.city,
      destinationAddress: body.address,
    });

    if (quote.cityBlocked) {
      return NextResponse.json(
        {
          ok: false,
          error:
            quote.cityBlockedReason ||
            'Endereço fora da cidade de entrega configurada.',
        },
        { status: 400 },
      );
    }

    let deliveryFee =
      typeof body.deliveryFee === 'number' &&
      Number.isFinite(body.deliveryFee) &&
      body.deliveryFee >= 0 &&
      body.deliveryMode === 'entrega'
        ? Number(body.deliveryFee.toFixed(2))
        : quote.deliveryFee;

    const matchedCustomer =
      (body.customerId
        ? db.customers.find((c) => c.id === body.customerId)
        : undefined) ||
      (phoneText ? findCustomerByPhone(db.customers, phoneText) : undefined);

    let appliedRewardId: string | undefined;
    let appliedRewardTitle: string | undefined;
    if (body.loyaltyRewardId && matchedCustomer) {
      const reward = db.loyaltyRewards.find(
        (r) => r.id === body.loyaltyRewardId && r.active,
      );
      if (reward && matchedCustomer.pointsBalance >= reward.pointsCost) {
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

    const baseOrderTotal = Math.max(
      0,
      Number((subtotal + deliveryFee - discount).toFixed(2)),
    );
    const paymentMethodConfig = findPaymentMethodConfig(
      db.store,
      body.paymentMethod,
    );
    const resolvedPaymentMethodId: PaymentMethod =
      paymentMethodConfig?.id ?? body.paymentMethod;
    const resolvedPaymentLabel = getPaymentMethodLabel(
      resolvedPaymentMethodId,
      db.store,
      paymentMethodConfig?.name,
    );
    const feeCalc = computePaymentFee(baseOrderTotal, paymentMethodConfig);
    const total = Number((baseOrderTotal + feeCalc.customerSurcharge).toFixed(2));

    const rawPlatformFeePercent =
      typeof body.platformFeePercent === 'number' &&
      Number.isFinite(body.platformFeePercent) &&
      body.platformFeePercent > 0
        ? Math.min(100, Number(body.platformFeePercent.toFixed(2)))
        : undefined;
    const rawPlatformFeeAmount =
      typeof body.platformFeeAmount === 'number' &&
      Number.isFinite(body.platformFeeAmount) &&
      body.platformFeeAmount > 0
        ? Number(body.platformFeeAmount.toFixed(2))
        : rawPlatformFeePercent
          ? Number(((baseOrderTotal * rawPlatformFeePercent) / 100).toFixed(2))
          : 0;
    const resolvedPlatformFeeAmount = Math.min(
      total,
      Math.max(0, rawPlatformFeeAmount),
    );
    const resolvedPlatformFeeNote =
      resolvedPlatformFeeAmount > 0
        ? body.platformFeeNote?.trim().slice(0, 120) || undefined
        : undefined;
    const finalNetTotal = Math.max(
      0,
      Number((feeCalc.netTotal - resolvedPlatformFeeAmount).toFixed(2)),
    );

    const maxOrderNum = db.orders.reduce(
      (max, item) => Math.max(max, item.orderNumber),
      1040,
    );
    const nextNumber = maxOrderNum + 1;
    const now = new Date().toISOString();

    const rewardNote = appliedRewardTitle
      ? `Prêmio fidelidade resgatado: ${appliedRewardTitle}`
      : '';
    const cleanRetroNote = isRetroactive
      ? body.retroactiveNote?.trim().slice(0, 140) || undefined
      : undefined;
    const mergedNotes = [body.notes?.trim(), rewardNote].filter(Boolean).join(' · ');

    const isPriority = !isRetroactive && body.priority === 'prioritario';
    const cleanPhoneDigits = phoneText.replace(/\D/g, '');
    const initialHistory =
      resolvedStatus !== 'pendente'
        ? [
            { status: 'pendente' as OrderStatus, at: orderTimestamp },
            { status: resolvedStatus, at: orderTimestamp },
          ]
        : [{ status: resolvedStatus, at: orderTimestamp }];

    const cleanTableNumber =
      body.deliveryMode === 'salao'
        ? body.tableNumber?.trim().slice(0, 40) || undefined
        : undefined;

    const autoPaidByMethod =
      Boolean(paymentMethodConfig?.autoMarkPaid) ||
      resolvedPaymentMethodId === 'pagamento_online';

    const newOrder: Order = {
      id: `ord-${nextNumber}-${Date.now()}`,
      orderNumber: nextNumber,
      source: body.source ?? (body.deliveryMode === 'salao' ? 'salao' : 'cardapio'),
      customerId: matchedCustomer?.id,
      customerName: body.customerName.trim(),
      customerPhone: cleanPhoneDigits,
      address:
        body.deliveryMode === 'retirada'
          ? 'Retirada no Balcão'
          : body.deliveryMode === 'salao'
            ? cleanTableNumber
              ? `Salão · ${cleanTableNumber}`
              : 'Almoço no Salão'
            : (body.address || '').trim() || 'Não informado',
      neighborhood:
        body.deliveryMode === 'retirada' || body.deliveryMode === 'salao'
          ? db.store.neighborhood
          : (body.neighborhood || '').trim(),
      complement: body.complement?.trim() || undefined,
      deliveryMode: body.deliveryMode,
      tableNumber: cleanTableNumber,
      paymentMethod: resolvedPaymentMethodId,
      paymentMethodLabel: resolvedPaymentLabel,
      paymentFeePercent: feeCalc.feePercent || undefined,
      paymentFeeFixed: feeCalc.feeFixed || undefined,
      paymentFeeAmount: feeCalc.feeAmount || undefined,
      paymentFeePassedToCustomer: feeCalc.passedToCustomer || undefined,
      platformFeeAmount: resolvedPlatformFeeAmount || undefined,
      platformFeePercent:
        resolvedPlatformFeeAmount > 0 ? rawPlatformFeePercent : undefined,
      platformFeeNote: resolvedPlatformFeeNote,
      netTotal: finalNetTotal,
      paymentStatus:
        body.paymentStatus === 'pago' || body.paymentStatus === 'pendente'
          ? body.paymentStatus
          : matchedCustomer && isRecurringBillingCustomer(matchedCustomer)
            ? 'pendente'
            : autoPaidByMethod
              ? 'pago'
              : undefined,
      paidAt:
        body.paymentStatus === 'pago' ||
        (body.paymentStatus !== 'pendente' &&
          !(matchedCustomer && isRecurringBillingCustomer(matchedCustomer)) &&
          autoPaidByMethod)
          ? orderTimestamp
          : undefined,
      changeFor: body.changeFor,
      couponCode: appliedCoupon,
      loyaltyRewardId: appliedRewardId,
      loyaltyRewardTitle: appliedRewardTitle,
      subtotal: Number(subtotal.toFixed(2)),
      deliveryFee,
      distanceKm:
        typeof body.distanceKm === 'number' && Number.isFinite(body.distanceKm)
          ? Number(body.distanceKm.toFixed(2))
          : undefined,
      discount,
      total,
      status: resolvedStatus,
      courierId: resolvedCourierId,
      priority: isPriority ? 'prioritario' : 'normal',
      priorityReason: isPriority
        ? body.priorityReason?.trim() || 'Pedido marcado como prioritário'
        : undefined,
      notes: mergedNotes || undefined,
      items: body.items,
      retroactive: isRetroactive || undefined,
      retroactiveRecordedAt: isRetroactive ? now : undefined,
      retroactiveNote: cleanRetroNote,
      createdAt: orderTimestamp,
      updatedAt: orderTimestamp,
      history: initialHistory,
    };

    const shouldDeductStock = isRetroactive
      ? body.deductStock === true && resolvedStatus !== 'cancelado'
      : true;

    let stockMovementsGenerated: typeof db.stockMovements = [];
    if (shouldDeductStock) {
      const stockResult = applyOrderStockDeduction({
        order: newOrder,
        menuItems: db.menuItems,
        ingredients: db.ingredients,
        nowIso: orderTimestamp,
      });

      if (stockResult.deducted) {
        newOrder.stockDeducted = true;
        db.ingredients = stockResult.ingredients;
        db.stockMovements = [...stockResult.newMovements, ...db.stockMovements];
        stockMovementsGenerated = stockResult.newMovements;
      }
    }

    const shouldUpdateCrm =
      resolvedStatus !== 'cancelado' &&
      (Boolean(matchedCustomer) ||
        (body.saveToCrm !== false && cleanPhoneDigits.length >= 8));

    let crmPointsEarned = 0;
    if (shouldUpdateCrm) {
      const crmResult = upsertCustomerAndAwardOrderPoints({
        customers: db.customers,
        loyaltyConfig: db.loyaltyConfig,
        loyaltyPromotions: db.loyaltyPromotions,
        loyaltyRewards: db.loyaltyRewards,
        loyaltyTransactions: db.loyaltyTransactions,
        order: newOrder,
        autoCreate: body.saveToCrm !== false,
        redeemedRewardId: appliedRewardId,
        storeAddress: db.store.address,
      });

      db.customers = crmResult.customers;
      db.loyaltyRewards = crmResult.loyaltyRewards;
      db.loyaltyTransactions = crmResult.loyaltyTransactions;
      if (crmResult.customer) {
        newOrder.customerId = crmResult.customer.id;
      }
      if (crmResult.pointsEarned > 0) {
        newOrder.loyaltyPointsEarned = crmResult.pointsEarned;
      }
      if (crmResult.pointsRedeemed > 0) {
        newOrder.loyaltyPointsRedeemed = crmResult.pointsRedeemed;
      }
      crmPointsEarned = crmResult.pointsEarned;
    }

    db.orders = [newOrder, ...db.orders].sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );

    let createdLog = null;
    if (
      !isRetroactive &&
      !body.skipWhatsappNotification &&
      cleanPhoneDigits &&
      db.store.evolution.autoNotifyOnStatus &&
      !isPhoneOptedOut(db.store.evolution, newOrder.customerPhone)
    ) {
      const storeName = db.store.name?.trim() || 'nossa loja';
      const autoAccepted = resolvedStatus === 'preparo';
      const rawTemplate =
        autoAccepted && db.store.evolution.templates.preparo
          ? db.store.evolution.templates.preparo
          : db.store.evolution.templates.pendente;
      const msg = rawTemplate
        .replace(/Casa do Tempero(?:\s*[—-]\s*Cozinha Executiva)?/gi, storeName)
        .replace(/\{loja\}/g, storeName)
        .replace(/\{cliente\}/g, newOrder.customerName)
        .replace(/\{numero\}/g, String(newOrder.orderNumber))
        .replace(/\{total\}/g, formatCurrencyBRL(newOrder.total));

      const env = getEvolutionEnvConfig();
      let dispatchStatus: 'enviada' | 'simulada' | 'erro' = 'simulada';
      if (env.isConfigured && db.store.evolution.connectionStatus === 'conectado') {
        const res = await sendEvolutionText(
          db.store.evolution.instanceName,
          newOrder.customerPhone,
          msg,
        );
        dispatchStatus = res.ok ? 'enviada' : 'erro';
      }

      createdLog = {
        id: `wlog-${Date.now()}`,
        direction: 'outbound' as const,
        phone: newOrder.customerPhone,
        customerName: newOrder.customerName,
        message: msg,
        event: autoAccepted ? 'ORDER_AUTO_ACCEPTED' : 'ORDER_CREATED',
        status: dispatchStatus,
        engine: 'template' as const,
        timestamp: now,
        orderNumber: newOrder.orderNumber,
      };
      db.whatsappLogs = [createdLog, ...db.whatsappLogs];
    }

    persistDeliveryStore();

    const activePriorityOrders = getActivePriorityOrders(db.orders);
    broadcastOrderEvent({
      id: `evt-create-${newOrder.id}-${Date.now()}`,
      type: 'order:created',
      timestamp: now,
      order: newOrder,
      activePriorityOrders,
    });

    if (!isRetroactive && newOrder.priority === 'prioritario') {
      broadcastOrderEvent({
        id: `evt-prio-${newOrder.id}-${Date.now()}`,
        type: 'order:priority_alert',
        timestamp: now,
        order: newOrder,
        activePriorityOrders,
        message: `Novo pedido prioritário #${newOrder.orderNumber} (${newOrder.customerName})`,
      });
    }

    return NextResponse.json(
      {
        ok: true,
        order: newOrder,
        whatsappLog: createdLog,
        stockMovements: stockMovementsGenerated,
        ingredients: db.ingredients,
        customers: db.customers,
        loyaltyRewards: db.loyaltyRewards,
        loyaltyTransactions: db.loyaltyTransactions,
        customerPointsEarned: crmPointsEarned,
      },
      { status: 201 },
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Falha ao registrar pedido.' },
      { status: 400 },
    );
  }
}

async function handlePATCH(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      id: string;
      status?: OrderStatus;
      courierId?: string;
      priority?: OrderPriority;
      priorityReason?: string;
      paymentStatus?: OrderPaymentStatus;
      acknowledgePriority?: { by: string };
    };

    const db = getDeliveryStore();
    const order = db.orders.find((o) => o.id === body.id);
    if (!order) {
      return NextResponse.json(
        { ok: false, error: 'Pedido não encontrado.' },
        { status: 404 },
      );
    }

    const now = new Date().toISOString();
    const wasPriority = order.priority === 'prioritario';

    if (body.paymentStatus === 'pago' || body.paymentStatus === 'pendente') {
      order.paymentStatus = body.paymentStatus;
      order.paidAt = body.paymentStatus === 'pago' ? now : undefined;
      order.updatedAt = now;
    }

    if (body.courierId !== undefined) {
      order.courierId = body.courierId;
    }

    if (body.priority !== undefined) {
      order.priority = body.priority;
      if (body.priority === 'prioritario') {
        order.priorityReason =
          body.priorityReason?.trim() ||
          order.priorityReason ||
          'Prioridade acionada pela operação';
        if (!wasPriority) {
          order.priorityAcknowledgedAt = undefined;
          order.priorityAcknowledgedBy = undefined;
        }
      } else {
        order.priorityReason = undefined;
        order.priorityAcknowledgedAt = undefined;
        order.priorityAcknowledgedBy = undefined;
      }
      order.updatedAt = now;
    } else if (body.priorityReason !== undefined && order.priority === 'prioritario') {
      order.priorityReason = body.priorityReason.trim() || undefined;
      order.updatedAt = now;
    }

    if (body.acknowledgePriority) {
      order.priorityAcknowledgedAt = now;
      order.priorityAcknowledgedBy =
        body.acknowledgePriority.by?.trim() || 'Cozinha';
      order.updatedAt = now;
    }

    if (body.status && body.status !== order.status) {
      order.status = body.status;
      order.updatedAt = now;
      order.history = [...order.history, { status: body.status, at: now }];
      if (
        order.priority === 'prioritario' &&
        body.status !== 'pendente' &&
        !order.priorityAcknowledgedAt
      ) {
        order.priorityAcknowledgedAt = now;
        order.priorityAcknowledgedBy =
          body.acknowledgePriority?.by?.trim() || 'Cozinha (em preparo)';
      }

      let generatedMovements = [] as typeof db.stockMovements;
      if (body.status === 'cancelado' && order.stockDeducted) {
        const reversal = reverseOrderStockDeduction({
          order,
          ingredients: db.ingredients,
          stockMovements: db.stockMovements,
          nowIso: now,
        });
        if (reversal.reversed) {
          order.stockDeducted = false;
          db.ingredients = reversal.ingredients;
          db.stockMovements = [...reversal.newMovements, ...db.stockMovements];
          generatedMovements = reversal.newMovements;
        }
      } else if (body.status !== 'pendente' && body.status !== 'cancelado' && !order.stockDeducted) {
        const deduction = applyOrderStockDeduction({
          order,
          menuItems: db.menuItems,
          ingredients: db.ingredients,
          nowIso: now,
        });
        if (deduction.deducted) {
          order.stockDeducted = true;
          db.ingredients = deduction.ingredients;
          db.stockMovements = [...deduction.newMovements, ...db.stockMovements];
          generatedMovements = deduction.newMovements;
        }
      }

      if (body.status === 'entrega' && order.courierId) {
        const courier = db.couriers.find((c) => c.id === order.courierId);
        if (courier) courier.status = 'em_rota';
      }
      if (body.status === 'finalizado' && order.courierId) {
        const courier = db.couriers.find((c) => c.id === order.courierId);
        if (courier) {
          courier.deliveriesToday += 1;
          const stillActive = db.orders.some(
            (o) =>
              o.id !== order.id &&
              o.courierId === courier.id &&
              o.status === 'entrega',
          );
          if (!stillActive) courier.status = 'disponivel';
        }
      }

      let statusLog = null;
      if (
        db.store.evolution.autoNotifyOnStatus &&
        body.status !== 'cancelado' &&
        order.customerPhone &&
        !isPhoneOptedOut(db.store.evolution, order.customerPhone)
      ) {
        const templateKey = body.status;
        const rawTemplate = db.store.evolution.templates[templateKey];
        if (rawTemplate) {
          const storeName = db.store.name?.trim() || 'nossa loja';
          const courierName =
            db.couriers.find((c) => c.id === order.courierId)?.name ??
            'nosso entregador';
          let msg = rawTemplate
            .replace(/Casa do Tempero(?:\s*[—-]\s*Cozinha Executiva)?/gi, storeName)
            .replace(/\{loja\}/g, storeName)
            .replace(/\{cliente\}/g, order.customerName)
            .replace(/\{numero\}/g, String(order.orderNumber))
            .replace(/\{total\}/g, formatCurrencyBRL(order.total))
            .replace(/\{entregador\}/g, courierName);

          if (
            body.status === 'pronto' &&
            order.deliveryMode === 'retirada' &&
            msg.includes('Logo sairá para entrega')
          ) {
            msg = msg.replace(
              'Logo sairá para entrega.',
              'Já pode passar para retirar no balcão!',
            );
          } else if (
            body.status === 'pronto' &&
            order.deliveryMode === 'salao' &&
            msg.includes('Logo sairá para entrega')
          ) {
            msg = msg.replace(
              'Logo sairá para entrega.',
              order.tableNumber
                ? `Já está saindo quentinho para a ${order.tableNumber}!`
                : 'Já está saindo quentinho para servir no salão!',
            );
          }

          const env = getEvolutionEnvConfig();
          let dispatchStatus: 'enviada' | 'simulada' | 'erro' = 'simulada';
          if (env.isConfigured && db.store.evolution.connectionStatus === 'conectado') {
            const res = await sendEvolutionText(
              db.store.evolution.instanceName,
              order.customerPhone,
              msg,
            );
            dispatchStatus = res.ok ? 'enviada' : 'erro';
          }

          statusLog = {
            id: `wlog-${Date.now()}`,
            direction: 'outbound' as const,
            phone: order.customerPhone,
            customerName: order.customerName,
            message: msg,
            event: `ORDER_STATUS_${body.status.toUpperCase()}`,
            status: dispatchStatus,
            engine: 'template' as const,
            timestamp: now,
            orderNumber: order.orderNumber,
          };
          db.whatsappLogs = [statusLog, ...db.whatsappLogs];
        }
      }

      const activePriorityOrders = getActivePriorityOrders(db.orders);
      broadcastOrderEvent({
        id: `evt-upd-${order.id}-${Date.now()}`,
        type: 'order:updated',
        timestamp: now,
        order,
        activePriorityOrders,
      });

      if (!wasPriority && order.priority === 'prioritario') {
        broadcastOrderEvent({
          id: `evt-prio-${order.id}-${Date.now()}`,
          type: 'order:priority_alert',
          timestamp: now,
          order,
          activePriorityOrders,
          message: `Pedido #${order.orderNumber} elevado para PRIORITÁRIO`,
        });
      }

      persistDeliveryStore();

      return NextResponse.json({
        ok: true,
        order,
        whatsappLog: statusLog,
        stockMovements: generatedMovements,
        ingredients: db.ingredients,
      });
    }

    persistDeliveryStore();

    const activePriorityOrders = getActivePriorityOrders(db.orders);
    broadcastOrderEvent({
      id: `evt-upd-${order.id}-${Date.now()}`,
      type: 'order:updated',
      timestamp: now,
      order,
      activePriorityOrders,
    });

    if (!wasPriority && order.priority === 'prioritario') {
      broadcastOrderEvent({
        id: `evt-prio-${order.id}-${Date.now()}`,
        type: 'order:priority_alert',
        timestamp: now,
        order,
        activePriorityOrders,
        message: `Pedido #${order.orderNumber} elevado para PRIORITÁRIO`,
      });
    }

    return NextResponse.json({ ok: true, order });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Erro ao atualizar pedido.' },
      { status: 400 },
    );
  }
}

async function handleDELETE(request: NextRequest) {
  try {
    const { user } = authenticateRequest(request);
    if (!user) {
      return NextResponse.json(
        { ok: false, error: 'Sessão expirada. Faça login para excluir comandas.' },
        { status: 401 },
      );
    }

    const allowedModules = getRolePolicy(user.role).allowedModules;
    if (
      !allowedModules.includes('pedidos') &&
      !allowedModules.includes('comandas')
    ) {
      return NextResponse.json(
        { ok: false, error: 'Sem permissão para excluir comandas.' },
        { status: 403 },
      );
    }

    const { searchParams } = new URL(request.url);
    const queryId = searchParams.get('id')?.trim();
    let rawIds: string[] = [];

    if (queryId) {
      rawIds = [queryId];
    } else {
      const body = (await request.json().catch(() => ({}))) as {
        id?: unknown;
        ids?: unknown;
      };
      if (Array.isArray(body.ids)) {
        rawIds = body.ids.filter(
          (item): item is string =>
            typeof item === 'string' && item.trim().length > 0 && item.length <= 120,
        );
      } else if (
        typeof body.id === 'string' &&
        body.id.trim().length > 0 &&
        body.id.length <= 120
      ) {
        rawIds = [body.id.trim()];
      }
    }

    const targetIds = Array.from(new Set(rawIds.map((id) => id.trim()))).slice(0, 200);
    if (targetIds.length === 0) {
      return NextResponse.json(
        { ok: false, error: 'Informe ao menos uma comanda válida para excluir.' },
        { status: 400 },
      );
    }

    const db = getDeliveryStore();
    const targetSet = new Set(targetIds);
    const ordersToDelete = db.orders.filter((o) => targetSet.has(o.id));
    if (ordersToDelete.length === 0) {
      return NextResponse.json(
        { ok: false, error: 'Comanda não encontrada.' },
        { status: 404 },
      );
    }

    const now = new Date().toISOString();
    const deletedIds = ordersToDelete.map((o) => o.id);
    const deletedSet = new Set(deletedIds);
    const affectedCourierIds = new Set<string>();
    const affectedCustomerIds = new Set<string>();
    const reversedPointsByCustomer = new Map<string, number>();

    for (const order of ordersToDelete) {
      if (order.stockDeducted && order.status !== 'cancelado') {
        const reversal = reverseOrderStockDeduction({
          order,
          ingredients: db.ingredients,
          stockMovements: db.stockMovements,
          nowIso: now,
        });
        if (reversal.reversed) {
          db.ingredients = reversal.ingredients;
          db.stockMovements = [...reversal.newMovements, ...db.stockMovements];
        }
      }

      if (order.courierId) {
        affectedCourierIds.add(order.courierId);
      }

      const matchedCust =
        (order.customerId
          ? db.customers.find((c) => c.id === order.customerId)
          : undefined) ||
        (order.customerPhone
          ? findCustomerByPhone(db.customers, order.customerPhone)
          : undefined);
      if (matchedCust) {
        affectedCustomerIds.add(matchedCust.id);
        if (order.loyaltyPointsEarned && order.loyaltyPointsEarned > 0) {
          reversedPointsByCustomer.set(
            matchedCust.id,
            (reversedPointsByCustomer.get(matchedCust.id) ?? 0) +
              order.loyaltyPointsEarned,
          );
        }
      }
    }

    const deletedOrderNumbersSet = new Set(
      ordersToDelete.map((o) => o.orderNumber),
    );

    // Remove the deleted orders from store
    db.orders = db.orders.filter((o) => !deletedSet.has(o.id));

    // Remove linked loyalty transactions for deleted orders
    db.loyaltyTransactions = db.loyaltyTransactions.filter(
      (tx) =>
        tx.orderNumber === undefined ||
        !deletedOrderNumbersSet.has(tx.orderNumber),
    );

    // Recompute affected CRM customer stats from remaining orders
    if (affectedCustomerIds.size > 0) {
      db.customers = db.customers.map((customer) => {
        if (!affectedCustomerIds.has(customer.id)) return customer;
        const remainingOrders = getCustomerOrders(
          db.orders,
          customer,
          customer.phone,
        ).filter((o) => o.status !== 'cancelado');

        const recomputedCount = remainingOrders.length;
        const recomputedSpent = Number(
          remainingOrders.reduce((sum, o) => sum + o.total, 0).toFixed(2),
        );
        const latestOrder = remainingOrders[0];
        const pointsToDeduct = reversedPointsByCustomer.get(customer.id) ?? 0;

        return {
          ...customer,
          ordersCount: recomputedCount,
          totalSpent: recomputedSpent,
          lastOrderAt: latestOrder?.createdAt,
          pointsBalance: Math.max(0, customer.pointsBalance - pointsToDeduct),
          totalPointsEarned: Math.max(
            0,
            customer.totalPointsEarned - pointsToDeduct,
          ),
          updatedAt: now,
        };
      });
    }

    // Free couriers that no longer have active 'entrega' orders
    if (affectedCourierIds.size > 0) {
      for (const courier of db.couriers) {
        if (!affectedCourierIds.has(courier.id) || courier.status !== 'em_rota') {
          continue;
        }
        const stillHasRoute = db.orders.some(
          (o) => o.courierId === courier.id && o.status === 'entrega',
        );
        if (!stillHasRoute) {
          courier.status = 'disponivel';
        }
      }
    }

    persistDeliveryStore();

    const activePriorityOrders = getActivePriorityOrders(db.orders);
    broadcastOrderEvent({
      id: `evt-del-${deletedIds[0]}-${Date.now()}`,
      type: 'order:deleted',
      timestamp: now,
      deletedOrderIds: deletedIds,
      activePriorityOrders,
    });

    return NextResponse.json({
      ok: true,
      deletedIds,
      ingredients: db.ingredients,
      stockMovements: db.stockMovements,
      customers: db.customers,
      loyaltyTransactions: db.loyaltyTransactions,
      couriers: db.couriers,
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Erro ao excluir comanda.' },
      { status: 400 },
    );
  }
}

export const GET = withTenantHandler(handleGET);
export const POST = withTenantHandler(handlePOST);
export const PATCH = withTenantHandler(handlePATCH);
export const DELETE = withTenantHandler(handleDELETE);

