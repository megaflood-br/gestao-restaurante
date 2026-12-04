import { NextRequest, NextResponse } from 'next/server';
import {
  getDeliveryStore,
  persistDeliveryStore,
  syncStoreNameInTemplates,
} from '@/lib/server-store';
import {
  calculateHumanTypingDelayMs,
  getEvolutionEnvConfig,
  getWebhookTelemetry,
  recordWebhookTelemetry,
  sendEvolutionText,
} from '@/lib/evolution-client';
import { generateBrendiBotReply } from '@/lib/whatsapp-bot';
import { findCustomerByPhone } from '@/lib/crm-engine';
import {
  broadcastOrderEvent,
  getActivePriorityOrders,
} from '@/lib/realtime-bus';
import { authenticateRequest, getRolePolicy } from '@/lib/auth-server';
import type { StoreSettings } from '@/types/delivery';

declare global {
  var __evolutionProcessedMessageIds: string[] | undefined;
}

function isDuplicateMessageId(messageId?: string): boolean {
  if (!messageId) return false;
  if (!globalThis.__evolutionProcessedMessageIds) {
    globalThis.__evolutionProcessedMessageIds = [];
  }
  const list = globalThis.__evolutionProcessedMessageIds;
  if (list.includes(messageId)) return true;
  list.push(messageId);
  if (list.length > 250) {
    list.splice(0, list.length - 250);
  }
  return false;
}

interface RawEvolutionMessageContent {
  conversation?: string;
  extendedTextMessage?: { text?: string };
  imageMessage?: { caption?: string };
  videoMessage?: { caption?: string };
  documentMessage?: { caption?: string };
  buttonsResponseMessage?: {
    selectedDisplayText?: string;
    selectedButtonId?: string;
  };
  listResponseMessage?: {
    title?: string;
    singleSelectReply?: { selectedRowId?: string };
  };
  templateButtonReplyMessage?: {
    selectedDisplayText?: string;
    selectedId?: string;
  };
  ephemeralMessage?: { message?: RawEvolutionMessageContent };
  viewOnceMessage?: { message?: RawEvolutionMessageContent };
  viewOnceMessageV2?: { message?: RawEvolutionMessageContent };
  viewOnceMessageV2Extension?: { message?: RawEvolutionMessageContent };
  editedMessage?: {
    message?: {
      protocolMessage?: { editedMessage?: RawEvolutionMessageContent };
    } & RawEvolutionMessageContent;
  };
  documentWithCaptionMessage?: { message?: RawEvolutionMessageContent };
}

interface RawEvolutionMessageItem {
  key?: {
    id?: string;
    remoteJid?: string;
    remoteJidAlt?: string;
    participant?: string;
    participantAlt?: string;
    senderPn?: string;
    fromMe?: boolean;
  };
  pushName?: string;
  message?: RawEvolutionMessageContent;
  state?: string;
  status?: string;
  qrcode?: {
    base64?: string;
  };
}

interface EvolutionWebhookPayload {
  event?: string;
  instance?: string;
  sender?: string;
  simulated?: boolean;
  phone?: string;
  customerName?: string;
  message?: string;
  storeOverride?: Partial<StoreSettings>;
  data?:
    | RawEvolutionMessageItem
    | RawEvolutionMessageItem[]
    | {
        messages?: RawEvolutionMessageItem[];
        state?: string;
        instance?: { state?: string };
        qrcode?: { base64?: string };
      };
}

function normalizeEvolutionEventName(raw?: string): string {
  if (!raw) return '';
  return raw.trim().toUpperCase().replace(/[.-]/g, '_');
}

