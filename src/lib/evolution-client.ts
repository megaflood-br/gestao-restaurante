import { getDeliveryStore, getRuntimeApiCredentials } from '@/lib/server-store';
import type { EvolutionConfig } from '@/types/delivery';

export interface EvolutionEnvConfig {
  baseUrl: string;
  apiKey: string;
  defaultInstance: string;
  isConfigured: boolean;
}

export interface WebhookTelemetryEvent {
  at: string;
  event: string;
  phone?: string;
  fromMe?: boolean;
  outcome: string;
  detail?: string;
}

export interface WebhookTelemetry {
  lastReceivedAt: string | null;
  lastEvent: string | null;
  lastPhone: string | null;
  lastOutcome: string | null;
  lastError: string | null;
  totalReceived: number;
  recentEvents: WebhookTelemetryEvent[];
}

type EvolutionPresenceVariant = 'flat' | 'options' | 'jid_flat' | 'jid_options';

interface SystemOutboundFingerprint {
  key: string;
  at: number;
}

declare global {
  var __evolutionLastDispatchAt: Record<string, number> | undefined;
  var __evolutionWebhookTelemetry: WebhookTelemetry | undefined;
  var __evolutionPresenceVariant: EvolutionPresenceVariant | undefined;
  var __evolutionSystemOutboundIds: Map<string, number> | undefined;
  var __evolutionSystemOutboundFingerprints: SystemOutboundFingerprint[] | undefined;
}

function normalizeOutboundFingerprint(
  instanceName: string,
  phone: string,
  text: string,
): string {
  const inst = instanceName.trim().toLowerCase();
  const digits = phone.replace(/[:@].*/, '').replace(/\D/g, '');
  const tail = digits.length >= 8 ? digits.slice(-8) : digits;
  const snippet = text.trim().replace(/\s+/g, ' ').slice(0, 120).toLowerCase();
  return `${inst}|${tail}|${snippet}`;
}

export function rememberSystemOutboundMessage(params: {
  instanceName: string;
  phone: string;
  text?: string;
  messageId?: string;
}): void {
  const now = Date.now();
  const ttlMs = 120_000;

  if (params.messageId?.trim()) {
    if (!globalThis.__evolutionSystemOutboundIds) {
      globalThis.__evolutionSystemOutboundIds = new Map();
    }
    const idMap = globalThis.__evolutionSystemOutboundIds;
    idMap.set(params.messageId.trim(), now);
    if (idMap.size > 400) {
      for (const [k, ts] of idMap.entries()) {
        if (now - ts > ttlMs || idMap.size > 300) {
          idMap.delete(k);
        }
      }
    }
  }

  if (params.text?.trim()) {
    if (!globalThis.__evolutionSystemOutboundFingerprints) {
      globalThis.__evolutionSystemOutboundFingerprints = [];
    }
    const list = globalThis.__evolutionSystemOutboundFingerprints;
    const key = normalizeOutboundFingerprint(
      params.instanceName,
      params.phone,
      params.text,
    );
    list.push({ key, at: now });
    // Prune expired / excess entries
    const cutoff = now - ttlMs;
    while (list.length > 0 && (list[0].at < cutoff || list.length > 300)) {
      list.shift();
    }
  }
}

export function isSystemOutboundMessage(params: {
  instanceName: string;
  phone: string;
  text?: string;
  messageId?: string;
}): boolean {
  const now = Date.now();
  const ttlMs = 120_000;

  if (params.messageId?.trim() && globalThis.__evolutionSystemOutboundIds) {
    const ts = globalThis.__evolutionSystemOutboundIds.get(
      params.messageId.trim(),
    );
    if (typeof ts === 'number' && now - ts <= ttlMs) {
      return true;
    }
  }

  if (params.text?.trim() && globalThis.__evolutionSystemOutboundFingerprints) {
    const key = normalizeOutboundFingerprint(
      params.instanceName,
      params.phone,
      params.text,
    );
    const match = globalThis.__evolutionSystemOutboundFingerprints.find(
      (entry) => entry.key === key && now - entry.at <= ttlMs,
    );
    if (match) return true;
  }

  return false;
}

function extractSentMessageId(data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const obj = data as {
    key?: { id?: string };
    message?: { key?: { id?: string } };
    id?: string;
  };
  return obj.key?.id || obj.message?.key?.id || (typeof obj.id === 'string' ? obj.id : undefined);
}

