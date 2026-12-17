import { NextRequest, NextResponse } from 'next/server';
import {
  getDeliveryStore,
  getGoogleMapsApiKey,
  getRuntimeApiCredentials,
  maskSecret,
  persistDeliveryStore,
  updateRuntimeApiCredentials,
} from '@/lib/server-store';
import { DEFAULT_TENANT_SLUG, getCurrentTenantSlug } from '@/lib/tenant-context';
import { withTenantHandler } from '@/lib/tenant-request';
import {
  connectEvolutionInstance,
  createEvolutionInstance,
  fetchEvolutionConnectionState,
  fetchEvolutionWebhook,
  getEvolutionEnvConfig,
  getWebhookTelemetry,
  isPhoneOptedOut,
  logoutEvolutionInstance,
  sanitizeMenuImageInput,
  sendEvolutionText,
  setEvolutionWebhook,
  type EvolutionWebhookInfo,
} from '@/lib/evolution-client';
import { formatCurrencyBRL } from '@/lib/formatters';
import {
  clearHumanPhonePause,
  clearWhatsappBotOrderDraft,
  getOpenAiRuntimeConfig,
  resolvePublicMenuUrl,
  resolvePublicOriginFromHeaders,
  sanitizePublicOrigin,
} from '@/lib/whatsapp-bot';
import { cancelPendingOrderAutoFinalize } from '@/lib/pending-order-timer';
import { broadcastOrderEvent } from '@/lib/realtime-bus';
import { authenticateRequest, getRolePolicy } from '@/lib/auth-server';
import {
  ensurePostClosingReviewSchedulerStarted,
  getPostClosingReviewStatusSnapshot,
  getResolvedPostClosingReviewConfig,
  runPostClosingReviewCampaign,
  sanitizeGoogleReviewUrl,
} from '@/lib/review-campaign';
import type {
  BotTone,
  DailyMenuDispatchConfig,
  EvolutionTemplates,
  PostClosingReviewConfig,
} from '@/types/delivery';

function isLocalhostUrl(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(
    url.trim(),
  );
}

function resolvePublicAppOrigin(request: NextRequest): string {
  const fromHeaders = resolvePublicOriginFromHeaders(request.headers);
  if (fromHeaders) {
    return fromHeaders;
  }

  const envUrl =
    sanitizePublicOrigin(process.env.APP_URL) ||
    sanitizePublicOrigin(process.env.NEXT_PUBLIC_APP_URL);
  if (envUrl) {
    return envUrl;
  }

  return (request.nextUrl.origin || 'http://localhost:3000').replace(/\/+$/, '');
}

function resolveFullWebhookUrl(
  request: NextRequest,
  explicitWebhookUrl?: string,
  allowExplicitLocal = false,
): string {
  const trimmed = (explicitWebhookUrl ?? '').trim();
  if (
    /^https?:\/\//i.test(trimmed) &&
    (allowExplicitLocal || !isLocalhostUrl(trimmed))
  ) {
    return trimmed.replace(/\/+$/, '');
  }
  const origin = resolvePublicAppOrigin(request);
  const tenantSlug = getCurrentTenantSlug();
  const tenantQuery =
    tenantSlug && tenantSlug !== DEFAULT_TENANT_SLUG
      ? `?tenant=${encodeURIComponent(tenantSlug)}`
      : '';
  return `${origin}/api/evolution/webhook${tenantQuery}`;
}

function buildEnvStatusPayload() {
  const env = getEvolutionEnvConfig();
  const openAi = getOpenAiRuntimeConfig();
  const raw = getRuntimeApiCredentials();
  const mapsKey = getGoogleMapsApiKey();
  return {
    evolutionConfigured: env.isConfigured,
    evolutionApiUrl: raw.evolutionApiUrl,
    evolutionKeyPreview: maskSecret(raw.evolutionApiKey),
    openAiConfigured: openAi.isConfigured,
    openAiModel: openAi.model,
    openAiKeyPreview: maskSecret(raw.openAiApiKey),
    googleMapsConfigured: Boolean(mapsKey),
    googleMapsKeyPreview: maskSecret(mapsKey),
    defaultInstance: env.defaultInstance,
  };
}

