import {
  getEvolutionEnvConfig,
  recordWebhookTelemetry,
  sendEvolutionText,
} from '@/lib/evolution-client';
import {
  broadcastOrderEvent,
  getActivePriorityOrders,
} from '@/lib/realtime-bus';
import { getDeliveryStore, persistDeliveryStore } from '@/lib/server-store';
import {
  getCurrentTenantSlug,
  normalizeTenantSlug,
  runWithTenant,
} from '@/lib/tenant-context';
import { autoFinalizePendingWhatsappOrder } from '@/lib/whatsapp-bot';
import { phonesMatch } from '@/lib/crm-engine';

interface PendingOrderTimerEntry {
  timer: ReturnType<typeof setTimeout>;
  scheduledAtMs: number;
  afterLogId: string;
}

declare global {
  var __whatsappPendingOrderTimers:
    | Map<string, PendingOrderTimerEntry>
    | undefined;
}

function getPendingOrderTimersMap(): Map<string, PendingOrderTimerEntry> {
  if (!globalThis.__whatsappPendingOrderTimers) {
    globalThis.__whatsappPendingOrderTimers = new Map();
  }
  return globalThis.__whatsappPendingOrderTimers;
}

function makePendingTimerKey(tenantSlug: string, phone: string): string {
  const safeTenant = normalizeTenantSlug(tenantSlug);
  const digits = phone.replace(/\D/g, '') || 'anonimo';
  const tail = digits.length >= 8 ? digits.slice(-8) : digits;
  return `${safeTenant}:${tail}`;
}

export function cancelPendingOrderAutoFinalize(
  phone: string,
  explicitTenantSlug?: string,
): void {
  const tenantSlug = explicitTenantSlug ?? getCurrentTenantSlug();
  const key = makePendingTimerKey(tenantSlug, phone);
  const map = getPendingOrderTimersMap();
  const existing = map.get(key);
  if (existing) {
    clearTimeout(existing.timer);
    map.delete(key);
  }
}

export function schedulePendingOrderAutoFinalize(params: {
  tenantSlug: string;
  instanceName: string;
  phone: string;
  replyTarget: string;
  customerName: string;
  requestOrigin?: string;
  afterLogId: string;
  delayMs?: number;
}): void {
  const {
    tenantSlug,
    instanceName,
    phone,
    replyTarget,
    customerName,
    requestOrigin,
    afterLogId,
    delayMs = 60_000,
  } = params;

  const key = makePendingTimerKey(tenantSlug, phone);
  cancelPendingOrderAutoFinalize(phone, tenantSlug);

  const scheduledAtMs = Date.now();
  const map = getPendingOrderTimersMap();

  const timer = setTimeout(() => {
    const currentEntry = map.get(key);
    if (!currentEntry || currentEntry.afterLogId !== afterLogId) {
      return;
    }
    map.delete(key);

    void runWithTenant(tenantSlug, async () => {
      try {
        const db = getDeliveryStore();

        // Guard: abort if customer or human attendant sent any new message after timer was armed
        const hasNewerActivity = db.whatsappLogs.some((log) => {
          if (log.id === afterLogId) return false;
          if (!phonesMatch(log.phone, phone)) return false;
          const ts = new Date(log.timestamp).getTime();
          if (!Number.isFinite(ts) || ts <= scheduledAtMs) return false;
          return (
            log.direction === 'inbound' ||
            log.event === 'MANUAL_SEND_TEXT' ||
            log.event === 'HUMAN_PHONE_REPLY' ||
            log.event === 'AI_ORDER_CREATED' ||
            log.event === 'AI_ORDER_UPDATED'
          );
        });
        if (hasNewerActivity) {
          return;
        }

        const result = await autoFinalizePendingWhatsappOrder({
          state: db,
          phone,
          customerName,
          requestOrigin,
        });

        if (!result.ok || !result.createdOrder || !result.reply) {
          return;
        }

        const created = result.createdOrder;
        persistDeliveryStore();

        const env = getEvolutionEnvConfig();
        let outboundStatus: 'enviada' | 'simulada' | 'erro' = 'simulada';
        let sendError: string | undefined;
        if (env.isConfigured && instanceName?.trim()) {
          const sendRes = await sendEvolutionText(
            instanceName.trim(),
            replyTarget || phone,
            result.reply,
            { delayMs: 900 },
          );
          outboundStatus = sendRes.ok ? 'enviada' : 'erro';
          if (!sendRes.ok) {
            sendError = sendRes.error;
          }
        }

        const nowIso = new Date().toISOString();
        const outboundLog = {
          id: `wlog-out-auto-${Date.now()}`,
          direction: 'outbound' as const,
          phone,
          customerName,
          message: result.reply,
          event: 'AI_ORDER_CREATED',
          status: outboundStatus,
          engine: result.engine ?? 'openai',
          orderNumber: created.orderNumber,
          timestamp: nowIso,
        };

        db.whatsappLogs = [outboundLog, ...db.whatsappLogs];
        persistDeliveryStore();

        recordWebhookTelemetry({
          event: 'AUTO_FINALIZE_60S',
          phone,
          outcome:
            outboundStatus === 'enviada'
              ? `auto_order_#${created.orderNumber}`
              : 'auto_order_send_error',
          error: sendError,
          detail: `Pedido #${created.orderNumber} enviado automaticamente para produção após 1 min sem alterações.`,
        });

        broadcastOrderEvent({
          id: `evt-wa-auto-out-${Date.now()}`,
          type: 'whatsapp:message',
          timestamp: nowIso,
          whatsappLogs: [outboundLog],
          evolution: db.store.evolution,
        });

        const activePriorityOrders = getActivePriorityOrders(db.orders);
        broadcastOrderEvent({
          id: `evt-wa-auto-create-${created.id}-${Date.now()}`,
          type: 'order:created',
          timestamp: nowIso,
          order: created,
          activePriorityOrders,
        });

        if (created.priority === 'prioritario') {
          broadcastOrderEvent({
            id: `evt-wa-auto-prio-${created.id}-${Date.now()}`,
            type: 'order:priority_alert',
            timestamp: nowIso,
            order: created,
            activePriorityOrders,
            message: `Novo pedido prioritário #${created.orderNumber} via WhatsApp (${created.customerName})`,
          });
        }
      } catch (err) {
        console.error(
          '[pending-order-timer] auto-finalize error:',
          err instanceof Error ? err.message : String(err),
        );
      }
    });
  }, delayMs);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  map.set(key, {
    timer,
    scheduledAtMs,
    afterLogId,
  });
}
