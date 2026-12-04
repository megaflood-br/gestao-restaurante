import { getDeliveryStore, getRuntimeApiCredentials } from '@/lib/server-store';
import type { EvolutionConfig } from '@/types/delivery';

export interface EvolutionEnvConfig {
  baseUrl: string;
  apiKey: string;
  defaultInstance: string;
  isConfigured: boolean;
}

export interface WebhookTelemetry {
  lastReceivedAt: string | null;
  lastEvent: string | null;
  lastPhone: string | null;
  lastOutcome: string | null;
  totalReceived: number;
}

declare global {
  var __evolutionLastDispatchAt: Record<string, number> | undefined;
  var __evolutionWebhookTelemetry: WebhookTelemetry | undefined;
}

export function getWebhookTelemetry(): WebhookTelemetry {
  if (!globalThis.__evolutionWebhookTelemetry) {
    globalThis.__evolutionWebhookTelemetry = {
      lastReceivedAt: null,
      lastEvent: null,
      lastPhone: null,
      lastOutcome: null,
      totalReceived: 0,
    };
  }
  return globalThis.__evolutionWebhookTelemetry;
}

export function recordWebhookTelemetry(update: {
  event: string;
  phone?: string;
  outcome: string;
}) {
  const t = getWebhookTelemetry();
  t.lastReceivedAt = new Date().toISOString();
  t.lastEvent = update.event;
  if (update.phone) t.lastPhone = update.phone;
  t.lastOutcome = update.outcome;
  t.totalReceived += 1;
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
  const withoutJid = trimmed.replace(/@.*/, '');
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
  options: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown } = {},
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

export interface EvolutionWebhookInfo {
  enabled: boolean;
  url: string;
  byEvents: boolean;
  events: string[];
}

export async function fetchEvolutionWebhook(
  instanceName: string,
): Promise<{ ok: boolean; webhook?: EvolutionWebhookInfo; error?: string }> {
  const res = await evolutionRequest<{
    enabled?: boolean;
    url?: string;
    webhookByEvents?: boolean;
    byEvents?: boolean;
    webhook_by_events?: boolean;
    events?: string[];
    webhook?: {
      enabled?: boolean;
      url?: string;
      byEvents?: boolean;
      webhookByEvents?: boolean;
      events?: string[];
    };
  }>(`/webhook/find/${encodeURIComponent(instanceName)}`, {
    method: 'GET',
  });

  if (!res.ok || !res.data) {
    return { ok: false, error: res.error };
  }

  const raw = res.data.webhook ?? res.data;
  return {
    ok: true,
    webhook: {
      enabled: Boolean(raw.enabled),
      url: typeof raw.url === 'string' ? raw.url : '',
      byEvents: Boolean(
        raw.byEvents ??
          raw.webhookByEvents ??
          (res.data as { webhook_by_events?: boolean }).webhook_by_events,
      ),
      events: Array.isArray(raw.events) ? raw.events : [],
    },
  };
}

/**
 * Registers the webhook on Evolution API v2 (nested `webhook` object),
 * with automatic fallback to Evolution API v1 flat payload if rejected.
 */
export async function setEvolutionWebhook(
  instanceName: string,
  webhookUrl: string,
) {
  const events = ['QRCODE_UPDATED', 'MESSAGES_UPSERT', 'CONNECTION_UPDATE'];
  const encodedInstance = encodeURIComponent(instanceName);

  // Evolution API v2 format (required since v2.0+)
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

  // Fallback for Evolution API v1 or alternate v2.0 schemas (top-level fields)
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
 * (/chat/sendPresence/{instanceName}) before message dispatch.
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

  return evolutionRequest(
    `/chat/sendPresence/${encodeURIComponent(instanceName)}`,
    {
      method: 'POST',
      body: {
        number: formattedNumber,
        delay: delayMs,
        presence,
      },
    },
  );
}

/**
 * Dispatches a WhatsApp text message following Evolution API v2 anti-ban guidelines:
 * 1) Checks opt-out list
 * 2) Enforces randomized anti-burst pacing per instance
 * 3) Emits 'composing' presence ("digitando...") and waits human typing duration
 * 4) Sends root-level v2 sendText payload with delay and linkPreview control
 */
export async function sendEvolutionText(
  instanceName: string,
  number: string,
  text: string,
  options?: {
    delayMs?: number;
    bypassOptOut?: boolean;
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

  if (evo.typingPresenceEnabled !== false) {
    await sendEvolutionPresence(
      instanceName,
      formattedNumber,
      'composing',
      typingDelayMs,
    ).catch(() => {});
    await sleep(typingDelayMs);
  }

  const res = await evolutionRequest(
    `/message/sendText/${encodeURIComponent(instanceName)}`,
    {
      method: 'POST',
      body: {
        number: formattedNumber,
        text,
        delay: Math.min(1200, Math.round(typingDelayMs * 0.25)),
        linkPreview: !(evo.disableLinkPreview !== false),
      },
    },
  );

  return {
    ...res,
    delayMs: typingDelayMs,
  };
}