export function getWebhookTelemetry(): WebhookTelemetry {
  if (!globalThis.__evolutionWebhookTelemetry) {
    globalThis.__evolutionWebhookTelemetry = {
      lastReceivedAt: null,
      lastEvent: null,
      lastPhone: null,
      lastOutcome: null,
      lastError: null,
      totalReceived: 0,
      recentEvents: [],
    };
  }
  if (!Array.isArray(globalThis.__evolutionWebhookTelemetry.recentEvents)) {
    globalThis.__evolutionWebhookTelemetry.recentEvents = [];
  }
  return globalThis.__evolutionWebhookTelemetry;
}

export function recordWebhookTelemetry(update: {
  event: string;
  phone?: string;
  fromMe?: boolean;
  outcome: string;
  detail?: string;
  error?: string;
}) {
  const t = getWebhookTelemetry();
  const at = new Date().toISOString();
  t.lastReceivedAt = at;
  t.lastEvent = update.event;
  if (update.phone) t.lastPhone = update.phone;
  t.lastOutcome = update.outcome;
  if (update.error) t.lastError = update.error.slice(0, 220);
  t.totalReceived += 1;
  t.recentEvents = [
    {
      at,
      event: update.event,
      phone: update.phone,
      fromMe: update.fromMe,
      outcome: update.outcome,
      detail: update.detail?.slice(0, 140),
    },
    ...t.recentEvents,
  ].slice(0, 12);
}

