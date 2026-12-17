import { NextRequest, NextResponse } from 'next/server';
import {
  getDeliveryStore,
  persistDeliveryStore,
  syncStoreNameInTemplates,
} from '@/lib/server-store';
import {
  DEFAULT_TENANT_SLUG,
  getCurrentTenantSlug,
  normalizeTenantSlug,
  runWithTenant,
  TENANT_HEADER_NAME,
} from '@/lib/tenant-context';
import { resolveTenantSlugFromRequest } from '@/lib/tenant-request';
import {
  cancelPendingOrderAutoFinalize,
  schedulePendingOrderAutoFinalize,
} from '@/lib/pending-order-timer';
import { findTenantByHost, getSaasStore } from '@/lib/saas-store';
import {
  calculateHumanTypingDelayMs,
  getEvolutionEnvConfig,
  isPhoneOptedOut,
  isSystemOutboundMessage,
  recordWebhookTelemetry,
  sendEvolutionImage,
  sendEvolutionPresence,
  sendEvolutionText,
} from '@/lib/evolution-client';
import {
  clearWhatsappBotOrderDraft,
  generateBrendiBotReply,
  isPausedByRecentHumanPhoneReply,
  resolvePublicOriginFromHeaders,
} from '@/lib/whatsapp-bot';
import { findCustomerByPhone } from '@/lib/crm-engine';
import {
  broadcastOrderEvent,
  getActivePriorityOrders,
} from '@/lib/realtime-bus';
import { authenticateRequest, getRolePolicy } from '@/lib/auth-server';
import { ensurePostClosingReviewSchedulerStarted } from '@/lib/review-campaign';
import type { StoreSettings } from '@/types/delivery';

declare global {
  var __evolutionProcessedMessageIds: string[] | undefined;
  var __evolutionPhoneLocks: Map<string, Promise<unknown>> | undefined;
}

function getPhoneLocksMap(): Map<string, Promise<unknown>> {
  if (!globalThis.__evolutionPhoneLocks) {
    globalThis.__evolutionPhoneLocks = new Map();
  }
  return globalThis.__evolutionPhoneLocks;
}

/**
 * Serializes inbound message processing for the SAME customer phone within a tenant
 * so two rapid messages never race through OpenAI simultaneously and create duplicate orders.
 */
async function withPhoneWebhookLock<T>(
  tenantSlug: string,
  phone: string,
  fn: () => Promise<T>,
): Promise<T> {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 8) return fn();
  const key = `${tenantSlug}:${digits.slice(-8)}`;
  const map = getPhoneLocksMap();
  const prev = map.get(key) ?? Promise.resolve();
  let release!: () => void;
  const nextGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queued = prev.catch(() => {}).then(() => nextGate);
  map.set(key, queued);

  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (map.get(key) === queued) {
      map.delete(key);
    }
  }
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
  documentMessage?: { caption?: string; fileName?: string };
  audioMessage?: { ptt?: boolean; seconds?: number };
  stickerMessage?: Record<string, unknown>;
  locationMessage?: { name?: string; address?: string };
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
  interactiveResponseMessage?: {
    body?: { text?: string };
    nativeFlowResponseMessage?: { paramsJson?: string };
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
  remoteJid?: string;
  remoteJidAlt?: string;
  senderPn?: string;
  from?: string;
  pushName?: string;
  message?: RawEvolutionMessageContent | string;
  text?: string;
  body?: string;
  content?: string;
  state?: string;
  status?: string;
  qrcode?: {
    base64?: string;
  };
}

interface EvolutionWebhookPayload {
  event?: string;
  type?: string;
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
  msg?: RawEvolutionMessageContent | string,
  depth = 0,
): string {
  if (!msg || depth > 5) return '';
  if (typeof msg === 'string') return msg.trim();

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
    msg.templateButtonReplyMessage?.selectedId ||
    msg.interactiveResponseMessage?.body?.text;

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

  if (msg.audioMessage) {
    return '[Áudio enviado pelo cliente no WhatsApp]';
  }
  if (msg.imageMessage) {
    return '[Imagem enviada pelo cliente no WhatsApp]';
  }
  if (msg.videoMessage) {
    return '[Vídeo enviado pelo cliente no WhatsApp]';
  }
  if (msg.documentMessage) {
    return msg.documentMessage.fileName
      ? `[Documento: ${msg.documentMessage.fileName}]`
      : '[Documento enviado pelo cliente no WhatsApp]';
  }
  if (msg.locationMessage) {
    const locParts = [msg.locationMessage.name, msg.locationMessage.address]
      .filter(Boolean)
      .join(' - ');
    return locParts
      ? `[Localização: ${locParts}]`
      : '[Localização enviada pelo cliente no WhatsApp]';
  }
  if (msg.stickerMessage) {
    return '[Figurinha enviada no WhatsApp]';
  }

  return '';
}

