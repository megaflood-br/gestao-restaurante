import { findCustomerByPhone, normalizePhoneDigits } from '@/lib/crm-engine';
import {
  fetchEvolutionConnectionState,
  fetchEvolutionWebhook,
  getEvolutionEnvConfig,
  isPhoneOptedOut,
  sendEvolutionText,
  setEvolutionWebhook,
} from '@/lib/evolution-client';
import { broadcastOrderEvent } from '@/lib/realtime-bus';
import { getSaasStore } from '@/lib/saas-store';
import { getDeliveryStore, persistDeliveryStore } from '@/lib/server-store';
import {
  DEFAULT_STORE_TIMEZONE,
  getCurrentTimeInTimezone,
  scheduleToParsed,
} from '@/lib/store-hours';
import {
  DEFAULT_TENANT_SLUG,
  getCurrentTenantSlug,
  normalizeTenantSlug,
  runWithTenant,
} from '@/lib/tenant-context';
import type {
  DeliveryStoreState,
  EvolutionConfig,
  PostClosingReviewConfig,
  StoreSettings,
  WhatsappLog,
} from '@/types/delivery';

export const DEFAULT_REVIEW_MESSAGE_WITH_GOOGLE =
  'Oi, {cliente}! Tudo bem? Obrigado pelo seu pedido hoje na *{loja}*! Como estava tudo por aí? Sua opinião ajuda muito a gente a melhorar.\n\nSe ainda não avaliou a gente no Google, leva menos de 1 minutinho por aqui: {link_google}\n\nSe já avaliou antes, é só nos contar por aqui mesmo o que achou!';

export const DEFAULT_REVIEW_MESSAGE_WITHOUT_GOOGLE =
  'Oi, {cliente}! Tudo bem? Obrigado pelo seu pedido hoje na *{loja}*! Como estava tudo por aí? Conta pra gente por aqui o que achou do seu pedido — adoramos ouvir seu feedback!';

