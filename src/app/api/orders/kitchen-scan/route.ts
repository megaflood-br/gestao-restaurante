import { NextRequest, NextResponse } from 'next/server';
import { getDeliveryStore, persistDeliveryStore } from '@/lib/server-store';
import {
  getEvolutionEnvConfig,
  isPhoneOptedOut,
  sendEvolutionText,
} from '@/lib/evolution-client';
import { applyOrderStockDeduction } from '@/lib/stock-engine';
import { formatCurrencyBRL, PAYMENT_METHOD_LABEL } from '@/lib/formatters';
import {
  broadcastOrderEvent,
  getActivePriorityOrders,
} from '@/lib/realtime-bus';
import { parseKitchenOrderQr } from '@/lib/kitchen-qr';
import { authenticateRequest, getRolePolicy } from '@/lib/auth-server';
import { canRoleAccessKitchenPortal } from '@/lib/rbac';
import { withTenantHandler } from '@/lib/tenant-request';
import type { Courier, WhatsappLog } from '@/types/delivery';

async function handlePOST(request: NextRequest) {
  try {
    const { user } = authenticateRequest(request);
    if (user) {
      const policy = getRolePolicy(user.role);
      const canScan =
        canRoleAccessKitchenPortal(user.role) ||
        policy.allowedModules.includes('pedidos');
      if (!canScan) {
        return NextResponse.json(
          { ok: false, error: 'Perfil sem permissão para finalizar pedidos na cozinha.' },
          { status: 403 },
        );
      }
    }

    const body = (await request.json()) as {
      code?: string;
      scannedBy?: string;
    };

    const parsed = parseKitchenOrderQr(body.code ?? '');
    if (!parsed) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Código QR inválido. Escaneie o QR Code da comanda ou digite o número do pedido.',
        },
        { status: 400 },
      );
    }

    const db = getDeliveryStore();
    const order = db.orders.find((o) => {
      if (parsed.orderId && o.id === parsed.orderId) return true;
      if (
        typeof parsed.orderNumber === 'number' &&
        Number.isFinite(parsed.orderNumber) &&
        o.orderNumber === parsed.orderNumber
      ) {
        return true;
      }
      return false;
    });

    if (!order) {
      return NextResponse.json(
        {
          ok: false,
          error: parsed.orderNumber
            ? `Pedido #${parsed.orderNumber} não encontrado.`
            : 'Pedido não encontrado para este QR Code.',
        },
        { status: 404 },
      );
    }

    if (order.status === 'cancelado' || order.status === 'finalizado') {
      return NextResponse.json(
        {
          ok: false,
          error:
            order.status === 'finalizado'
              ? `Pedido #${order.orderNumber} já foi entregue e finalizado.`
              : `Pedido #${order.orderNumber} está cancelado.`,
        },
        { status: 409 },
      );
    }

    if (order.status === 'pronto' || order.status === 'entrega') {
      return NextResponse.json({
        ok: true,
        alreadyReady: true,
        order,
        message:
          order.status === 'entrega'
            ? `Pedido #${order.orderNumber} já está em rota com o motoboy.`
            : `Pedido #${order.orderNumber} já estava marcado como pronto na cozinha.`,
      });
    }

    const now = new Date().toISOString();
    const actorName = body.scannedBy?.trim() || user?.name || 'Cozinha (QR Code)';

    order.status = 'pronto';
    order.updatedAt = now;
    order.history = [...order.history, { status: 'pronto', at: now }];

    if (order.priority === 'prioritario' && !order.priorityAcknowledgedAt) {
      order.priorityAcknowledgedAt = now;
      order.priorityAcknowledgedBy = actorName;
    }

    let generatedMovements = [] as typeof db.stockMovements;
    if (!order.stockDeducted) {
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

    const env = getEvolutionEnvConfig();
    const canSendRealWhatsapp =
      env.isConfigured && db.store.evolution.connectionStatus === 'conectado';
    const storeName = db.store.name?.trim() || 'nossa loja';
    const assignedCourier = order.courierId
      ? db.couriers.find((c) => c.id === order.courierId)
      : undefined;
    const courierName = assignedCourier?.name ?? 'nosso entregador';

    const createdWhatsappLogs: WhatsappLog[] = [];
    let customerWhatsappStatus: 'enviada' | 'simulada' | 'erro' | 'ignorado' =
      'ignorado';

    // 1) Notify customer via WhatsApp that the order is ready and entering delivery route
    if (
      order.customerPhone?.trim() &&
      !isPhoneOptedOut(db.store.evolution, order.customerPhone)
    ) {
      const rawTemplate =
        db.store.evolution.templates.pronto?.trim() ||
        'Oi, {cliente}! Seu pedido #{numero} da {loja} está pronto e já vai entrar em rota de entrega!';

      let customerMsg = rawTemplate
        .replace(/Casa do Tempero(?:\s*[—-]\s*Cozinha Executiva)?/gi, storeName)
        .replace(/\{loja\}/g, storeName)
        .replace(/\{cliente\}/g, order.customerName)
        .replace(/\{numero\}/g, String(order.orderNumber))
        .replace(/\{total\}/g, formatCurrencyBRL(order.total))
        .replace(/\{entregador\}/g, courierName);

      if (order.deliveryMode === 'retirada') {
        if (customerMsg.includes('Logo sairá para entrega')) {
          customerMsg = customerMsg.replace(
            'Logo sairá para entrega.',
            'Já pode passar para retirar no balcão!',
          );
        } else if (/rota de entrega/i.test(customerMsg)) {
          customerMsg = `Oi, ${order.customerName}! Seu pedido #${order.orderNumber} da *${storeName}* ficou pronto na cozinha! Já pode passar para retirar no balcão.`;
        }
      } else if (!/rota|entrega/i.test(customerMsg)) {
        customerMsg = `${customerMsg} Já está entrando em rota de entrega!`;
      }

      let dispatchStatus: 'enviada' | 'simulada' | 'erro' = 'simulada';
      if (canSendRealWhatsapp) {
        const sendRes = await sendEvolutionText(
          db.store.evolution.instanceName,
          order.customerPhone,
          customerMsg,
        );
        dispatchStatus = sendRes.ok ? 'enviada' : 'erro';
      }
      customerWhatsappStatus = dispatchStatus;

      const customerLog: WhatsappLog = {
        id: `wlog-qr-cust-${Date.now()}`,
        direction: 'outbound',
        phone: order.customerPhone.replace(/\D/g, '') || order.customerPhone,
        customerName: order.customerName,
        message: customerMsg,
        event: 'KITCHEN_QR_READY_CUSTOMER',
        status: dispatchStatus,
        engine: 'template',
        timestamp: now,
        orderNumber: order.orderNumber,
      };
      createdWhatsappLogs.push(customerLog);
    }

    // 2) Notify motoboy(s) via WhatsApp when delivery mode is 'entrega'
    const notifiedCouriers: Array<{
      id: string;
      name: string;
      status: 'enviada' | 'simulada' | 'erro';
    }> = [];

    if (order.deliveryMode === 'entrega') {
      let targetCouriers: Courier[] = [];
      if (assignedCourier && assignedCourier.phone?.trim()) {
        targetCouriers = [assignedCourier];
      } else {
        const availableWithPhone = db.couriers.filter(
          (c) =>
            c.active !== false &&
            c.status === 'disponivel' &&
            Boolean(c.phone?.trim()),
        );
        if (availableWithPhone.length > 0) {
          targetCouriers = availableWithPhone.slice(0, 3);
        } else {
          targetCouriers = db.couriers
            .filter((c) => c.active !== false && Boolean(c.phone?.trim()))
            .slice(0, 3);
        }
      }

      const paymentLabel = PAYMENT_METHOD_LABEL[order.paymentMethod];
      const addrLine = `${order.address}${order.complement ? ` (${order.complement})` : ''} — ${order.neighborhood}`;

      for (let i = 0; i < targetCouriers.length; i += 1) {
        const courier = targetCouriers[i];
        const courierMsg =
          `🛵 *Pedido #${order.orderNumber} PRONTO na cozinha!*\n` +
          `Cliente: ${order.customerName}\n` +
          `Endereço: ${addrLine}\n` +
          `Pagamento: ${paymentLabel} (${formatCurrencyBRL(order.total)})\n` +
          `Abra o portal do motoboy para retirar e iniciar a entrega.`;

        let courierStatus: 'enviada' | 'simulada' | 'erro' = 'simulada';
        if (canSendRealWhatsapp) {
          const sendRes = await sendEvolutionText(
            db.store.evolution.instanceName,
            courier.phone,
            courierMsg,
            { bypassOptOut: true },
          );
          courierStatus = sendRes.ok ? 'enviada' : 'erro';
        }

        notifiedCouriers.push({
          id: courier.id,
          name: courier.name,
          status: courierStatus,
        });

        createdWhatsappLogs.push({
          id: `wlog-qr-cour-${Date.now() + i + 1}`,
          direction: 'outbound',
          phone: courier.phone.replace(/\D/g, '') || courier.phone,
          customerName: `Motoboy · ${courier.name}`,
          message: courierMsg,
          event: 'KITCHEN_QR_READY_COURIER',
          status: courierStatus,
          engine: 'template',
          timestamp: new Date().toISOString(),
          orderNumber: order.orderNumber,
        });
      }
    }

    if (createdWhatsappLogs.length > 0) {
      db.whatsappLogs = [...createdWhatsappLogs, ...db.whatsappLogs];
    }

    persistDeliveryStore();

    // 3) Real-time SSE broadcast to Motoboy portal (/motoboy), Kitchen (/cozinha), and Admin Panel
    const activePriorityOrders = getActivePriorityOrders(db.orders);
    broadcastOrderEvent({
      id: `evt-qr-ready-${order.id}-${Date.now()}`,
      type: 'order:updated',
      timestamp: now,
      order,
      activePriorityOrders,
      message:
        order.deliveryMode === 'entrega'
          ? `Pedido #${order.orderNumber} (${order.customerName}) pronto na cozinha — aguardando retirada do motoboy!`
          : `Pedido #${order.orderNumber} (${order.customerName}) pronto para retirada no balcão!`,
    });

    if (createdWhatsappLogs.length > 0) {
      broadcastOrderEvent({
        id: `evt-qr-wa-${order.id}-${Date.now()}`,
        type: 'whatsapp:message',
        timestamp: now,
        whatsappLogs: createdWhatsappLogs,
      });
    }

    return NextResponse.json({
      ok: true,
      alreadyReady: false,
      order,
      customerWhatsappStatus,
      notifiedCouriers,
      whatsappLogs: createdWhatsappLogs,
      stockMovements: generatedMovements,
      ingredients: db.ingredients,
      message:
        order.deliveryMode === 'entrega'
          ? `Pedido #${order.orderNumber} pronto! Motoboy avisado e cliente notificado no WhatsApp.`
          : `Pedido #${order.orderNumber} pronto para retirada! Cliente notificado no WhatsApp.`,
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Erro ao processar leitura do QR Code do pedido.' },
      { status: 400 },
    );
  }
}

export const POST = withTenantHandler(handlePOST);