function extractMessageItems(
  data: EvolutionWebhookPayload['data'],
): RawEvolutionMessageItem[] {
  if (!data) return [];
  if (Array.isArray(data)) {
    return data.filter(Boolean);
  }
  if ('messages' in data && Array.isArray(data.messages)) {
    return data.messages.filter(Boolean);
  }
  if (
    'data' in data &&
    !('key' in data) &&
    (data as { data?: unknown }).data &&
    typeof (data as { data?: unknown }).data === 'object'
  ) {
    return extractMessageItems(
      (data as { data?: EvolutionWebhookPayload['data'] }).data,
    );
  }
  return [data as RawEvolutionMessageItem];
}

function logWebhookDebug(info: {
  event: string;
  instance?: string;
  outcome: string;
  fromMe?: boolean;
  remoteJid?: string;
  remoteJidAlt?: string;
  phone?: string;
  detail?: string;
}) {
  console.info('[evolution-webhook]', JSON.stringify(info));
}

function pickPrimaryMessageItem(
  data: EvolutionWebhookPayload['data'],
): RawEvolutionMessageItem | null {
  const items = extractMessageItems(data);
  if (items.length === 0) return null;
  // Prefer the first inbound message (fromMe !== true) when Evolution batches multiple items
  const inbound = items.find((item) => item?.key?.fromMe !== true);
  return inbound ?? items[0] ?? null;
}

/**
 * Resolves the customer's display/CRM phone digits and the exact Evolution API
 * reply target, handling standard `@s.whatsapp.net` JIDs (including `:device`
 * suffixes) and modern Baileys/Evolution v2 `@lid` JIDs (`remoteJidAlt` / `senderPn`).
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
  const primaryJid = (key?.remoteJid ?? item?.remoteJid ?? item?.from ?? '').trim();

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
    item?.remoteJidAlt,
    item?.senderPn,
    key?.remoteJid,
    item?.remoteJid,
    item?.from,
    key?.participant,
  ]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean);

  // Prefer real phone JIDs (@s.whatsapp.net or @c.us) over @lid
  const phoneJid = jidCandidates.find(
    (jid) =>
      jid.endsWith('@s.whatsapp.net') ||
      jid.endsWith('@c.us') ||
      /^\d{8,15}(:\d+)?$/.test(jid),
  );
  if (phoneJid) {
    const clean = phoneJid.replace(/[:@].*/, '').replace(/\D/g, '');
    return { isGroup: false, cleanPhone: clean, replyTarget: clean };
  }

  // Fallback: @lid contact without remoteJidAlt — keep full @lid JID for reply
  const lidJid = jidCandidates.find((jid) => jid.endsWith('@lid'));
  if (lidJid) {
    const digits = lidJid.replace(/[:@].*/, '').replace(/\D/g, '');
    return { isGroup: false, cleanPhone: digits, replyTarget: lidJid };
  }

  return { isGroup: false, cleanPhone: '', replyTarget: '' };
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    endpoint: '/api/evolution/webhook',
    eventsSupported: ['MESSAGES_UPSERT', 'CONNECTION_UPDATE', 'QRCODE_UPDATED'],
  });
}

function resolveTenantSlugForWebhook(
  request: NextRequest,
  body: EvolutionWebhookPayload,
): string {
  // 1. Honor explicit tenant routing from header, query string (?tenant=slug), or custom domain
  const explicitHeader = request.headers.get(TENANT_HEADER_NAME)?.trim();
  const explicitQuery = request.nextUrl?.searchParams?.get('tenant')?.trim();
  const host =
    request.headers.get('x-forwarded-host') || request.headers.get('host');
  const hostMatch = findTenantByHost(host);
  if (explicitHeader || explicitQuery || hostMatch) {
    return resolveTenantSlugFromRequest(request);
  }

  // 2. Match Evolution `body.instance` against every tenant's configured instanceName or slug
  const rawInstance = body.instance?.trim();
  if (rawInstance) {
    const targetLower = rawInstance.toLowerCase();
    const targetNormalized = normalizeTenantSlug(rawInstance);
    const candidateSlugs = Array.from(
      new Set<string>([
        DEFAULT_TENANT_SLUG,
        ...getSaasStore().tenants.map((t) => normalizeTenantSlug(t.slug)),
      ]),
    );

    for (const slug of candidateSlugs) {
      const store = getDeliveryStore(slug);
      const instName = store.store.evolution.instanceName?.trim().toLowerCase();
      if (instName && instName === targetLower) {
        return slug;
      }
    }

    const slugMatch = candidateSlugs.find((slug) => slug === targetNormalized);
    if (slugMatch) {
      return slugMatch;
    }
  }

  return resolveTenantSlugFromRequest(request);
}