function getLastDispatchMap(): Record<string, number> {
  if (!globalThis.__evolutionLastDispatchAt) {
    globalThis.__evolutionLastDispatchAt = {};
  }
  return globalThis.__evolutionLastDispatchAt;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function formatWhatsAppNumber(number: string): string {
  const trimmed = number.trim();
  if (!trimmed) return '';
  // Preserve WhatsApp @lid JIDs directly so Baileys / Evolution API v2 can route replies
  if (trimmed.endsWith('@lid')) return trimmed;
  // Strip device suffix (e.g. 5511987395195:12@s.whatsapp.net) and domain before extracting digits
  const withoutJid = trimmed.replace(/[:@].*/, '');
  const cleanPhone = withoutJid.replace(/\D/g, '');
  if (!cleanPhone) return '';
  return cleanPhone.startsWith('55') ? cleanPhone : `55${cleanPhone}`;
}

export function isPhoneOptedOut(
  evo: EvolutionConfig,
  phone: string,
): boolean {
  if (evo.optOutEnabled === false) return false;
  const clean = phone.replace(/\D/g, '');
  if (clean.length < 8) return false;
  const suffix = clean.slice(-8);
  return (evo.optOutPhones ?? []).some((p) =>
    p.replace(/\D/g, '').endsWith(suffix),
  );
}

/**
 * Computes a randomized, human-like typing delay proportional to message length,
 * following Evolution API v2 anti-ban guidelines (avoids robotic fixed intervals).
 */
export function calculateHumanTypingDelayMs(
  text: string,
  evo?: Partial<EvolutionConfig>,
): number {
  const minMs = Math.max(600, evo?.typingMinDelayMs ?? 1800);
  const maxMs = Math.max(minMs + 400, evo?.typingMaxDelayMs ?? 4800);

  // Reading + typing proportional duration (~30ms per character) + random ±20% jitter
  const baseDuration = 950 + text.trim().length * 30;
  const jitterFactor = 0.8 + Math.random() * 0.4; // [0.8, 1.2]
  const raw = Math.round(baseDuration * jitterFactor);

  return Math.min(maxMs, Math.max(minMs, raw));
}

async function enforceAntiBanPacing(
  instanceName: string,
  baseSpacingMs: number,
): Promise<void> {
  if (baseSpacingMs <= 0) return;
  const map = getLastDispatchMap();
  const lastAt = map[instanceName] ?? 0;
  const jitteredSpacing = Math.round(
    baseSpacingMs * (0.9 + Math.random() * 0.35),
  );
  const elapsed = Date.now() - lastAt;
  if (elapsed < jitteredSpacing) {
    await sleep(jitteredSpacing - elapsed);
  }
  map[instanceName] = Date.now();
}

export function getEvolutionEnvConfig(): EvolutionEnvConfig {
  const creds = getRuntimeApiCredentials();
  const db = getDeliveryStore();
  const baseUrl = creds.evolutionApiUrl.trim().replace(/\/+$/, '');
  const apiKey = creds.evolutionApiKey.trim();
  const defaultInstance =
    db.store.evolution.instanceName?.trim() ||
    (process.env.EVOLUTION_INSTANCE_NAME ?? 'casa-do-tempero').trim() ||
    'casa-do-tempero';

  const isConfigured =
    Boolean(baseUrl) &&
    Boolean(apiKey) &&
    !baseUrl.includes('sua-evolution-api.com') &&
    apiKey !== 'SUA_CHAVE_EVOLUTION';

  return { baseUrl, apiKey, defaultInstance, isConfigured };
}

async function evolutionRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'DELETE';
    body?: unknown;
    timeoutMs?: number;
  } = {},
): Promise<{ ok: boolean; data?: T; error?: string; status?: number }> {
  const cfg = getEvolutionEnvConfig();
  if (!cfg.isConfigured) {
    return { ok: false, error: 'Evolution API não configurada no painel.' };
  }

  try {
    const res = await fetch(`${cfg.baseUrl}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        apikey: cfg.apiKey,
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(options.timeoutMs ?? 8000),
    });

    const data = (await res.json().catch(() => ({}))) as T & {
      message?: string | string[];
      error?: string;
      response?: { message?: string | string[] };
    };

    if (!res.ok) {
      const rawMsg = data?.response?.message ?? data?.message ?? data?.error;
      const errText = Array.isArray(rawMsg)
        ? rawMsg.join('; ')
        : typeof rawMsg === 'string'
          ? rawMsg
          : `HTTP ${res.status}`;
      return {
        ok: false,
        status: res.status,
        error: errText,
      };
    }

    return { ok: true, status: res.status, data };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro de rede na Evolution API',
    };
  }
}

export async function createEvolutionInstance(instanceName: string) {
  return evolutionRequest<{
    qrcode?: { base64?: string; code?: string };
    instance?: { instanceName?: string; status?: string };
  }>('/instance/create', {
    method: 'POST',
    body: {
      instanceName,
      integration: 'WHATSAPP-BAILEYS',
      qrcode: true,
    },
  });
}

export async function connectEvolutionInstance(instanceName: string) {
  return evolutionRequest<{
    base64?: string;
    code?: string;
    pairingCode?: string;
  }>(`/instance/connect/${encodeURIComponent(instanceName)}`, {
    method: 'GET',
  });
}

export async function fetchEvolutionConnectionState(instanceName: string) {
  return evolutionRequest<{
    instance?: { instanceName?: string; state?: string };
    state?: string;
  }>(`/instance/connectionState/${encodeURIComponent(instanceName)}`, {
    method: 'GET',
  });
}

export async function logoutEvolutionInstance(instanceName: string) {
  return evolutionRequest<{
    status?: string;
    error?: boolean;
    response?: { message?: string };
  }>(`/instance/logout/${encodeURIComponent(instanceName)}`, {
    method: 'DELETE',
  });
}

export interface EvolutionWebhookInfo {
  enabled: boolean;
  url: string;
  byEvents: boolean;
  events: string[];
}

export async function fetchEvolutionWebhook(
  instanceName: string,
): Promise<{ ok: boolean; webhook?: EvolutionWebhookInfo; error?: string }> {
  interface RawWebhookShape {
    enabled?: boolean;
    url?: string;
    webhookByEvents?: boolean;
    byEvents?: boolean;
    webhook_by_events?: boolean;
    events?: unknown;
  }
  const res = await evolutionRequest<
    RawWebhookShape & {
      webhook?: RawWebhookShape;
      Webhook?: RawWebhookShape;
    }
  >(`/webhook/find/${encodeURIComponent(instanceName)}`, {
    method: 'GET',
  });

  if (!res.ok || !res.data) {
    return { ok: false, error: res.error };
  }

  const raw: RawWebhookShape =
    res.data.webhook ?? res.data.Webhook ?? res.data;
  const rawEvents = Array.isArray(raw.events)
    ? raw.events
        .map((ev) => (typeof ev === 'string' ? ev.trim() : ''))
        .filter(Boolean)
    : [];

  return {
    ok: true,
    webhook: {
      enabled: Boolean(raw.enabled),
      url: typeof raw.url === 'string' ? raw.url.trim() : '',
      byEvents: Boolean(
        raw.byEvents ?? raw.webhookByEvents ?? raw.webhook_by_events,
      ),
      events: rawEvents,
    },
  };
}

/**
 * Registers the webhook on Evolution API v2 (nested `webhook` object),
 * with automatic fallbacks for alternate v2 schemas (`webhookByEvents`) and v1 flat payloads.
 */
export async function setEvolutionWebhook(
  instanceName: string,
  webhookUrl: string,
) {
  const events = ['QRCODE_UPDATED', 'MESSAGES_UPSERT', 'CONNECTION_UPDATE'];
  const encodedInstance = encodeURIComponent(instanceName);

  // Evolution API v2 canonical format (v2.1+)
  const v2Res = await evolutionRequest(`/webhook/set/${encodedInstance}`, {
    method: 'POST',
    body: {
      webhook: {
        enabled: true,
        url: webhookUrl,
        byEvents: false,
        base64: false,
        events,
      },
    },
  });

  if (v2Res.ok) return v2Res;

  // Alternate Evolution API v2 schema using webhookByEvents/webhookBase64 inside `webhook`
  const v2AltRes = await evolutionRequest(`/webhook/set/${encodedInstance}`, {
    method: 'POST',
    body: {
      webhook: {
        enabled: true,
        url: webhookUrl,
        webhookByEvents: false,
        webhookBase64: false,
        events,
      },
    },
  });

  if (v2AltRes.ok) return v2AltRes;

  // Fallback for Evolution API v1 or flat v2.0 schemas (top-level fields)
  const v1Res = await evolutionRequest(`/webhook/set/${encodedInstance}`, {
    method: 'POST',
    body: {
      enabled: true,
      url: webhookUrl,
      webhookByEvents: false,
      webhook_by_events: false,
      webhookBase64: false,
      webhook_base64: false,
      events,
    },
  });

  return v1Res.ok ? v1Res : v2Res;
}

/**
 * Sends WhatsApp typing/recording presence indicator via Evolution API v2
 * (/chat/sendPresence/{instanceName}), automatically adapting to the Evolution
 * minor version's accepted payload schema (`flat`, `options`, or explicit JID).
 */
export async function sendEvolutionPresence(
  instanceName: string,
  number: string,
  presence: 'composing' | 'recording' | 'paused' = 'composing',
  delayMs = 3000,
) {
  const formattedNumber = formatWhatsAppNumber(number);
  if (!formattedNumber) {
    return { ok: false, error: 'Número inválido para presença.' };
  }

  const safeDelay = Math.max(500, Math.min(25_000, Math.round(delayMs)));
  const jidNumber = formattedNumber.includes('@')
    ? formattedNumber
    : `${formattedNumber}@s.whatsapp.net`;
  const path = `/chat/sendPresence/${encodeURIComponent(instanceName)}`;

  const payloadByVariant = (variant: EvolutionPresenceVariant) => {
    switch (variant) {
      case 'flat':
        return { number: formattedNumber, delay: safeDelay, presence };
      case 'options':
        return {
          number: formattedNumber,
          options: { delay: safeDelay, presence },
        };
      case 'jid_flat':
        return { number: jidNumber, delay: safeDelay, presence };
      case 'jid_options':
        return {
          number: jidNumber,
          options: { delay: safeDelay, presence },
        };
    }
  };

  const allVariants: EvolutionPresenceVariant[] = [
    'flat',
    'options',
    'jid_flat',
    'jid_options',
  ];
  const preferred = globalThis.__evolutionPresenceVariant;
  const order: EvolutionPresenceVariant[] = preferred
    ? [preferred, ...allVariants.filter((v) => v !== preferred)]
    : allVariants;

  let lastRes: { ok: boolean; data?: unknown; error?: string; status?: number } =
    { ok: false, error: 'Falha ao enviar presença.' };

  for (const variant of order) {
    const res = await evolutionRequest(path, {
      method: 'POST',
      timeoutMs: 4500,
      body: payloadByVariant(variant),
    });
    if (res.ok) {
      globalThis.__evolutionPresenceVariant = variant;
      return res;
    }
    lastRes = res;
    // Only retry alternate schema formats on validation/client errors (400/422)
    if (res.status && res.status !== 400 && res.status !== 422) {
      break;
    }
  }

  console.warn(
    '[evolution-presence] failed:',
    JSON.stringify({
      instanceName,
      presence,
      status: lastRes.status,
      error: lastRes.error,
    }),
  );
  return lastRes;
}

/**
 * Dispatches a WhatsApp text message following Evolution API v2 anti-ban guidelines:
 * 1) Checks opt-out list
 * 2) Enforces randomized anti-burst pacing per instance
 * 3) Emits 'composing' presence ("digitando...") and waits human typing duration
 *    (reusing elapsed thinking time when `alreadyTypingSinceMs` is provided)
 * 4) Sends root-level v2 sendText payload with delay and linkPreview control
 */
export async function sendEvolutionText(
  instanceName: string,
  number: string,
  text: string,
  options?: {
    delayMs?: number;
    bypassOptOut?: boolean;
    alreadyTypingSinceMs?: number;
  },
): Promise<{
  ok: boolean;
  data?: unknown;
  error?: string;
  delayMs: number;
  blockedByOptOut?: boolean;
}> {
  const db = getDeliveryStore();
  const evo = db.store.evolution;
  const formattedNumber = formatWhatsAppNumber(number);

  if (!options?.bypassOptOut && isPhoneOptedOut(evo, number)) {
    return {
      ok: false,
      error: 'Contato solicitou opt-out de mensagens automáticas.',
      delayMs: 0,
      blockedByOptOut: true,
    };
  }

  const typingDelayMs =
    options?.delayMs ?? calculateHumanTypingDelayMs(text, evo);
  const pacingMs = evo.antiBanPacingMs ?? 2200;

  await enforceAntiBanPacing(instanceName, pacingMs);

  let effectiveRemainingMs = typingDelayMs;
  if (typeof options?.alreadyTypingSinceMs === 'number') {
    const elapsedMs = Math.max(0, Date.now() - options.alreadyTypingSinceMs);
    effectiveRemainingMs = Math.max(450, typingDelayMs - elapsedMs);
  }

  if (evo.typingPresenceEnabled !== false && effectiveRemainingMs > 0) {
    await sendEvolutionPresence(
      instanceName,
      formattedNumber,
      'composing',
      effectiveRemainingMs,
    ).catch(() => {});
    await sleep(effectiveRemainingMs);
  }

  // Record fingerprint BEFORE sending so rapid fromMe webhook echoes are never misread as human phone replies
  rememberSystemOutboundMessage({
    instanceName,
    phone: formattedNumber,
    text,
  });

  const payloadDelay =
    evo.typingPresenceEnabled !== false
      ? Math.min(1200, Math.max(400, Math.round(effectiveRemainingMs * 0.35)))
      : 0;

  const res = await evolutionRequest(
    `/message/sendText/${encodeURIComponent(instanceName)}`,
    {
      method: 'POST',
      body: {
        number: formattedNumber,
        text,
        delay: payloadDelay,
        linkPreview: !(evo.disableLinkPreview !== false),
      },
    },
  );

  const sentId = extractSentMessageId(res.data);
  if (sentId) {
    rememberSystemOutboundMessage({
      instanceName,
      phone: formattedNumber,
      text,
      messageId: sentId,
    });
  }

  return {
    ...res,
    delayMs: typingDelayMs,
  };
}

const DATA_IMAGE_RE =
  /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i;

/**
 * Validates and normalizes a daily menu image value.
 * Accepts safe compressed base64 data URLs (JPG/PNG/WebP, max ~2.5 MB encoded)
 * or public http/https URLs (blocking localhost, loopback, and private IP ranges).
 */
export function sanitizeMenuImageInput(raw?: string | null): string {
  const value = (raw ?? '').trim();
  if (!value) return '';

  if (DATA_IMAGE_RE.test(value)) {
    if (value.length > 2_600_000) return '';
    return value;
  }

  if (/^https?:\/\//i.test(value) && value.length <= 1000) {
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return '';
      }
      const host = parsed.hostname.toLowerCase();
      if (
        !host ||
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '0.0.0.0' ||
        host === '::1' ||
        host.startsWith('10.') ||
        host.startsWith('192.168.') ||
        host.startsWith('169.254.') ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
      ) {
        return '';
      }
      return parsed.toString();
    } catch {
      return '';
    }
  }

  return '';
}

/**
 * Sends a WhatsApp image with optional caption via Evolution API v2
 * (/message/sendMedia/{instanceName}), honoring opt-out, anti-ban pacing,
 * and typing presence. Strips data:image/...;base64, prefix as required by Evolution v2.
 */
export async function sendEvolutionImage(
  instanceName: string,
  number: string,
  mediaInput: string,
  caption: string,
  options?: {
    fileName?: string;
    delayMs?: number;
    bypassOptOut?: boolean;
    alreadyTypingSinceMs?: number;
  },
): Promise<{
  ok: boolean;
  data?: unknown;
  error?: string;
  delayMs: number;
  blockedByOptOut?: boolean;
}> {
  const db = getDeliveryStore();
  const evo = db.store.evolution;
  const formattedNumber = formatWhatsAppNumber(number);

  if (!formattedNumber) {
    return { ok: false, error: 'Número inválido para envio de imagem.', delayMs: 0 };
  }

  if (!options?.bypassOptOut && isPhoneOptedOut(evo, number)) {
    return {
      ok: false,
      error: 'Contato solicitou opt-out de mensagens automáticas.',
      delayMs: 0,
      blockedByOptOut: true,
    };
  }

  const sanitizedMedia = sanitizeMenuImageInput(mediaInput);
  if (!sanitizedMedia) {
    return { ok: false, error: 'Imagem do cardápio inválida ou muito grande.', delayMs: 0 };
  }

  let mediaPayload = sanitizedMedia;
  let mimetype = 'image/jpeg';
  const dataMatch = sanitizedMedia.match(DATA_IMAGE_RE);
  if (dataMatch) {
    const rawMime = dataMatch[1].toLowerCase();
    mimetype = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
    mediaPayload = dataMatch[2].replace(/\s+/g, '');
  } else if (/\.png(\?|$)/i.test(sanitizedMedia)) {
    mimetype = 'image/png';
  } else if (/\.webp(\?|$)/i.test(sanitizedMedia)) {
    mimetype = 'image/webp';
  }

  const ext =
    mimetype === 'image/png' ? 'png' : mimetype === 'image/webp' ? 'webp' : 'jpg';
  const fileName = options?.fileName?.trim() || `cardapio.${ext}`;

  const typingDelayMs =
    options?.delayMs ?? calculateHumanTypingDelayMs(caption || 'cardapio', evo);
  const pacingMs = evo.antiBanPacingMs ?? 2200;

  await enforceAntiBanPacing(instanceName, pacingMs);

  let effectiveRemainingMs = typingDelayMs;
  if (typeof options?.alreadyTypingSinceMs === 'number') {
    const elapsedMs = Math.max(0, Date.now() - options.alreadyTypingSinceMs);
    effectiveRemainingMs = Math.max(400, typingDelayMs - elapsedMs);
  }

  if (evo.typingPresenceEnabled !== false && effectiveRemainingMs > 0) {
    await sendEvolutionPresence(
      instanceName,
      formattedNumber,
      'composing',
      effectiveRemainingMs,
    ).catch(() => {});
    await sleep(effectiveRemainingMs);
  }

  rememberSystemOutboundMessage({
    instanceName,
    phone: formattedNumber,
    text: caption.trim(),
  });

  const payloadDelay =
    evo.typingPresenceEnabled !== false
      ? Math.min(1200, Math.max(400, Math.round(effectiveRemainingMs * 0.35)))
      : 0;

  const res = await evolutionRequest(
    `/message/sendMedia/${encodeURIComponent(instanceName)}`,
    {
      method: 'POST',
      timeoutMs: 20000,
      body: {
        number: formattedNumber,
        mediatype: 'image',
        mimetype,
        caption: caption.trim(),
        media: mediaPayload,
        fileName,
        delay: payloadDelay,
      },
    },
  );

  const sentId = extractSentMessageId(res.data);
  if (sentId) {
    rememberSystemOutboundMessage({
      instanceName,
      phone: formattedNumber,
      text: caption.trim(),
      messageId: sentId,
    });
  }

  return {
    ...res,
    delayMs: typingDelayMs,
  };
}