function extractMessageText(
  msg?: RawEvolutionMessageContent,
  depth = 0,
): string {
  if (!msg || depth > 5) return '';

  const direct =
    msg.conversation ||
    msg.extendedTextMessage?.text ||
    msg.imageMessage?.caption ||
    msg.videoMessage?.caption ||
    msg.documentMessage?.caption ||
    msg.buttonsResponseMessage?.selectedDisplayText ||
    msg.buttonsResponseMessage?.selectedButtonId ||
    msg.listResponseMessage?.title ||
    msg.listResponseMessage?.singleSelectReply?.selectedRowId ||
    msg.templateButtonReplyMessage?.selectedDisplayText ||
    msg.templateButtonReplyMessage?.selectedId;

  if (typeof direct === 'string' && direct.trim()) {
    return direct.trim();
  }

  const nestedCandidates: Array<RawEvolutionMessageContent | undefined> = [
    msg.ephemeralMessage?.message,
    msg.viewOnceMessage?.message,
    msg.viewOnceMessageV2?.message,
    msg.viewOnceMessageV2Extension?.message,
    msg.documentWithCaptionMessage?.message,
    msg.editedMessage?.message?.protocolMessage?.editedMessage,
    msg.editedMessage?.message,
  ];

  for (const nested of nestedCandidates) {
    const found = extractMessageText(nested, depth + 1);
    if (found) return found;
  }

  return '';
}

function extractFirstMessageItem(
  data: EvolutionWebhookPayload['data'],
): RawEvolutionMessageItem | null {
  if (!data) return null;
  if (Array.isArray(data)) {
    return data[0] ?? null;
  }
  if ('messages' in data && Array.isArray(data.messages)) {
    return data.messages[0] ?? null;
  }
  return data as RawEvolutionMessageItem;
}

/**
 * Resolves the customer's display/CRM phone digits and the exact Evolution API
 * reply target, handling both standard `@s.whatsapp.net` JIDs and modern
 * Baileys/Evolution v2 `@lid` JIDs (with `remoteJidAlt` / `senderPn`).
 */
function resolveSenderContact(
  body: EvolutionWebhookPayload,
  item: RawEvolutionMessageItem | null,
): {
  isGroup: boolean;
  cleanPhone: string;
  replyTarget: string;
} {
  const key = item?.key;
  const primaryJid = (key?.remoteJid ?? '').trim();

  if (
    primaryJid.endsWith('@g.us') ||
    primaryJid === 'status@broadcast' ||
    primaryJid.endsWith('@broadcast') ||
    primaryJid.endsWith('@newsletter')
  ) {
    return { isGroup: true, cleanPhone: '', replyTarget: '' };
  }

  if (body.phone?.trim()) {
    const clean = body.phone.replace(/\D/g, '');
    return { isGroup: false, cleanPhone: clean, replyTarget: clean };
  }

  const jidCandidates = [
    key?.remoteJidAlt,
    key?.senderPn,
    key?.participantAlt,
    key?.remoteJid,
  ]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean);

  // Prefer real phone JIDs (@s.whatsapp.net or @c.us) over @lid
  const phoneJid = jidCandidates.find(
    (jid) =>
      jid.endsWith('@s.whatsapp.net') ||
      jid.endsWith('@c.us') ||
      /^\d{8,15}$/.test(jid),
  );
  if (phoneJid) {
    const clean = phoneJid.replace(/@.*/, '').replace(/\D/g, '');
    return { isGroup: false, cleanPhone: clean, replyTarget: clean };
  }

  // Fallback: @lid contact without remoteJidAlt — keep full @lid JID for reply
  const lidJid = jidCandidates.find((jid) => jid.endsWith('@lid'));
  if (lidJid) {
    const digits = lidJid.replace(/@.*/, '').replace(/\D/g, '');
    return { isGroup: false, cleanPhone: digits, replyTarget: lidJid };
  }

  return { isGroup: false, cleanPhone: '', replyTarget: '' };
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    endpoint: '/api/evolution/webhook',
    eventsSupported: ['MESSAGES_UPSERT', 'CONNECTION_UPDATE', 'QRCODE_UPDATED'],
    telemetry: getWebhookTelemetry(),
  });
}