function evaluateWebhookMatch(
  remoteWebhook: EvolutionWebhookInfo | null,
  expectedWebhookUrl: string,
): { hasMessagesUpsert: boolean; webhookMatchesApp: boolean } {
  const normalizedRemoteUrl = (remoteWebhook?.url || '').replace(/\/+$/, '');
  const normalizedExpectedUrl = expectedWebhookUrl.replace(/\/+$/, '');
  const hasMessagesUpsert = Boolean(
    remoteWebhook &&
      Array.isArray(remoteWebhook.events) &&
      remoteWebhook.events.some(
        (ev) => ev.toUpperCase().replace(/[.-]/g, '_') === 'MESSAGES_UPSERT',
      ),
  );
  const urlPointsToEndpoint = Boolean(
    normalizedRemoteUrl &&
      (normalizedRemoteUrl === normalizedExpectedUrl ||
        normalizedRemoteUrl.endsWith('/api/evolution/webhook') ||
        normalizedRemoteUrl.includes('/api/evolution/webhook?tenant=')),
  );
  const webhookMatchesApp = Boolean(
    remoteWebhook?.enabled && urlPointsToEndpoint && hasMessagesUpsert,
  );
  return { hasMessagesUpsert, webhookMatchesApp };
}

async function handleGET(request: NextRequest) {
  const { user } = authenticateRequest(request);
  if (!user) {
    return NextResponse.json(
      { ok: false, error: 'Sessão expirada. Faça login novamente.' },
      { status: 401 },
    );
  }
  const allowedModules = getRolePolicy(user.role).allowedModules;
  if (
    !allowedModules.includes('atendimento') &&
    !allowedModules.includes('configuracoes')
  ) {
    return NextResponse.json(
      { ok: false, error: 'Sem permissão para consultar o WhatsApp.' },
      { status: 403 },
    );
  }

  ensurePostClosingReviewSchedulerStarted();
  const db = getDeliveryStore();
  const env = getEvolutionEnvConfig();
  const expectedWebhookUrl = resolveFullWebhookUrl(request);

  let remoteWebhook: EvolutionWebhookInfo | null = null;
  let webhookCheckError: string | null = null;

  if (env.isConfigured && db.store.evolution.instanceName?.trim()) {
    const inst = db.store.evolution.instanceName.trim();
    const [stateResult, webhookResult] = await Promise.allSettled([
      fetchEvolutionConnectionState(inst),
      fetchEvolutionWebhook(inst),
    ]);

    if (stateResult.status === 'fulfilled') {
      if (stateResult.value.ok) {
        const liveState = (
          stateResult.value.data?.instance?.state ||
          stateResult.value.data?.state ||
          ''
        ).toLowerCase();
        if (
          liveState === 'open' &&
          db.store.evolution.connectionStatus !== 'conectado'
        ) {
          db.store.evolution.connectionStatus = 'conectado';
          db.store.evolution.lastSyncAt = new Date().toISOString();
          persistDeliveryStore();
        } else if (
          (liveState === 'close' ||
            liveState === 'closed' ||
            liveState === 'disconnected') &&
          db.store.evolution.connectionStatus !== 'desconectado'
        ) {
          db.store.evolution.connectionStatus = 'desconectado';
          db.store.evolution.lastSyncAt = new Date().toISOString();
          persistDeliveryStore();
        } else if (
          liveState === 'connecting' &&
          db.store.evolution.connectionStatus === 'conectado'
        ) {
          db.store.evolution.connectionStatus = 'aguardando_qr';
          db.store.evolution.lastSyncAt = new Date().toISOString();
          persistDeliveryStore();
        }
      } else if (
        stateResult.value.status === 404 &&
        db.store.evolution.connectionStatus !== 'desconectado'
      ) {
        db.store.evolution.connectionStatus = 'desconectado';
        db.store.evolution.lastSyncAt = new Date().toISOString();
        persistDeliveryStore();
      }
    }

    if (webhookResult.status === 'fulfilled') {
      if (webhookResult.value.ok && webhookResult.value.webhook) {
        remoteWebhook = webhookResult.value.webhook;
      } else if (webhookResult.value.error) {
        webhookCheckError = webhookResult.value.error;
      }
    }
  }

  // Persist public webhook URL when discovered so background self-healing can restore dropped webhooks
  if (
    !isLocalhostUrl(expectedWebhookUrl) &&
    (!db.store.evolution.webhookUrl ||
      isLocalhostUrl(db.store.evolution.webhookUrl))
  ) {
    db.store.evolution.webhookUrl = expectedWebhookUrl;
    persistDeliveryStore();
  }

  let { hasMessagesUpsert, webhookMatchesApp } = evaluateWebhookMatch(
    remoteWebhook,
    expectedWebhookUrl,
  );

  // Self-heal webhook if instance is connected on Evolution API but webhook was dropped/mismatched
  if (
    env.isConfigured &&
    db.store.evolution.instanceName?.trim() &&
    db.store.evolution.connectionStatus === 'conectado' &&
    !webhookMatchesApp &&
    !isLocalhostUrl(expectedWebhookUrl)
  ) {
    const inst = db.store.evolution.instanceName.trim();
    const healRes = await setEvolutionWebhook(inst, expectedWebhookUrl);
    if (healRes.ok) {
      db.store.evolution.webhookUrl = expectedWebhookUrl;
      db.store.evolution.lastSyncAt = new Date().toISOString();
      persistDeliveryStore();
      const verify = await fetchEvolutionWebhook(inst);
      if (verify.ok && verify.webhook) {
        remoteWebhook = verify.webhook;
        webhookCheckError = null;
        const recheck = evaluateWebhookMatch(remoteWebhook, expectedWebhookUrl);
        hasMessagesUpsert = recheck.hasMessagesUpsert;
        webhookMatchesApp = recheck.webhookMatchesApp;
      }
    }
  }

  return NextResponse.json({
    ok: true,
    evolution: db.store.evolution,
    whatsappLogs: db.whatsappLogs,
    envStatus: buildEnvStatusPayload(),
    postClosingReviewStatus: getPostClosingReviewStatusSnapshot(db),
    webhookStatus: {
      expectedWebhookUrl,
      remoteWebhook,
      hasMessagesUpsert,
      webhookMatchesApp,
      webhookCheckError,
      telemetry: getWebhookTelemetry(),
    },
  });
}