export function sanitizeGoogleReviewUrl(raw?: string | null): string {
  const value = (raw ?? '').trim().slice(0, 400);
  if (!value) return '';
  if (!/^https?:\/\//i.test(value)) return '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    if (!parsed.hostname || /^(localhost|127\.0\.0\.1|0\.0\.0\.0)$/i.test(parsed.hostname)) {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

export function getResolvedPostClosingReviewConfig(
  evolution?: EvolutionConfig,
): PostClosingReviewConfig {
  const cfg = evolution?.postClosingReview;
  const delay =
    typeof cfg?.delayMinutesAfterClosing === 'number' &&
    Number.isFinite(cfg.delayMinutesAfterClosing)
      ? Math.max(5, Math.min(240, Math.round(cfg.delayMinutesAfterClosing)))
      : 30;
  return {
    enabled: Boolean(cfg?.enabled),
    delayMinutesAfterClosing: delay,
    googleReviewUrl: sanitizeGoogleReviewUrl(cfg?.googleReviewUrl),
    messageWithGoogleLink:
      cfg?.messageWithGoogleLink?.trim() || DEFAULT_REVIEW_MESSAGE_WITH_GOOGLE,
    messageWithoutGoogleLink:
      cfg?.messageWithoutGoogleLink?.trim() ||
      DEFAULT_REVIEW_MESSAGE_WITHOUT_GOOGLE,
    lastDispatchedDate: cfg?.lastDispatchedDate,
    lastDispatchedAt: cfg?.lastDispatchedAt,
    lastDispatchedCount: cfg?.lastDispatchedCount,
    lastRunSummary: cfg?.lastRunSummary,
  };
}

export function getStoreDateKey(
  date: Date = new Date(),
  timeZone: string = DEFAULT_STORE_TIMEZONE,
): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    if (year && month && day) {
      return `${year}-${month}-${day}`;
    }
  } catch {
    // Fallback to local date below
  }
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatMinutesAsClock(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const hh = String(Math.floor(normalized / 60)).padStart(2, '0');
  const mm = String(normalized % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export interface PostClosingScheduleWindow {
  targetDateKey: string;
  scheduledToday: boolean;
  closingTimeLabel: string | null;
  triggerTimeLabel: string | null;
  currentTimeLabel: string;
  isDueNow: boolean;
}

export function getPostClosingScheduleWindow(
  store: StoreSettings,
  delayMinutes = 30,
  now: Date = new Date(),
): PostClosingScheduleWindow {
  const tz = store.timezone || DEFAULT_STORE_TIMEZONE;
  const { dayIndex, minutesOfDay, formattedTime } = getCurrentTimeInTimezone(
    now,
    tz,
  );
  const todayKey = getStoreDateKey(now, tz);
  const parsed = scheduleToParsed(store.openingSchedule, store.openingHours);

  if (!parsed || parsed.is24Hours || parsed.shifts.length === 0) {
    return {
      targetDateKey: todayKey,
      scheduledToday: false,
      closingTimeLabel: null,
      triggerTimeLabel: null,
      currentTimeLabel: formattedTime,
      isDueNow: false,
    };
  }

  // Check overnight closing or midnight-overflow trigger from previous business day
  // (e.g., 18:00 às 02:00, or 18:00 às 23:45 + 30 min = 00:15 next day)
  const prevDayIndex = (dayIndex + 6) % 7;
  const overnightShifts = parsed.shifts.filter((s) => s.closeMin < s.openMin);
  const sameDayShiftsAll = parsed.shifts.filter((s) => s.closeMin > s.openMin);
  if (parsed.days.includes(prevDayIndex)) {
    if (overnightShifts.length > 0) {
      const latestOvernightClose = Math.max(
        ...overnightShifts.map((s) => s.closeMin),
      );
      const triggerMin = latestOvernightClose + delayMinutes;
      if (minutesOfDay >= triggerMin && minutesOfDay <= triggerMin + 180) {
        const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        return {
          targetDateKey: getStoreDateKey(yesterday, tz),
          scheduledToday: true,
          closingTimeLabel: formatMinutesAsClock(latestOvernightClose),
          triggerTimeLabel: formatMinutesAsClock(triggerMin),
          currentTimeLabel: formattedTime,
          isDueNow: true,
        };
      }
    } else if (sameDayShiftsAll.length > 0) {
      const prevFinalCloseMin = Math.max(
        ...sameDayShiftsAll.map((s) => s.closeMin),
      );
      const prevTriggerMin = prevFinalCloseMin + delayMinutes;
      if (prevTriggerMin >= 1440) {
        const overflowTriggerMin = prevTriggerMin - 1440;
        if (
          minutesOfDay >= overflowTriggerMin &&
          minutesOfDay <= overflowTriggerMin + 180
        ) {
          const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
          return {
            targetDateKey: getStoreDateKey(yesterday, tz),
            scheduledToday: true,
            closingTimeLabel: formatMinutesAsClock(prevFinalCloseMin),
            triggerTimeLabel: formatMinutesAsClock(prevTriggerMin),
            currentTimeLabel: formattedTime,
            isDueNow: true,
          };
        }
      }
    }
  }

  if (!parsed.days.includes(dayIndex)) {
    return {
      targetDateKey: todayKey,
      scheduledToday: false,
      closingTimeLabel: null,
      triggerTimeLabel: null,
      currentTimeLabel: formattedTime,
      isDueNow: false,
    };
  }

  // Standard daytime/evening shifts closing on the same day
  const sameDayShifts = parsed.shifts.filter((s) => s.closeMin > s.openMin);
  if (sameDayShifts.length > 0) {
    const finalCloseMin = Math.max(...sameDayShifts.map((s) => s.closeMin));
    const triggerMin = finalCloseMin + delayMinutes;
    // Handle case where closing is e.g. 23:45 + 30 min = 00:15 next day
    if (triggerMin >= 1440) {
      return {
        targetDateKey: todayKey,
        scheduledToday: true,
        closingTimeLabel: formatMinutesAsClock(finalCloseMin),
        triggerTimeLabel: formatMinutesAsClock(triggerMin),
        currentTimeLabel: formattedTime,
        isDueNow: false,
      };
    }
    const isDueNow =
      minutesOfDay >= triggerMin && minutesOfDay <= triggerMin + 180;
    return {
      targetDateKey: todayKey,
      scheduledToday: true,
      closingTimeLabel: formatMinutesAsClock(finalCloseMin),
      triggerTimeLabel: formatMinutesAsClock(triggerMin),
      currentTimeLabel: formattedTime,
      isDueNow,
    };
  }

  // Only overnight shifts today (closes early tomorrow morning)
  const latestOvernightClose = Math.max(
    ...overnightShifts.map((s) => s.closeMin),
  );
  return {
    targetDateKey: todayKey,
    scheduledToday: true,
    closingTimeLabel: formatMinutesAsClock(latestOvernightClose),
    triggerTimeLabel: formatMinutesAsClock(latestOvernightClose + delayMinutes),
    currentTimeLabel: formattedTime,
    isDueNow: false,
  };
}

export interface DailyReviewRecipient {
  phone: string;
  customerId?: string;
  customerName: string;
  orderCount: number;
  lastOrderNumber: number;
  alreadyReviewedOnGoogle: boolean;
  willIncludeGoogleLink: boolean;
}

export function getEligibleDailyReviewRecipients(
  db: DeliveryStoreState,
  targetDateKey?: string,
  ignoreAlreadySentToday = false,
): {
  dateKey: string;
  recipients: DailyReviewRecipient[];
  alreadySentCount: number;
} {
  const tz = db.store.timezone || DEFAULT_STORE_TIMEZONE;
  const dateKey = targetDateKey || getStoreDateKey(new Date(), tz);
  const config = getResolvedPostClosingReviewConfig(db.store.evolution);
  const hasGoogleLink = Boolean(config.googleReviewUrl);

  const alreadySentSuffixes = new Set<string>();
  if (!ignoreAlreadySentToday) {
    for (const log of db.whatsappLogs) {
      if (
        log.direction === 'outbound' &&
        log.event === 'POST_CLOSING_REVIEW' &&
        log.status !== 'erro' &&
        getStoreDateKey(new Date(log.timestamp), tz) === dateKey
      ) {
        const digits = normalizePhoneDigits(log.phone);
        if (digits.length >= 8) alreadySentSuffixes.add(digits.slice(-8));
      }
    }
  }

  const byPhoneSuffix = new Map<
    string,
    {
      phone: string;
      customerName: string;
      orderCount: number;
      lastOrderNumber: number;
    }
  >();

  for (const order of db.orders) {
    if (order.status === 'cancelado') continue;
    const orderDateKey = getStoreDateKey(new Date(order.createdAt), tz);
    if (orderDateKey !== dateKey) continue;
    const digits = normalizePhoneDigits(order.customerPhone);
    if (digits.length < 8) continue;
    if (isPhoneOptedOut(db.store.evolution, digits)) continue;

    const suffix = digits.slice(-8);
    const existing = byPhoneSuffix.get(suffix);
    if (existing) {
      existing.orderCount += 1;
      existing.lastOrderNumber = Math.max(
        existing.lastOrderNumber,
        order.orderNumber,
      );
    } else {
      byPhoneSuffix.set(suffix, {
        phone: digits,
        customerName: order.customerName?.trim() || 'Cliente',
        orderCount: 1,
        lastOrderNumber: order.orderNumber,
      });
    }
  }

  const recipients: DailyReviewRecipient[] = [];
  let alreadySentCount = 0;

  for (const [suffix, entry] of byPhoneSuffix.entries()) {
    const crmCustomer = findCustomerByPhone(db.customers, entry.phone);
    const sentViaCrm =
      !ignoreAlreadySentToday && crmCustomer?.lastReviewInviteDate === dateKey;
    if (alreadySentSuffixes.has(suffix) || sentViaCrm) {
      alreadySentCount += 1;
      continue;
    }
    const alreadyReviewedOnGoogle = Boolean(crmCustomer?.googleReviewed);
    recipients.push({
      phone: entry.phone,
      customerId: crmCustomer?.id,
      customerName: crmCustomer?.name || entry.customerName,
      orderCount: entry.orderCount,
      lastOrderNumber: entry.lastOrderNumber,
      alreadyReviewedOnGoogle,
      willIncludeGoogleLink: hasGoogleLink && !alreadyReviewedOnGoogle,
    });
  }

  return { dateKey, recipients, alreadySentCount };
}

export function buildPostClosingReviewMessage(params: {
  storeName: string;
  config: PostClosingReviewConfig;
  customerName: string;
  alreadyReviewedOnGoogle: boolean;
}): string {
  const { storeName, config, customerName, alreadyReviewedOnGoogle } = params;
  const firstName = customerName.trim().split(/\s+/)[0] || 'Cliente';
  const safeGoogleUrl = sanitizeGoogleReviewUrl(config.googleReviewUrl);
  const includeGoogle = !alreadyReviewedOnGoogle && Boolean(safeGoogleUrl);

  const template = includeGoogle
    ? config.messageWithGoogleLink || DEFAULT_REVIEW_MESSAGE_WITH_GOOGLE
    : config.messageWithoutGoogleLink || DEFAULT_REVIEW_MESSAGE_WITHOUT_GOOGLE;

  let rendered = template
    .replaceAll('{cliente}', firstName)
    .replaceAll('{loja}', storeName)
    .replaceAll('{link_google}', safeGoogleUrl);

  if (includeGoogle && safeGoogleUrl && !rendered.includes(safeGoogleUrl)) {
    rendered = `${rendered.trim()}\n\nAvalie a gente no Google: ${safeGoogleUrl}`;
  }

  return rendered.trim();
}

export function getPostClosingReviewStatusSnapshot(db: DeliveryStoreState) {
  const config = getResolvedPostClosingReviewConfig(db.store.evolution);
  const windowInfo = getPostClosingScheduleWindow(
    db.store,
    config.delayMinutesAfterClosing,
  );
  const { dateKey, recipients, alreadySentCount } =
    getEligibleDailyReviewRecipients(db, windowInfo.targetDateKey);
  return {
    config,
    window: windowInfo,
    dateKey,
    eligibleTodayCount: recipients.length,
    withGoogleLinkCount: recipients.filter((r) => r.willIncludeGoogleLink)
      .length,
    withoutGoogleLinkCount: recipients.filter((r) => !r.willIncludeGoogleLink)
      .length,
    alreadySentTodayCount: alreadySentCount,
  };
}

declare global {
  var __postClosingReviewRunningTenants: Set<string> | undefined;
  var __postClosingReviewInterval: ReturnType<typeof setInterval> | undefined;
  var __evolutionWebhookHealthTickCount: number | undefined;
}

function getRunningReviewTenants(): Set<string> {
  if (!globalThis.__postClosingReviewRunningTenants) {
    globalThis.__postClosingReviewRunningTenants = new Set();
  }
  return globalThis.__postClosingReviewRunningTenants;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPublicWebhookUrl(url?: string | null): boolean {
  const value = (url ?? '').trim();
  if (!/^https?:\/\//i.test(value)) return false;
  if (/^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(value)) {
    return false;
  }
  return value.includes('/api/evolution/webhook');
}

export interface RunPostClosingReviewResult {
  ok: boolean;
  dateKey: string;
  sentCount: number;
  simulatedCount: number;
  errorCount: number;
  skippedCount: number;
  summary: string;
  logs: WhatsappLog[];
}

export async function runPostClosingReviewCampaign(options?: {
  mode?: 'scheduled' | 'manual';
  targetDateKey?: string;
}): Promise<RunPostClosingReviewResult> {
  const mode = options?.mode ?? 'manual';
  const tenantSlug = getCurrentTenantSlug();
  const runningTenants = getRunningReviewTenants();
  if (runningTenants.has(tenantSlug)) {
    return {
      ok: false,
      dateKey: options?.targetDateKey ?? getStoreDateKey(),
      sentCount: 0,
      simulatedCount: 0,
      errorCount: 0,
      skippedCount: 0,
      summary: 'Disparo de avaliações já está em andamento.',
      logs: [],
    };
  }

  runningTenants.add(tenantSlug);
  try {
    const db = getDeliveryStore();
    const config = getResolvedPostClosingReviewConfig(db.store.evolution);
    const windowInfo = getPostClosingScheduleWindow(
      db.store,
      config.delayMinutesAfterClosing,
    );
    const targetDateKey = options?.targetDateKey || windowInfo.targetDateKey;

    const { dateKey, recipients, alreadySentCount } =
      getEligibleDailyReviewRecipients(db, targetDateKey);

    if (recipients.length === 0) {
      const nowIso = new Date().toISOString();
      const summary =
        alreadySentCount > 0
          ? `Todos os ${alreadySentCount} clientes de ${dateKey} já receberam pedido de avaliação.`
          : `Nenhum pedido elegível encontrado em ${dateKey}.`;
      db.store.evolution.postClosingReview = {
        ...config,
        ...(mode === 'scheduled' ? { lastDispatchedDate: dateKey } : {}),
        lastDispatchedAt: nowIso,
        lastDispatchedCount: 0,
        lastRunSummary: summary,
      };
      persistDeliveryStore();
      return {
        ok: true,
        dateKey,
        sentCount: 0,
        simulatedCount: 0,
        errorCount: 0,
        skippedCount: alreadySentCount,
        summary,
        logs: [],
      };
    }

    const env = getEvolutionEnvConfig();
    const instanceName = db.store.evolution.instanceName?.trim() || '';
    let isLiveSend =
      env.isConfigured &&
      Boolean(instanceName) &&
      db.store.evolution.connectionStatus === 'conectado';

    // If Evolution API is configured but local connectionStatus drifted, verify live state before skipping
    if (!isLiveSend && env.isConfigured && instanceName) {
      const liveCheck = await fetchEvolutionConnectionState(instanceName).catch(
        () => ({ ok: false, data: undefined }),
      );
      const liveState = (
        liveCheck.data?.instance?.state ||
        liveCheck.data?.state ||
        ''
      ).toLowerCase();
      if (liveCheck.ok && liveState === 'open') {
        db.store.evolution.connectionStatus = 'conectado';
        db.store.evolution.lastSyncAt = new Date().toISOString();
        persistDeliveryStore();
        isLiveSend = true;
      }
    }

    // Never burn lastDispatchedDate with simulated logs on an automated scheduled run when WhatsApp is offline
    if (mode === 'scheduled' && !isLiveSend) {
      const summary =
        'Aguardando conexão ativa do WhatsApp (Evolution API) para enviar avaliações pós-fechamento.';
      db.store.evolution.postClosingReview = {
        ...config,
        lastRunSummary: summary,
      };
      persistDeliveryStore();
      return {
        ok: false,
        dateKey,
        sentCount: 0,
        simulatedCount: 0,
        errorCount: 0,
        skippedCount: alreadySentCount,
        summary,
        logs: [],
      };
    }

    let sentCount = 0;
    let simulatedCount = 0;
    let errorCount = 0;
    const createdLogs: WhatsappLog[] = [];

    for (let idx = 0; idx < recipients.length; idx++) {
      const recipient = recipients[idx];
      const message = buildPostClosingReviewMessage({
        storeName: db.store.name,
        config,
        customerName: recipient.customerName,
        alreadyReviewedOnGoogle: recipient.alreadyReviewedOnGoogle,
      });

      // Safe anti-ban pause between customers when dispatching to multiple live numbers
      if (idx > 0 && isLiveSend) {
        const jitterMs = 2500 + Math.floor(Math.random() * 2000);
        await waitMs(jitterMs);
      }

      let status: WhatsappLog['status'] = 'simulada';
      if (isLiveSend) {
        const res = await sendEvolutionText(
          instanceName,
          recipient.phone,
          message,
          { delayMs: 1400 },
        );
        status = res.ok ? 'enviada' : 'erro';
      }

      if (status === 'enviada') sentCount += 1;
      else if (status === 'simulada') simulatedCount += 1;
      else errorCount += 1;

      const sentAt = new Date().toISOString();
      const log: WhatsappLog = {
        id: `wlog-rev-${Date.now()}-${idx + 1}`,
        direction: 'outbound',
        phone: recipient.phone,
        customerName: recipient.customerName,
        message,
        event: 'POST_CLOSING_REVIEW',
        status,
        engine: 'template',
        orderNumber: recipient.lastOrderNumber,
        timestamp: sentAt,
      };
      createdLogs.push(log);
      db.whatsappLogs = [log, ...db.whatsappLogs];

      // Mark invite date on CRM customer so this customer won't be messaged twice today
      if (status !== 'erro') {
        const crm = findCustomerByPhone(db.customers, recipient.phone);
        if (crm) {
          crm.lastReviewInviteDate = dateKey;
          crm.updatedAt = sentAt;
        }
      }
      persistDeliveryStore();
    }

    const nowIso = new Date().toISOString();
    const totalDelivered = sentCount + simulatedCount;
    const summary = isLiveSend
      ? `Avaliação enviada para ${sentCount} cliente(s)${errorCount > 0 ? ` (${errorCount} erro(s))` : ''}.`
      : `Simulado para ${simulatedCount} cliente(s) (conecte o WhatsApp para envio real).`;

    db.store.evolution.postClosingReview = {
      ...config,
      // Only mark the date as fully dispatched if at least one live message went out (or manual mode)
      ...(isLiveSend && sentCount > 0
        ? { lastDispatchedDate: dateKey }
        : mode === 'manual'
          ? { lastDispatchedDate: dateKey }
          : {}),
      lastDispatchedAt: nowIso,
      lastDispatchedCount: totalDelivered,
      lastRunSummary: summary,
    };
    persistDeliveryStore();

    if (createdLogs.length > 0) {
      broadcastOrderEvent({
        id: `evt-wa-rev-${Date.now()}`,
        type: 'whatsapp:message',
        timestamp: nowIso,
        whatsappLogs: createdLogs,
        evolution: db.store.evolution,
      });
    }

    return {
      ok: true,
      dateKey,
      sentCount,
      simulatedCount,
      errorCount,
      skippedCount: alreadySentCount,
      summary,
      logs: createdLogs,
    };
  } finally {
    runningTenants.delete(tenantSlug);
  }
}

function getAllActiveTenantSlugs(): string[] {
  const saas = getSaasStore();
  const slugs = new Set<string>([DEFAULT_TENANT_SLUG]);
  for (const tenant of saas.tenants) {
    if (tenant.status === 'canceled' || tenant.status === 'suspended') continue;
    slugs.add(normalizeTenantSlug(tenant.slug));
  }
  return Array.from(slugs);
}

async function selfHealTenantWebhookIfNeeded(tenantSlug: string): Promise<void> {
  const db = getDeliveryStore();
  const env = getEvolutionEnvConfig();
  const instanceName = db.store.evolution.instanceName?.trim() || '';
  const savedWebhookUrl = db.store.evolution.webhookUrl?.trim() || '';
  if (!env.isConfigured || !instanceName || !isPublicWebhookUrl(savedWebhookUrl)) {
    return;
  }

  const stateRes = await fetchEvolutionConnectionState(instanceName).catch(
    () => ({ ok: false, data: undefined }),
  );
  const liveState = (
    stateRes.data?.instance?.state ||
    stateRes.data?.state ||
    ''
  ).toLowerCase();
  if (!stateRes.ok || liveState !== 'open') return;

  if (db.store.evolution.connectionStatus !== 'conectado') {
    db.store.evolution.connectionStatus = 'conectado';
    db.store.evolution.lastSyncAt = new Date().toISOString();
    persistDeliveryStore();
  }

  const whRes = await fetchEvolutionWebhook(instanceName).catch(() => ({
    ok: false,
    webhook: undefined,
  }));
  const wh = whRes.ok ? whRes.webhook : undefined;
  const hasMessagesUpsert = Boolean(
    wh?.enabled &&
      Array.isArray(wh.events) &&
      wh.events.some(
        (ev) => ev.toUpperCase().replace(/[.-]/g, '_') === 'MESSAGES_UPSERT',
      ),
  );
  const urlMatches = Boolean(
    wh?.url && wh.url.replace(/\/+$/, '').includes('/api/evolution/webhook'),
  );

  if (!hasMessagesUpsert || !urlMatches) {
    const restoreRes = await setEvolutionWebhook(instanceName, savedWebhookUrl);
    if (restoreRes.ok) {
      console.info(
        '[evolution-self-heal]',
        JSON.stringify({
          tenant: tenantSlug,
          instance: instanceName,
          restoredWebhookUrl: savedWebhookUrl,
        }),
      );
    }
  }
}

async function tickPostClosingReviewScheduler(): Promise<void> {
  const tickCount = (globalThis.__evolutionWebhookHealthTickCount ?? 0) + 1;
  globalThis.__evolutionWebhookHealthTickCount = tickCount;
  const shouldRunWebhookHealthCheck = tickCount % 5 === 1;

  const tenantSlugs = getAllActiveTenantSlugs();
  for (const tenantSlug of tenantSlugs) {
    await runWithTenant(tenantSlug, async () => {
      try {
        if (shouldRunWebhookHealthCheck) {
          await selfHealTenantWebhookIfNeeded(tenantSlug);
        }

        const db = getDeliveryStore();
        const config = getResolvedPostClosingReviewConfig(db.store.evolution);
        if (!config.enabled) return;

        const windowInfo = getPostClosingScheduleWindow(
          db.store,
          config.delayMinutesAfterClosing,
        );
        if (!windowInfo.isDueNow) return;
        if (config.lastDispatchedDate === windowInfo.targetDateKey) return;

        const result = await runPostClosingReviewCampaign({
          mode: 'scheduled',
          targetDateKey: windowInfo.targetDateKey,
        });
        console.info(
          '[post-closing-review]',
          JSON.stringify({
            tenant: tenantSlug,
            dateKey: result.dateKey,
            sent: result.sentCount,
            simulated: result.simulatedCount,
            errors: result.errorCount,
            summary: result.summary,
          }),
        );
      } catch (err) {
        console.error(
          '[post-closing-review] scheduler error:',
          tenantSlug,
          err instanceof Error ? err.message : String(err),
        );
      }
    });
  }
}

export function ensurePostClosingReviewSchedulerStarted(): void {
  if (globalThis.__postClosingReviewInterval) return;

  // Run an initial check shortly after boot so restarts right after closing still dispatch promptly
  const bootTimer = setTimeout(() => {
    void tickPostClosingReviewScheduler();
  }, 10_000);
  if (typeof bootTimer.unref === 'function') {
    bootTimer.unref();
  }

  const interval = setInterval(() => {
    void tickPostClosingReviewScheduler();
  }, 60_000);
  if (typeof interval.unref === 'function') {
    interval.unref();
  }
  globalThis.__postClosingReviewInterval = interval;
}