export async function handleEvolutionWebhookPost(
  request: NextRequest,
  forcedEvent?: string,
) {
  try {
    const body = (await request.json()) as EvolutionWebhookPayload;
    const db = getDeliveryStore();
    const env = getEvolutionEnvConfig();
    const now = new Date().toISOString();

    // Keep server store in sync when testing from an authenticated admin/config simulator
    if (body.simulated && body.storeOverride) {
      const { user } = authenticateRequest(request);
      const canSyncStore =
        Boolean(user) &&
        getRolePolicy(user!.role).allowedModules.includes('configuracoes');
      if (canSyncStore) {
        const prevName = db.store.name;
        const incomingName =
          typeof body.storeOverride.name === 'string' &&
          body.storeOverride.name.trim().length > 0
            ? body.storeOverride.name.trim()
            : db.store.name;
        const mergedEvolution = body.storeOverride.evolution
          ? { ...db.store.evolution, ...body.storeOverride.evolution }
          : { ...db.store.evolution };
        if (
          incomingName !== prevName ||
          /Casa do Tempero/i.test(mergedEvolution.templates.boasVindas)
        ) {
          mergedEvolution.templates = syncStoreNameInTemplates(
            mergedEvolution.templates,
            incomingName,
            prevName,
          );
        }
        db.store = {
          ...db.store,
          ...body.storeOverride,
          name: incomingName,
          evolution: mergedEvolution,
        };
        persistDeliveryStore();
      }
    }

    const eventName = normalizeEvolutionEventName(
      body.event || forcedEvent || (body.simulated ? 'MESSAGES_UPSERT' : ''),
    );

    if (eventName === 'CONNECTION_UPDATE') {
      const dataObj =
        body.data && !Array.isArray(body.data)
          ? (body.data as { state?: string; instance?: { state?: string } })
          : null;
      const state = (
        dataObj?.state ||
        dataObj?.instance?.state ||
        ''
      ).toLowerCase();
      if (state === 'open') db.store.evolution.connectionStatus = 'conectado';
      if (state === 'close') db.store.evolution.connectionStatus = 'desconectado';
      db.store.evolution.lastSyncAt = now;
      persistDeliveryStore();
      if (!body.simulated) {
        recordWebhookTelemetry({
          event: eventName,
          outcome: `connection:${state || 'unknown'}`,
        });
      }
      broadcastOrderEvent({
        id: `evt-wa-conn-${Date.now()}`,
        type: 'whatsapp:message',
        timestamp: now,
        evolution: db.store.evolution,
      });
      return NextResponse.json({
        ok: true,
        connectionStatus: db.store.evolution.connectionStatus,
      });
    }

    if (eventName === 'QRCODE_UPDATED') {
      db.store.evolution.connectionStatus = 'aguardando_qr';
      db.store.evolution.lastSyncAt = now;
      persistDeliveryStore();
      if (!body.simulated) {
        recordWebhookTelemetry({ event: eventName, outcome: 'qrcode_updated' });
      }
      return NextResponse.json({ ok: true });
    }

    // Ignore unrelated Evolution events (CHATS_UPDATE, PRESENCE_UPDATE, SEND_MESSAGE, etc.)
    if (
      !body.simulated &&
      eventName &&
      eventName !== 'MESSAGES_UPSERT' &&
      eventName !== 'MESSAGES_SET'
    ) {
      recordWebhookTelemetry({
        event: eventName,
        outcome: `ignored_event:${eventName}`,
      });
      return NextResponse.json({ ok: true, ignored: `event:${eventName}` });
    }

    const msgItem = extractFirstMessageItem(body.data);

    // Handle MESSAGES_UPSERT (real Evolution API v2 payload OR local simulator)
    const isFromMe = msgItem?.key?.fromMe === true;
    if (isFromMe) {
      if (!body.simulated) {
        recordWebhookTelemetry({
          event: eventName || 'MESSAGES_UPSERT',
          outcome: 'ignored_from_me',
        });
      }
      return NextResponse.json({ ok: true, ignored: 'fromMe' });
    }

    // Anti-ban guideline: never auto-reply in WhatsApp groups (@g.us) / broadcasts
    const { isGroup, cleanPhone, replyTarget } = resolveSenderContact(
      body,
      msgItem,
    );
    if (isGroup) {
      if (!body.simulated) {
        recordWebhookTelemetry({
          event: eventName || 'MESSAGES_UPSERT',
          outcome: 'ignored_group',
        });
      }
      return NextResponse.json({ ok: true, ignored: 'group_message' });
    }

    // Anti-ban guideline: deduplicate repeated webhook deliveries by message ID
    const messageId = msgItem?.key?.id;
    if (!body.simulated && isDuplicateMessageId(messageId)) {
      return NextResponse.json({ ok: true, ignored: 'duplicate_message' });
    }

    const crmCustomer = findCustomerByPhone(db.customers, cleanPhone);
    const bodyName = body.customerName?.trim();
    const pushName = msgItem?.pushName?.trim();
    const customerName =
      crmCustomer?.name ||
      (bodyName && bodyName !== 'Cliente WhatsApp' ? bodyName : '') ||
      pushName ||
      'Cliente WhatsApp';
    const inboundText =
      body.message?.trim() || extractMessageText(msgItem?.message);

    if (!cleanPhone || !inboundText) {
      if (!body.simulated) {
        recordWebhookTelemetry({
          event: eventName || 'MESSAGES_UPSERT',
          phone: cleanPhone || undefined,
          outcome: 'ignored_empty_payload',
        });
      }
      return NextResponse.json({ ok: true, ignored: 'empty_payload' });
    }

    // If a real message arrived from Evolution API, WhatsApp is actively connected
    if (!body.simulated) {
      if (body.instance?.trim()) {
        db.store.evolution.instanceName = body.instance.trim();
      }
      db.store.evolution.connectionStatus = 'conectado';
      db.store.evolution.lastSyncAt = now;
    }

    const inboundLog = {
      id: `wlog-in-${Date.now()}`,
      direction: 'inbound' as const,
      phone: cleanPhone,
      customerName,
      message: inboundText,
      event: body.simulated ? 'SIMULATOR_MESSAGES_UPSERT' : 'MESSAGES_UPSERT',
      status: 'recebida' as const,
      timestamp: now,
    };

    db.whatsappLogs = [inboundLog, ...db.whatsappLogs];
    persistDeliveryStore();

    if (!db.store.evolution.autoReplyEnabled) {
      if (!body.simulated) {
        recordWebhookTelemetry({
          event: eventName || 'MESSAGES_UPSERT',
          phone: cleanPhone,
          outcome: 'received_auto_reply_paused',
        });
      }
      broadcastOrderEvent({
        id: `evt-wa-msg-${Date.now()}`,
        type: 'whatsapp:message',
        timestamp: now,
        whatsappLogs: [inboundLog],
        evolution: db.store.evolution,
      });
      return NextResponse.json({
        ok: true,
        inboundLog,
        autoReplied: false,
      });
    }

    const botRes = await generateBrendiBotReply({
      state: db,
      phone: cleanPhone,
      customerName,
      userMessage: inboundText,
    });

    if (botRes.pausedForHuman) {
      if (!body.simulated) {
        recordWebhookTelemetry({
          event: eventName || 'MESSAGES_UPSERT',
          phone: cleanPhone,
          outcome: 'paused_for_human',
        });
      }
      broadcastOrderEvent({
        id: `evt-wa-msg-${Date.now()}`,
        type: 'whatsapp:message',
        timestamp: now,
        whatsappLogs: [inboundLog],
        evolution: db.store.evolution,
      });
      return NextResponse.json({
        ok: true,
        inboundLog,
        pausedForHuman: true,
        autoReplied: false,
        evolution: db.store.evolution,
      });
    }

    const typingDelayMs = calculateHumanTypingDelayMs(
      botRes.reply,
      db.store.evolution,
    );

    let outboundStatus: 'enviada' | 'simulada' | 'erro' = 'simulada';
    let sendError: string | undefined;
    if (!body.simulated && env.isConfigured) {
      const targetInstance =
        body.instance?.trim() || db.store.evolution.instanceName;
      const sendRes = await sendEvolutionText(
        targetInstance,
        replyTarget || cleanPhone,
        botRes.reply,
        {
          delayMs: typingDelayMs,
          bypassOptOut: Boolean(botRes.optOutTriggered),
        },
      );
      outboundStatus = sendRes.ok ? 'enviada' : 'erro';
      if (!sendRes.ok) {
        sendError = sendRes.error;
      }
    }

    const outboundLog = {
      id: `wlog-out-${Date.now() + 1}`,
      direction: 'outbound' as const,
      phone: cleanPhone,
      customerName,
      message: botRes.reply,
      event: botRes.optOutTriggered
        ? 'AI_OPT_OUT'
        : botRes.createdOrder
          ? 'AI_ORDER_CREATED'
          : botRes.handoffTriggered
            ? 'AI_HUMAN_HANDOFF'
            : 'AUTO_REPLY_BOT',
      status: outboundStatus,
      engine: botRes.engine,
      orderNumber: botRes.createdOrder?.orderNumber,
      delayMs: typingDelayMs,
      timestamp: new Date().toISOString(),
    };

    db.whatsappLogs = [outboundLog, ...db.whatsappLogs];
    persistDeliveryStore();

    if (!body.simulated) {
      recordWebhookTelemetry({
        event: eventName || 'MESSAGES_UPSERT',
        phone: cleanPhone,
        outcome:
          outboundStatus === 'enviada'
            ? `replied_${botRes.engine}`
            : sendError
              ? `send_error:${sendError}`
              : outboundStatus,
      });
    }

    broadcastOrderEvent({
      id: `evt-wa-msg-${Date.now()}`,
      type: 'whatsapp:message',
      timestamp: new Date().toISOString(),
      whatsappLogs: [outboundLog, inboundLog],
      evolution: db.store.evolution,
    });

    if (botRes.createdOrder) {
      const created = botRes.createdOrder;
      const nowIso = new Date().toISOString();
      const activePriorityOrders = getActivePriorityOrders(db.orders);
      broadcastOrderEvent({
        id: `evt-wa-create-${created.id}-${Date.now()}`,
        type: 'order:created',
        timestamp: nowIso,
        order: created,
        activePriorityOrders,
      });
      if (created.priority === 'prioritario') {
        broadcastOrderEvent({
          id: `evt-wa-prio-${created.id}-${Date.now()}`,
          type: 'order:priority_alert',
          timestamp: nowIso,
          order: created,
          activePriorityOrders,
          message: `Novo pedido prioritário #${created.orderNumber} via WhatsApp (${created.customerName})`,
        });
      }
    }

    return NextResponse.json({
      ok: true,
      inboundLog,
      outboundLog,
      reply: botRes.reply,
      engine: botRes.engine,
      sendError,
      typingDelayMs,
      pausedForHuman: false,
      handoffTriggered: Boolean(botRes.handoffTriggered),
      optOutTriggered: Boolean(botRes.optOutTriggered),
      createdOrder: botRes.createdOrder ?? null,
      stockMovements: botRes.stockMovements ?? [],
      ingredients: botRes.createdOrder ? db.ingredients : undefined,
      customers: botRes.createdOrder ? db.customers : undefined,
      loyaltyRewards: botRes.createdOrder ? db.loyaltyRewards : undefined,
      loyaltyTransactions: botRes.createdOrder
        ? db.loyaltyTransactions
        : undefined,
      crmCustomer: crmCustomer ?? null,
      evolution: db.store.evolution,
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Falha ao processar webhook da Evolution API.' },
      { status: 400 },
    );
  }
}

export async function POST(request: NextRequest) {
  return handleEvolutionWebhookPost(request);
}