async function handlePOST(request: NextRequest) {
  try {
    const { user } = authenticateRequest(request);
    if (!user) {
      return NextResponse.json(
        { ok: false, error: 'Sessão expirada. Faça login novamente.' },
        { status: 401 },
      );
    }
    const allowedModules = getRolePolicy(user.role).allowedModules;
    if (
      !allowedModules.includes('atendimento') &&
      !allowedModules.includes('configuracoes')
    ) {
      return NextResponse.json(
        { ok: false, error: 'Sem permissão para gerenciar o WhatsApp.' },
        { status: 403 },
      );
    }
    const body = (await request.json()) as {
      action:
        | 'connect'
        | 'simulate_scan'
        | 'disconnect'
        | 'configure_webhook'
        | 'update_config'
        | 'send_manual'
        | 'toggle_handoff'
        | 'remove_opt_out'
        | 'send_recovery'
        | 'save_api_credentials'
        | 'test_openai'
        | 'test_evolution'
        | 'run_post_closing_reviews';
      instanceName?: string;
      webhookUrl?: string;
      autoReplyEnabled?: boolean;
      autoNotifyOnStatus?: boolean;
      assistantName?: string;
      tone?: BotTone;
      customInstructions?: string;
      firstContactNoticeEnabled?: boolean;
      firstContactNoticeMessage?: string;
      allowAiOrderCreation?: boolean;
      upsellEnabled?: boolean;
      humanHandoffEnabled?: boolean;
      typingPresenceEnabled?: boolean;
      typingMinDelayMs?: number;
      typingMaxDelayMs?: number;
      antiBanPacingMs?: number;
      disableLinkPreview?: boolean;
      optOutEnabled?: boolean;
      templates?: Partial<EvolutionTemplates>;
      dailyMenuDispatch?: Partial<DailyMenuDispatchConfig>;
      postClosingReview?: Partial<PostClosingReviewConfig>;
      phone?: string;
      customerName?: string;
      message?: string;
      couponCode?: string;
      evolutionApiUrl?: string;
      evolutionApiKey?: string;
      openAiApiKey?: string;
      openAiModel?: string;
      googleMapsApiKey?: string;
      clearEvolutionKey?: boolean;
      clearOpenAiKey?: boolean;
      clearGoogleMapsKey?: boolean;
    };

    ensurePostClosingReviewSchedulerStarted();
    const db = getDeliveryStore();
    const env = getEvolutionEnvConfig();
    const now = new Date().toISOString();

    if (body.instanceName?.trim()) {
      db.store.evolution.instanceName = body.instanceName.trim();
    }
    const instanceName = db.store.evolution.instanceName;

    if (body.action === 'save_api_credentials') {
      if (!allowedModules.includes('configuracoes')) {
        return NextResponse.json(
          { ok: false, error: 'Apenas administradores podem alterar credenciais de API.' },
          { status: 403 },
        );
      }
      updateRuntimeApiCredentials({
        evolutionApiUrl: body.evolutionApiUrl,
        evolutionApiKey: body.evolutionApiKey,
        openAiApiKey: body.openAiApiKey,
        openAiModel: body.openAiModel,
        googleMapsApiKey: body.googleMapsApiKey,
        clearEvolutionKey: body.clearEvolutionKey,
        clearOpenAiKey: body.clearOpenAiKey,
        clearGoogleMapsKey: body.clearGoogleMapsKey,
      });
      return NextResponse.json({
        ok: true,
        envStatus: buildEnvStatusPayload(),
      });
    }

    if (body.action === 'test_openai') {
      const openAi = getOpenAiRuntimeConfig();
      if (!openAi.isConfigured) {
        return NextResponse.json(
          {
            ok: false,
            error: 'Informe e salve uma chave da OpenAI antes de testar.',
          },
          { status: 400 },
        );
      }

      try {
        const res = await fetch('https://api.openai.com/v1/models', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${openAi.apiKey}`,
          },
        });
        if (!res.ok) {
          return NextResponse.json(
            {
              ok: false,
              error: `OpenAI retornou HTTP ${res.status}. Verifique se a chave está correta e ativa.`,
            },
            { status: 400 },
          );
        }
        return NextResponse.json({
          ok: true,
          message: `Conexão com OpenAI validada! Modelo selecionado: ${openAi.model}.`,
        });
      } catch (err) {
        return NextResponse.json(
          {
            ok: false,
            error:
              err instanceof Error
                ? err.message
                : 'Falha de rede ao testar OpenAI.',
          },
          { status: 400 },
        );
      }
    }

    if (body.action === 'test_evolution') {
      const evoCfg = getEvolutionEnvConfig();
      if (!evoCfg.isConfigured) {
        return NextResponse.json(
          {
            ok: false,
            error:
              'Informe e salve a URL e a API Key da Evolution API antes de testar.',
          },
          { status: 400 },
        );
      }

      try {
        const res = await fetch(`${evoCfg.baseUrl}/instance/fetchInstances`, {
          method: 'GET',
          headers: { apikey: evoCfg.apiKey },
        });
        if (!res.ok) {
          return NextResponse.json(
            {
              ok: false,
              error: `Evolution API retornou HTTP ${res.status}. Verifique a URL e a API Key.`,
            },
            { status: 400 },
          );
        }
        return NextResponse.json({
          ok: true,
          message: `Servidor Evolution API respondendo normalmente em ${evoCfg.baseUrl}.`,
        });
      } catch (err) {
        return NextResponse.json(
          {
            ok: false,
            error:
              err instanceof Error
                ? err.message
                : 'Não foi possível alcançar o servidor da Evolution API.',
          },
          { status: 400 },
        );
      }
    }

    if (body.action === 'connect') {
      const fullWebhookUrl = resolveFullWebhookUrl(request, body.webhookUrl);
      if (env.isConfigured) {
        const stateRes = await fetchEvolutionConnectionState(instanceName);
        const liveState = (
          stateRes.data?.instance?.state ||
          stateRes.data?.state ||
          ''
        ).toLowerCase();
        if (liveState === 'open') {
          db.store.evolution.connectionStatus = 'conectado';
          db.store.evolution.webhookUrl = fullWebhookUrl;
          db.store.evolution.lastSyncAt = now;
          const whRes = await setEvolutionWebhook(instanceName, fullWebhookUrl);
          persistDeliveryStore();
          return NextResponse.json({
            ok: true,
            mode: 'real',
            webhookUrl: fullWebhookUrl,
            webhookRegistered: whRes.ok,
            warning: !whRes.ok
              ? `WhatsApp conectado, mas houve erro ao registrar webhook: ${whRes.error || 'verifique a Evolution API'}`
              : undefined,
            evolution: db.store.evolution,
          });
        }

        const createRes = await createEvolutionInstance(instanceName);
        let qrBase64 = createRes.data?.qrcode?.base64;
        if (!qrBase64) {
          const connectRes = await connectEvolutionInstance(instanceName);
          qrBase64 = connectRes.data?.base64;
        }
        // Pre-register the webhook so CONNECTION_UPDATE and MESSAGES_UPSERT arrive immediately upon scan
        const whRes = await setEvolutionWebhook(instanceName, fullWebhookUrl);
        db.store.evolution.webhookUrl = fullWebhookUrl;
        db.store.evolution.connectionStatus = 'aguardando_qr';
        db.store.evolution.lastSyncAt = now;
        persistDeliveryStore();

        return NextResponse.json({
          ok: true,
          mode: 'real',
          qrBase64: qrBase64 ?? null,
          webhookUrl: fullWebhookUrl,
          webhookRegistered: whRes.ok,
          evolution: db.store.evolution,
          warning: !qrBase64
            ? createRes.error || 'Instância aguardando QR Code na Evolution API.'
            : !whRes.ok
              ? `QR gerado, mas erro ao configurar webhook (${whRes.error || 'Evolution API'}). Clique em "Registrar Webhook".`
              : undefined,
        });
      }

      db.store.evolution.connectionStatus = 'aguardando_qr';
      db.store.evolution.lastSyncAt = now;
      persistDeliveryStore();
      return NextResponse.json({
        ok: true,
        mode: 'simulator',
        qrSimulated: true,
        evolution: db.store.evolution,
      });
    }

    if (body.action === 'simulate_scan') {
      db.store.evolution.connectionStatus = 'conectado';
      db.store.evolution.lastSyncAt = now;
      persistDeliveryStore();
      return NextResponse.json({
        ok: true,
        evolution: db.store.evolution,
      });
    }

    if (body.action === 'disconnect') {
      if (env.isConfigured && instanceName?.trim()) {
        const cleanInst = instanceName.trim();
        const logoutRes = await logoutEvolutionInstance(cleanInst);
        if (!logoutRes.ok) {
          // Verify whether the instance is actually already closed/removed on Evolution API
          const checkRes = await fetchEvolutionConnectionState(cleanInst);
          const liveState = (
            checkRes.data?.instance?.state ||
            checkRes.data?.state ||
            ''
          ).toLowerCase();
          if (checkRes.ok && liveState === 'open') {
            return NextResponse.json(
              {
                ok: false,
                error: `Não foi possível desconectar a instância "${cleanInst}" na Evolution API (${logoutRes.error || 'erro ao encerrar sessão'}).`,
                evolution: db.store.evolution,
              },
              { status: 400 },
            );
          }
        }
      }
      db.store.evolution.connectionStatus = 'desconectado';
      db.store.evolution.lastSyncAt = now;
      persistDeliveryStore();
      return NextResponse.json({
        ok: true,
        evolution: db.store.evolution,
      });
    }

    if (
      body.action === 'configure_webhook' ||
      (body.action as string) === 'set_webhook'
    ) {
      const fullWebhookUrl = resolveFullWebhookUrl(request, body.webhookUrl, true);
      db.store.evolution.webhookUrl = fullWebhookUrl;
      db.store.evolution.lastSyncAt = now;

      let verifiedWebhook: EvolutionWebhookInfo | null = null;
      if (env.isConfigured) {
        const res = await setEvolutionWebhook(instanceName, fullWebhookUrl);
        if (!res.ok) {
          return NextResponse.json(
            {
              ok: false,
              error: `Erro ao registrar webhook em ${fullWebhookUrl}: ${res.error || 'Evolution API recusou o payload.'}`,
            },
            { status: 400 },
          );
        }
        const verify = await fetchEvolutionWebhook(instanceName);
        if (verify.ok && verify.webhook) {
          verifiedWebhook = verify.webhook;
        }
      }

      persistDeliveryStore();
      const { hasMessagesUpsert, webhookMatchesApp } = evaluateWebhookMatch(
        verifiedWebhook,
        fullWebhookUrl,
      );
      return NextResponse.json({
        ok: true,
        webhookUrl: fullWebhookUrl,
        evolution: db.store.evolution,
        webhookStatus: verifiedWebhook
          ? {
              expectedWebhookUrl: fullWebhookUrl,
              remoteWebhook: verifiedWebhook,
              hasMessagesUpsert,
              webhookMatchesApp,
              webhookCheckError: null,
              telemetry: getWebhookTelemetry(),
            }
          : undefined,
      });
    }

    if (body.action === 'update_config') {
      if (typeof body.autoReplyEnabled === 'boolean') {
        db.store.evolution.autoReplyEnabled = body.autoReplyEnabled;
      }
      if (typeof body.autoNotifyOnStatus === 'boolean') {
        db.store.evolution.autoNotifyOnStatus = body.autoNotifyOnStatus;
      }
      if (typeof body.assistantName === 'string' && body.assistantName.trim()) {
        db.store.evolution.assistantName = body.assistantName.trim();
      }
      if (
        body.tone === 'acolhedor' ||
        body.tone === 'descontraido' ||
        body.tone === 'objetivo'
      ) {
        db.store.evolution.tone = body.tone;
      }
      if (typeof body.customInstructions === 'string') {
        db.store.evolution.customInstructions = body.customInstructions.trim();
      }
      if (typeof body.firstContactNoticeEnabled === 'boolean') {
        db.store.evolution.firstContactNoticeEnabled =
          body.firstContactNoticeEnabled;
      }
      if (typeof body.firstContactNoticeMessage === 'string') {
        db.store.evolution.firstContactNoticeMessage =
          body.firstContactNoticeMessage.trim().slice(0, 500);
      }
      if (typeof body.allowAiOrderCreation === 'boolean') {
        db.store.evolution.allowAiOrderCreation = body.allowAiOrderCreation;
      }
      if (typeof body.upsellEnabled === 'boolean') {
        db.store.evolution.upsellEnabled = body.upsellEnabled;
      }
      if (typeof body.humanHandoffEnabled === 'boolean') {
        db.store.evolution.humanHandoffEnabled = body.humanHandoffEnabled;
      }
      if (typeof body.typingPresenceEnabled === 'boolean') {
        db.store.evolution.typingPresenceEnabled = body.typingPresenceEnabled;
      }
      if (
        typeof body.typingMinDelayMs === 'number' &&
        Number.isFinite(body.typingMinDelayMs)
      ) {
        db.store.evolution.typingMinDelayMs = Math.max(
          500,
          Math.min(15000, Math.round(body.typingMinDelayMs)),
        );
      }
      if (
        typeof body.typingMaxDelayMs === 'number' &&
        Number.isFinite(body.typingMaxDelayMs)
      ) {
        const minBound = db.store.evolution.typingMinDelayMs ?? 1800;
        db.store.evolution.typingMaxDelayMs = Math.max(
          minBound + 400,
          Math.min(25000, Math.round(body.typingMaxDelayMs)),
        );
      }
      if (
        typeof body.antiBanPacingMs === 'number' &&
        Number.isFinite(body.antiBanPacingMs)
      ) {
        db.store.evolution.antiBanPacingMs = Math.max(
          0,
          Math.min(30000, Math.round(body.antiBanPacingMs)),
        );
      }
      if (typeof body.disableLinkPreview === 'boolean') {
        db.store.evolution.disableLinkPreview = body.disableLinkPreview;
      }
      if (typeof body.optOutEnabled === 'boolean') {
        db.store.evolution.optOutEnabled = body.optOutEnabled;
      }
      if (body.templates) {
        db.store.evolution.templates = {
          ...db.store.evolution.templates,
          ...body.templates,
        };
      }
      if (body.dailyMenuDispatch) {
        const currentDaily: DailyMenuDispatchConfig =
          db.store.evolution.dailyMenuDispatch ?? {
            format: 'texto',
            imageCaption: '',
            imagesByDay: {},
          };
        const incoming = body.dailyMenuDispatch;
        const nextFormat =
          incoming.format === 'imagem' || incoming.format === 'texto'
            ? incoming.format
            : currentDaily.format;
        const nextCaption =
          typeof incoming.imageCaption === 'string'
            ? incoming.imageCaption.trim().slice(0, 600)
            : (currentDaily.imageCaption ?? '');
        const nextImagesByDay: Partial<Record<string, string>> = {
          ...(currentDaily.imagesByDay ?? {}),
        };
        if (incoming.imagesByDay && typeof incoming.imagesByDay === 'object') {
          const validDayKeys = ['0', '1', '2', '3', '4', '5', '6'];
          for (const key of validDayKeys) {
            if (!(key in incoming.imagesByDay)) continue;
            const rawVal = incoming.imagesByDay[key];
            if (!rawVal || !rawVal.trim()) {
              delete nextImagesByDay[key];
            } else {
              const safeImg = sanitizeMenuImageInput(rawVal);
              if (!safeImg) {
                return NextResponse.json(
                  {
                    ok: false,
                    error:
                      'Imagem do cardápio inválida ou acima do limite permitido. Use JPG, PNG ou WebP.',
                  },
                  { status: 400 },
                );
              }
              nextImagesByDay[key] = safeImg;
            }
          }
        }
        db.store.evolution.dailyMenuDispatch = {
          format: nextFormat,
          imageCaption: nextCaption,
          imagesByDay: nextImagesByDay,
        };
      }
      if (body.postClosingReview) {
        const currentReview = getResolvedPostClosingReviewConfig(
          db.store.evolution,
        );
        const incoming = body.postClosingReview;
        const rawUrl =
          typeof incoming.googleReviewUrl === 'string'
            ? incoming.googleReviewUrl.trim()
            : undefined;
        if (rawUrl && !sanitizeGoogleReviewUrl(rawUrl)) {
          return NextResponse.json(
            {
              ok: false,
              error:
                'Link de avaliação do Google inválido. Use uma URL pública iniciando com https:// (ex.: https://g.page/r/...).',
            },
            { status: 400 },
          );
        }
        const nextDelay =
          typeof incoming.delayMinutesAfterClosing === 'number' &&
          Number.isFinite(incoming.delayMinutesAfterClosing)
            ? Math.max(
                5,
                Math.min(240, Math.round(incoming.delayMinutesAfterClosing)),
              )
            : currentReview.delayMinutesAfterClosing;
        db.store.evolution.postClosingReview = {
          ...currentReview,
          enabled:
            typeof incoming.enabled === 'boolean'
              ? incoming.enabled
              : currentReview.enabled,
          delayMinutesAfterClosing: nextDelay,
          googleReviewUrl:
            rawUrl !== undefined
              ? sanitizeGoogleReviewUrl(rawUrl)
              : currentReview.googleReviewUrl,
          messageWithGoogleLink:
            typeof incoming.messageWithGoogleLink === 'string' &&
            incoming.messageWithGoogleLink.trim()
              ? incoming.messageWithGoogleLink.trim().slice(0, 1000)
              : currentReview.messageWithGoogleLink,
          messageWithoutGoogleLink:
            typeof incoming.messageWithoutGoogleLink === 'string' &&
            incoming.messageWithoutGoogleLink.trim()
              ? incoming.messageWithoutGoogleLink.trim().slice(0, 1000)
              : currentReview.messageWithoutGoogleLink,
        };
      }
      db.store.evolution.lastSyncAt = now;
      persistDeliveryStore();
      return NextResponse.json({
        ok: true,
        evolution: db.store.evolution,
        postClosingReviewStatus: getPostClosingReviewStatusSnapshot(db),
      });
    }

    if (body.action === 'run_post_closing_reviews') {
      const result = await runPostClosingReviewCampaign({ mode: 'manual' });
      return NextResponse.json({
        ok: result.ok,
        result,
        evolution: db.store.evolution,
        whatsappLogs: db.whatsappLogs,
        postClosingReviewStatus: getPostClosingReviewStatusSnapshot(db),
      });
    }

    if (body.action === 'toggle_handoff') {
      const cleanPhone = (body.phone ?? '').replace(/\D/g, '');
      if (!cleanPhone) {
        return NextResponse.json(
          { ok: false, error: 'Telefone inválido para transbordo.' },
          { status: 400 },
        );
      }
      const list = db.store.evolution.humanHandoffPhones ?? [];
      const suffix = cleanPhone.slice(-8);
      const exists = list.some((p) => p.replace(/\D/g, '').endsWith(suffix));
      const updatedList = exists
        ? list.filter((p) => !p.replace(/\D/g, '').endsWith(suffix))
        : [...list, cleanPhone];

      db.store.evolution.humanHandoffPhones = updatedList;
      db.store.evolution.lastSyncAt = now;
      if (exists) {
        clearHumanPhonePause(cleanPhone);
      }
      clearWhatsappBotOrderDraft(cleanPhone);
      cancelPendingOrderAutoFinalize(cleanPhone);
      persistDeliveryStore();
      return NextResponse.json({
        ok: true,
        activeHumanHandoff: !exists,
        evolution: db.store.evolution,
      });
    }

    if (body.action === 'remove_opt_out') {
      const cleanPhone = (body.phone ?? '').replace(/\D/g, '');
      if (!cleanPhone) {
        return NextResponse.json(
          { ok: false, error: 'Telefone inválido.' },
          { status: 400 },
        );
      }
      const suffix = cleanPhone.slice(-8);
      db.store.evolution.optOutPhones = (
        db.store.evolution.optOutPhones ?? []
      ).filter((p) => !p.replace(/\D/g, '').endsWith(suffix));
      db.store.evolution.lastSyncAt = now;
      persistDeliveryStore();
      return NextResponse.json({
        ok: true,
        evolution: db.store.evolution,
      });
    }

    if (body.action === 'send_recovery') {
      const cleanPhone = (body.phone ?? '').replace(/\D/g, '');
      if (!cleanPhone) {
        return NextResponse.json(
          { ok: false, error: 'Informe um telefone para recuperação.' },
          { status: 400 },
        );
      }
      if (isPhoneOptedOut(db.store.evolution, cleanPhone)) {
        return NextResponse.json(
          {
            ok: false,
            error:
              'Contato solicitou opt-out ("PARAR") e está protegido contra disparos.',
          },
          { status: 400 },
        );
      }
      const customerName = body.customerName?.trim() || 'Cliente';
      const assistantName = db.store.evolution.assistantName?.trim() || 'Brenda';
      const activeCoupon =
        db.coupons.find(
          (c) =>
            c.active &&
            (!body.couponCode ||
              c.code.toUpperCase() === body.couponCode.toUpperCase()),
        ) ?? db.coupons.find((c) => c.active);

      const requestOrigin = resolvePublicOriginFromHeaders(request.headers);
      const menuUrl = resolvePublicMenuUrl(db, requestOrigin);

      const benefitText = activeCoupon
        ? `use o cupom *${activeCoupon.code}* (${
            activeCoupon.type === 'percent'
              ? `${activeCoupon.value}% OFF`
              : `${formatCurrencyBRL(activeCoupon.value)} OFF`
          })`
        : `aproveite *entrega grátis* a partir de ${formatCurrencyBRL(db.store.freeDeliveryMin)}`;

      const recoveryMessage = menuUrl
        ? `Oi, ${customerName}! Aqui é a ${assistantName} da *${db.store.name}*. Vi que você começou a escolher seu almoço hoje e separei uma vantagem especial para fechar seu pedido: ${benefitText}! Se preferir, me responda por aqui mesmo ou acesse ${menuUrl}.`
        : `Oi, ${customerName}! Aqui é a ${assistantName} da *${db.store.name}*. Vi que você começou a escolher seu almoço hoje e separei uma vantagem especial para fechar seu pedido: ${benefitText}! É só me responder por aqui mesmo que eu anoto pra você.`;

      let status: 'enviada' | 'simulada' | 'erro' = 'simulada';
      if (env.isConfigured && db.store.evolution.connectionStatus === 'conectado') {
        const sendRes = await sendEvolutionText(
          instanceName,
          cleanPhone,
          recoveryMessage,
        );
        status = sendRes.ok ? 'enviada' : 'erro';
      }

      const log = {
        id: `wlog-rec-${Date.now()}`,
        direction: 'outbound' as const,
        phone: cleanPhone,
        customerName,
        message: recoveryMessage,
        event: 'RECOVERY_MESSAGE',
        status,
        engine: 'template' as const,
        timestamp: now,
      };
      db.whatsappLogs = [log, ...db.whatsappLogs];
      return NextResponse.json({ ok: true, log });
    }

    if (body.action === 'send_manual') {
      if (!body.phone?.trim() || !body.message?.trim()) {
        return NextResponse.json(
          { ok: false, error: 'Informe telefone e mensagem.' },
          { status: 400 },
        );
      }

      const cleanManualPhone = body.phone.replace(/\D/g, '');
      let status: 'enviada' | 'simulada' | 'erro' = 'simulada';
      if (env.isConfigured && instanceName?.trim()) {
        const sendRes = await sendEvolutionText(
          instanceName,
          body.phone,
          body.message,
          { bypassOptOut: true, delayMs: 400 },
        );
        status = sendRes.ok ? 'enviada' : 'erro';
        if (sendRes.ok && db.store.evolution.connectionStatus !== 'conectado') {
          db.store.evolution.connectionStatus = 'conectado';
          db.store.evolution.lastSyncAt = now;
        }
      }

      const log = {
        id: `wlog-${Date.now()}`,
        direction: 'outbound' as const,
        phone: cleanManualPhone,
        customerName: body.customerName?.trim() || 'Cliente WhatsApp',
        message: body.message.trim(),
        event: 'MANUAL_SEND_TEXT',
        status,
        engine: 'template' as const,
        timestamp: now,
      };
      db.whatsappLogs = [log, ...db.whatsappLogs];
      clearWhatsappBotOrderDraft(cleanManualPhone);
      cancelPendingOrderAutoFinalize(cleanManualPhone);
      persistDeliveryStore();
      broadcastOrderEvent({
        id: `evt-wa-manual-${Date.now()}`,
        type: 'whatsapp:message',
        timestamp: now,
        whatsappLogs: [log],
      });
      return NextResponse.json({ ok: true, log });
    }

    return NextResponse.json(
      { ok: false, error: 'Ação inválida.' },
      { status: 400 },
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Falha ao processar ação da Evolution API.' },
      { status: 400 },
    );
  }
}

export const GET = withTenantHandler(handleGET);
export const POST = withTenantHandler(handlePOST);