export async function handleEvolutionWebhookPost(
  request: NextRequest,
  forcedEvent?: string,
) {
  let body: EvolutionWebhookPayload;
  try {
    body = (await request.json()) as EvolutionWebhookPayload;
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Payload JSON inválido no webhook da Evolution API.' },
      { status: 400 },
    );
  }

  const tenantSlug = resolveTenantSlugForWebhook(request, body);
  return runWithTenant(tenantSlug, () =>
    handleEvolutionWebhookPostInner(request, body, forcedEvent),
  );
}

async function handleEvolutionWebhookPostInner(
  request: NextRequest,
  body: EvolutionWebhookPayload,
  forcedEvent?: string,
) {
  try {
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
      body.event ||
        body.type ||
        forcedEvent ||
        (body.simulated ? 'MESSAGES_UPSERT' : ''),
    );

    if (!body.simulated) {
      const previewItem = pickPrimaryMessageItem(body.data);
      logWebhookDebug({
        event: eventName || 'UNKNOWN',
        instance: body.instance,
        fromMe: previewItem?.key?.fromMe,
        remoteJid: previewItem?.key?.remoteJid,
        remoteJidAlt: previewItem?.key?.remoteJidAlt,
        outcome: 'received_raw',
        detail: `keys=${Object.keys(body).slice(0, 6).join(',')}`,
      });
    }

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
      logWebhookDebug({
        event: eventName,
        instance: body.instance,
        outcome: `ignored_event:${eventName}`,
      });
      return NextResponse.json({ ok: true, ignored: `event:${eventName}` });
    }

    const msgItem = pickPrimaryMessageItem(body.data);

    // Handle MESSAGES_UPSERT (real Evolution API v2 payload OR local simulator)
    const isFromMe = msgItem?.key?.fromMe === true;
    if (isFromMe) {
      if (!body.simulated) {
        const contact = resolveSenderContact(body, msgItem);
        const targetInstance =
          body.instance?.trim() || db.store.evolution.instanceName;
        const messageId = msgItem?.key?.id;
        const humanText = (
          extractMessageText(msgItem?.message) ||
          msgItem?.text?.trim() ||
          msgItem?.body?.trim() ||
          msgItem?.content?.trim() ||
          ''
        ).slice(0, 2000);

        const isSystemEcho =
          !contact.cleanPhone ||
          isSystemOutboundMessage({
            instanceName: targetInstance,
            phone: contact.cleanPhone,
            text: humanText,
            messageId,
          });

        if (
          !contact.isGroup &&
          contact.cleanPhone &&
          humanText &&
          !isSystemEcho &&
          !isDuplicateMessageId(messageId)
        ) {
          const crmForHuman = findCustomerByPhone(
            db.customers,
            contact.cleanPhone,
          );
          const humanLog = {
            id: `wlog-human-${Date.now()}`,
            direction: 'outbound' as const,
            phone: contact.cleanPhone,
            customerName: crmForHuman?.name || 'Cliente WhatsApp',
            message: humanText,
            event: 'HUMAN_PHONE_REPLY',
            status: 'enviada' as const,
            engine: 'template' as const,
            timestamp: now,
          };
          db.whatsappLogs = [humanLog, ...db.whatsappLogs];
          clearWhatsappBotOrderDraft(contact.cleanPhone);
          cancelPendingOrderAutoFinalize(contact.cleanPhone);
          persistDeliveryStore();
          broadcastOrderEvent({
            id: `evt-wa-human-${Date.now()}`,
            type: 'whatsapp:message',
            timestamp: now,
            whatsappLogs: [humanLog],
          });
          recordWebhookTelemetry({
            event: eventName || 'MESSAGES_UPSERT',
            phone: contact.cleanPhone,
            fromMe: true,
            outcome: 'recorded_human_phone_reply',
            detail: humanText.slice(0, 80),
          });
          return NextResponse.json({
            ok: true,
            recordedHumanPhoneReply: true,
            log: humanLog,
          });
        }

        const jid = msgItem?.key?.remoteJid || '';
        const phoneDigits =
          contact.cleanPhone ||
          (jid ? jid.replace(/[:@].*/, '').replace(/\D/g, '') : undefined);
        recordWebhookTelemetry({
          event: eventName || 'MESSAGES_UPSERT',
          phone: phoneDigits,
          fromMe: true,
          outcome: isSystemEcho ? 'ignored_system_echo' : 'ignored_from_me',
          detail: isSystemEcho
            ? 'Eco de mensagem enviada pelo próprio sistema.'
            : 'Mensagem enviada pelo próprio número conectado (use outro celular para testar).',
        });
        logWebhookDebug({
          event: eventName || 'MESSAGES_UPSERT',
          instance: body.instance,
          fromMe: true,
          remoteJid: jid,
          remoteJidAlt: msgItem?.key?.remoteJidAlt,
          phone: phoneDigits,
          outcome: isSystemEcho ? 'ignored_system_echo' : 'ignored_from_me',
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
          detail: msgItem?.key?.remoteJid,
        });
        logWebhookDebug({
          event: eventName || 'MESSAGES_UPSERT',
          instance: body.instance,
          remoteJid: msgItem?.key?.remoteJid,
          outcome: 'ignored_group',
        });
      }
      return NextResponse.json({ ok: true, ignored: 'group_message' });
    }

    // Anti-ban guideline: deduplicate repeated webhook deliveries by message ID
    const messageId = msgItem?.key?.id;
    if (!body.simulated && isDuplicateMessageId(messageId)) {
      logWebhookDebug({
        event: eventName || 'MESSAGES_UPSERT',
        instance: body.instance,
        phone: cleanPhone,
        outcome: 'duplicate_message',
      });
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
    const rawInboundText =
      body.message?.trim() ||
      extractMessageText(msgItem?.message) ||
      msgItem?.text?.trim() ||
      msgItem?.body?.trim() ||
      msgItem?.content?.trim() ||
      '';
    const inboundText = rawInboundText.slice(0, 2000);

    if (!cleanPhone || !inboundText) {
      if (!body.simulated) {
        const msgKeys =
          msgItem?.message && typeof msgItem.message === 'object'
            ? Object.keys(msgItem.message).slice(0, 5).join(', ')
            : typeof msgItem?.message;
        const detail = !cleanPhone
          ? `Sem remetente (remoteJid=${msgItem?.key?.remoteJid || 'vazio'})`
          : `Sem texto (chaves=${msgKeys || 'vazio'})`;
        recordWebhookTelemetry({
          event: eventName || 'MESSAGES_UPSERT',
          phone: cleanPhone || undefined,
          outcome: 'ignored_empty_payload',
          detail,
        });
        logWebhookDebug({
          event: eventName || 'MESSAGES_UPSERT',
          instance: body.instance,
          remoteJid: msgItem?.key?.remoteJid,
          remoteJidAlt: msgItem?.key?.remoteJidAlt,
          phone: cleanPhone || undefined,
          outcome: 'ignored_empty_payload',
          detail,
        });
      }
      return NextResponse.json({ ok: true, ignored: 'empty_payload' });
    }

    // Customer sent a new message — cancel any pending 1-min auto-finalize timer immediately
    cancelPendingOrderAutoFinalize(cleanPhone);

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

    // Immediately broadcast inbound message to connected admin screens before AI/typing delay
    broadcastOrderEvent({
      id: `evt-wa-in-${Date.now()}`,
      type: 'whatsapp:message',
      timestamp: now,
      whatsappLogs: [inboundLog],
      evolution: db.store.evolution,
    });

    if (!db.store.evolution.autoReplyEnabled) {
      if (!body.simulated) {
        recordWebhookTelemetry({
          event: eventName || 'MESSAGES_UPSERT',
          phone: cleanPhone,
          outcome: 'received_auto_reply_paused',
          detail: inboundText.slice(0, 80),
        });
      }
      return NextResponse.json({
        ok: true,
        inboundLog,
        autoReplied: false,
      });
    }

    const targetInstance =
      body.instance?.trim() || db.store.evolution.instanceName;
    const presenceTarget = replyTarget || cleanPhone;

    return await withPhoneWebhookLock(getCurrentTenantSlug(), cleanPhone, async () => {
    const isContactPaused =
      Boolean(crmCustomer?.aiDisabled) ||
      (cleanPhone.length >= 8 &&
        (db.store.evolution.humanHandoffPhones ?? []).some((p) =>
          p.replace(/\D/g, '').endsWith(cleanPhone.slice(-8)),
        )) ||
      isPausedByRecentHumanPhoneReply(db, cleanPhone);
    const shouldShowEarlyTyping =
      !body.simulated &&
      env.isConfigured &&
      db.store.evolution.typingPresenceEnabled !== false &&
      !isContactPaused &&
      !isPhoneOptedOut(db.store.evolution, cleanPhone);

    // Emit "digitando..." IMMEDIATELY while the AI is thinking (and refresh periodically for tool calls)
    let typingStartedAt: number | undefined;
    let presenceRefreshTimer: ReturnType<typeof setInterval> | undefined;
    if (shouldShowEarlyTyping) {
      typingStartedAt = Date.now();
      void sendEvolutionPresence(
        targetInstance,
        presenceTarget,
        'composing',
        10_000,
      ).catch(() => {});
      let refreshTicks = 0;
      presenceRefreshTimer = setInterval(() => {
        refreshTicks += 1;
        if (refreshTicks > 5) {
          if (presenceRefreshTimer) clearInterval(presenceRefreshTimer);
          return;
        }
        void sendEvolutionPresence(
          targetInstance,
          presenceTarget,
          'composing',
          8_000,
        ).catch(() => {});
      }, 4_500);
    }

    const requestOrigin = resolvePublicOriginFromHeaders(request.headers);
    let botRes: Awaited<ReturnType<typeof generateBrendiBotReply>>;
    try {
      botRes = await generateBrendiBotReply({
        state: db,
        phone: cleanPhone,
        customerName,
        userMessage: inboundText,
        requestOrigin,
      });
    } catch (err) {
      if (presenceRefreshTimer) clearInterval(presenceRefreshTimer);
      if (shouldShowEarlyTyping) {
        void sendEvolutionPresence(
          targetInstance,
          presenceTarget,
          'paused',
          1000,
        ).catch(() => {});
      }
      const errMsg =
        err instanceof Error ? err.message : 'Erro interno ao gerar resposta IA';
      if (!body.simulated) {
        recordWebhookTelemetry({
          event: eventName || 'MESSAGES_UPSERT',
          phone: cleanPhone,
          outcome: 'bot_error',
          error: errMsg,
          detail: errMsg,
        });
      }
      return NextResponse.json({
        ok: true,
        inboundLog,
        autoReplied: false,
        sendError: errMsg,
      });
    } finally {
      if (presenceRefreshTimer) {
        clearInterval(presenceRefreshTimer);
      }
    }

    if (botRes.pausedForHuman) {
      if (shouldShowEarlyTyping) {
        void sendEvolutionPresence(
          targetInstance,
          presenceTarget,
          'paused',
          1000,
        ).catch(() => {});
      }
      if (!body.simulated) {
        recordWebhookTelemetry({
          event: eventName || 'MESSAGES_UPSERT',
          phone: cleanPhone,
          outcome: 'paused_for_human',
          detail: 'Contato em transbordo humano (IA pausada para este número).',
        });
      }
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
    let sentAsImage = Boolean(botRes.mediaImage);
    if (!body.simulated && env.isConfigured) {
      if (botRes.mediaImage) {
        const imgRes = await sendEvolutionImage(
          targetInstance,
          presenceTarget,
          botRes.mediaImage.media,
          botRes.mediaImage.caption,
          {
            fileName: botRes.mediaImage.fileName,
            delayMs: typingDelayMs,
            alreadyTypingSinceMs: typingStartedAt,
          },
        );
        if (imgRes.ok) {
          outboundStatus = 'enviada';
        } else {
          // Graceful fallback to text menu if image dispatch fails
          sentAsImage = false;
          const fallbackRes = await sendEvolutionText(
            targetInstance,
            presenceTarget,
            botRes.mediaImage.fallbackText,
            { delayMs: 600, alreadyTypingSinceMs: typingStartedAt },
          );
          outboundStatus = fallbackRes.ok ? 'enviada' : 'erro';
          if (!fallbackRes.ok) {
            sendError = imgRes.error || fallbackRes.error;
          }
        }
      } else {
        const sendRes = await sendEvolutionText(
          targetInstance,
          presenceTarget,
          botRes.reply,
          {
            delayMs: typingDelayMs,
            bypassOptOut: Boolean(botRes.optOutTriggered),
            alreadyTypingSinceMs: typingStartedAt,
          },
        );
        outboundStatus = sendRes.ok ? 'enviada' : 'erro';
        if (!sendRes.ok) {
          sendError = sendRes.error;
        }
      }
    }

    const affectedOrder = botRes.createdOrder ?? botRes.updatedOrder;
    const outboundLog = {
      id: `wlog-out-${Date.now() + 1}`,
      direction: 'outbound' as const,
      phone: cleanPhone,
      customerName,
      message:
        sentAsImage && botRes.mediaImage
          ? `[Imagem do cardápio · ${botRes.mediaImage.dayLabel}] ${botRes.reply}`
          : botRes.reply,
      event: botRes.optOutTriggered
        ? 'AI_OPT_OUT'
        : botRes.createdOrder
          ? 'AI_ORDER_CREATED'
          : botRes.updatedOrder
            ? 'AI_ORDER_UPDATED'
            : botRes.handoffTriggered
              ? 'AI_HUMAN_HANDOFF'
              : sentAsImage && botRes.mediaImage
                ? 'AUTO_REPLY_MENU_IMAGE'
                : 'AUTO_REPLY_BOT',
      status: outboundStatus,
      engine: botRes.engine,
      orderNumber: affectedOrder?.orderNumber,
      delayMs: typingDelayMs,
      timestamp: new Date().toISOString(),
    };

    db.whatsappLogs = [outboundLog, ...db.whatsappLogs];
    persistDeliveryStore();

    // If the customer confirmed payment method and the bot is awaiting final confirmation/change,
    // wait 1 minute of silence and then automatically move the order into production.
    if (
      !body.simulated &&
      !botRes.createdOrder &&
      !botRes.updatedOrder &&
      botRes.shouldAutoFinalizeAfterSilence
    ) {
      schedulePendingOrderAutoFinalize({
        tenantSlug: getCurrentTenantSlug(),
        instanceName: targetInstance,
        phone: cleanPhone,
        replyTarget: presenceTarget,
        customerName,
        requestOrigin,
        afterLogId: outboundLog.id,
        delayMs: 60_000,
      });
    }

    if (!body.simulated) {
      const outcomeLabel =
        outboundStatus === 'enviada'
          ? `replied_${botRes.engine}`
          : sendError
            ? 'send_error'
            : outboundStatus;
      recordWebhookTelemetry({
        event: eventName || 'MESSAGES_UPSERT',
        phone: cleanPhone,
        outcome: outcomeLabel,
        error: sendError,
        detail: sendError || inboundText.slice(0, 80),
      });
      logWebhookDebug({
        event: eventName || 'MESSAGES_UPSERT',
        instance: body.instance,
        phone: cleanPhone,
        outcome: outcomeLabel,
        detail: sendError || `reply_len=${botRes.reply.length}`,
      });
    }

    broadcastOrderEvent({
      id: `evt-wa-out-${Date.now()}`,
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
    } else if (botRes.updatedOrder) {
      const updated = botRes.updatedOrder;
      const nowIso = new Date().toISOString();
      broadcastOrderEvent({
        id: `evt-wa-update-${updated.id}-${Date.now()}`,
        type: 'order:updated',
        timestamp: nowIso,
        order: updated,
        activePriorityOrders: getActivePriorityOrders(db.orders),
      });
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
      updatedOrder: botRes.updatedOrder ?? null,
      stockMovements: botRes.stockMovements ?? [],
      ingredients: affectedOrder ? db.ingredients : undefined,
      customers: affectedOrder ? db.customers : undefined,
      loyaltyRewards: botRes.createdOrder ? db.loyaltyRewards : undefined,
      loyaltyTransactions: botRes.createdOrder
        ? db.loyaltyTransactions
        : undefined,
      crmCustomer: crmCustomer ?? null,
      evolution: db.store.evolution,
    });
    });
  } catch (err) {
    console.error(
      '[evolution-webhook] error:',
      err instanceof Error ? err.message : String(err),
    );
    return NextResponse.json(
      { ok: false, error: 'Falha ao processar webhook da Evolution API.' },
      { status: 400 },
    );
  }
}

export async function POST(request: NextRequest) {
  ensurePostClosingReviewSchedulerStarted();
  return handleEvolutionWebhookPost(request);
}
