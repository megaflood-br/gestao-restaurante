import { NextRequest, NextResponse } from 'next/server';
import {
  clearDeliveryStore,
  getDeliveryStore,
  persistDeliveryStore,
  resetDeliveryStore,
  syncStoreNameInTemplates,
} from '@/lib/server-store';
import { getRolePolicy, requireAuth } from '@/lib/auth-server';
import { withTenantHandler } from '@/lib/tenant-request';
import { ensurePostClosingReviewSchedulerStarted } from '@/lib/review-campaign';
import {
  ALL_PAYMENT_METHODS,
  VALID_PAYMENT_METHOD_KINDS,
} from '@/lib/delivery-pricing';
import type {
  PaymentMethod,
  PaymentMethodConfig,
  PaymentMethodKind,
  StoreSettings,
} from '@/types/delivery';

async function handleGET() {
  ensurePostClosingReviewSchedulerStarted();
  return NextResponse.json(getDeliveryStore());
}

async function handlePATCH(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      action: 'toggle_store' | 'update_store' | 'reset_clean' | 'restore_demo';
      updates?: Partial<StoreSettings>;
      storeName?: string;
      clearCatalogAndStock?: boolean;
      clearTeam?: boolean;
      confirmText?: string;
    };

    if (body.action === 'reset_clean' || body.action === 'restore_demo') {
      const auth = requireAuth(request, ['admin']);
      if (!auth.ok) return auth.response;
    } else {
      const auth = requireAuth(request);
      if (!auth.ok) return auth.response;
      const policy = getRolePolicy(auth.user.role);
      if (body.action === 'toggle_store' && !policy.canToggleStoreOpen) {
        return NextResponse.json(
          {
            ok: false,
            error: 'Seu cargo não tem permissão para abrir ou fechar a loja.',
          },
          { status: 403 },
        );
      }
      if (
        body.action === 'update_store' &&
        !policy.allowedModules.includes('configuracoes')
      ) {
        return NextResponse.json(
          {
            ok: false,
            error: 'Seu cargo não tem permissão para alterar configurações da loja.',
          },
          { status: 403 },
        );
      }
    }

    ensurePostClosingReviewSchedulerStarted();
    const db = getDeliveryStore();

    if (body.action === 'toggle_store') {
      const nextIsOpen = !db.store.isOpen;
      db.store.isOpen = nextIsOpen;
      db.store.manualClosedAt = nextIsOpen
        ? undefined
        : new Date().toISOString();
      persistDeliveryStore();
      return NextResponse.json({ ok: true, store: db.store });
    }

    if (body.action === 'update_store' && body.updates) {
      const previousName = db.store.name;
      const nextEvolution = body.updates.evolution
        ? { ...db.store.evolution, ...body.updates.evolution }
        : { ...db.store.evolution };
      const nextName =
        typeof body.updates.name === 'string' && body.updates.name.trim()
          ? body.updates.name.trim()
          : db.store.name;
      if (
        nextName !== previousName ||
        /Casa do Tempero/i.test(nextEvolution.templates.boasVindas)
      ) {
        nextEvolution.templates = syncStoreNameInTemplates(
          nextEvolution.templates,
          nextName,
          previousName,
        );
      }

      const validPixTypes = ['cnpj', 'cpf', 'telefone', 'email', 'aleatoria'] as const;
      const sanitizedPixUpdates: Partial<StoreSettings> = {};
      if ('pixKeyType' in body.updates) {
        const candidate = body.updates.pixKeyType;
        sanitizedPixUpdates.pixKeyType =
          candidate && (validPixTypes as readonly string[]).includes(candidate)
            ? candidate
            : undefined;
      }
      if ('pixKey' in body.updates) {
        sanitizedPixUpdates.pixKey =
          typeof body.updates.pixKey === 'string'
            ? body.updates.pixKey.trim().slice(0, 140) || undefined
            : undefined;
      }
      if ('pixRecipientName' in body.updates) {
        sanitizedPixUpdates.pixRecipientName =
          typeof body.updates.pixRecipientName === 'string'
            ? body.updates.pixRecipientName.trim().slice(0, 100) || undefined
            : undefined;
      }
      if ('pixBankName' in body.updates) {
        sanitizedPixUpdates.pixBankName =
          typeof body.updates.pixBankName === 'string'
            ? body.updates.pixBankName.trim().slice(0, 80) || undefined
            : undefined;
      }
      if ('pixInstructions' in body.updates) {
        sanitizedPixUpdates.pixInstructions =
          typeof body.updates.pixInstructions === 'string'
            ? body.updates.pixInstructions.trim().slice(0, 240) || undefined
            : undefined;
      }

      if ('paymentMethods' in body.updates) {
        const rawList = body.updates.paymentMethods;
        if (!Array.isArray(rawList) || rawList.length === 0) {
          return NextResponse.json(
            {
              ok: false,
              error: 'Cadastre pelo menos uma forma de pagamento.',
            },
            { status: 400 },
          );
        }
        const cleanedList: PaymentMethodConfig[] = [];
        const seenIds = new Set<string>();
        for (const item of rawList.slice(0, 30)) {
          if (!item || typeof item !== 'object') continue;
          const rawId =
            typeof item.id === 'string'
              ? item.id
                  .trim()
                  .toLowerCase()
                  .replace(/[^a-z0-9_-]/g, '_')
                  .slice(0, 64)
              : '';
          const rawName =
            typeof item.name === 'string' ? item.name.trim().slice(0, 60) : '';
          if (!rawId || !rawName || seenIds.has(rawId)) continue;
          seenIds.add(rawId);

          const rawKind = item.kind as PaymentMethodKind;
          const kind: PaymentMethodKind = VALID_PAYMENT_METHOD_KINDS.includes(
            rawKind,
          )
            ? rawKind
            : rawId === 'pix'
              ? 'pix'
              : rawId === 'dinheiro'
                ? 'dinheiro'
                : rawId === 'pagamento_online'
                  ? 'online'
                  : 'outro';

          const rawFeePct = Number(item.feePercent);
          const feePercent =
            Number.isFinite(rawFeePct) && rawFeePct >= 0
              ? Number(Math.min(50, rawFeePct).toFixed(2))
              : 0;
          const rawFeeFixed = Number(item.feeFixed);
          const feeFixed =
            Number.isFinite(rawFeeFixed) && rawFeeFixed >= 0
              ? Number(Math.min(100, rawFeeFixed).toFixed(2))
              : 0;

          cleanedList.push({
            id: rawId,
            name: rawName,
            kind,
            description:
              typeof item.description === 'string'
                ? item.description.trim().slice(0, 140) || undefined
                : undefined,
            enabled: item.enabled !== false,
            feePercent,
            feeFixed,
            passFeeToCustomer: Boolean(item.passFeeToCustomer),
            autoMarkPaid: Boolean(item.autoMarkPaid),
          });
        }

        if (cleanedList.length === 0) {
          return NextResponse.json(
            { ok: false, error: 'Lista de formas de pagamento inválida.' },
            { status: 400 },
          );
        }
        const enabledIds = cleanedList.filter((m) => m.enabled).map((m) => m.id);
        if (enabledIds.length === 0) {
          return NextResponse.json(
            {
              ok: false,
              error: 'Deixe pelo menos uma forma de pagamento ativa.',
            },
            { status: 400 },
          );
        }
        sanitizedPixUpdates.paymentMethods = cleanedList;
        sanitizedPixUpdates.acceptedPaymentMethods = enabledIds;
      } else if ('acceptedPaymentMethods' in body.updates) {
        const rawMethods = body.updates.acceptedPaymentMethods;
        if (!Array.isArray(rawMethods)) {
          return NextResponse.json(
            { ok: false, error: 'Lista de formas de pagamento inválida.' },
            { status: 400 },
          );
        }
        const allowedIds = new Set<string>([
          ...ALL_PAYMENT_METHODS,
          ...(db.store.paymentMethods ?? []).map((m) => m.id),
        ]);
        const cleanedMethods: PaymentMethod[] = [];
        for (const m of rawMethods) {
          if (
            typeof m === 'string' &&
            allowedIds.has(m) &&
            !cleanedMethods.includes(m as PaymentMethod)
          ) {
            cleanedMethods.push(m as PaymentMethod);
          }
        }
        if (cleanedMethods.length === 0) {
          return NextResponse.json(
            {
              ok: false,
              error: 'Selecione pelo menos uma forma de pagamento aceita.',
            },
            { status: 400 },
          );
        }
        sanitizedPixUpdates.acceptedPaymentMethods = cleanedMethods;
      }

      if ('autoAcceptOrders' in body.updates) {
        sanitizedPixUpdates.autoAcceptOrders = Boolean(
          body.updates.autoAcceptOrders,
        );
      }
      if ('autoPrint80mm' in body.updates) {
        sanitizedPixUpdates.autoPrint80mm = Boolean(body.updates.autoPrint80mm);
      }
      if ('autoPrintCopies' in body.updates) {
        const rawCopies = Number(body.updates.autoPrintCopies);
        sanitizedPixUpdates.autoPrintCopies =
          Number.isFinite(rawCopies) && rawCopies >= 1 && rawCopies <= 3
            ? Math.round(rawCopies)
            : 1;
      }
      if ('thermalPrintMode' in body.updates) {
        sanitizedPixUpdates.thermalPrintMode =
          body.updates.thermalPrintMode === 'texto_puro'
            ? 'texto_puro'
            : 'grafico';
      }
      if ('thermalColumns' in body.updates) {
        const rawCols = Number(body.updates.thermalColumns);
        sanitizedPixUpdates.thermalColumns =
          rawCols === 32 || rawCols === 42 || rawCols === 48 ? rawCols : 48;
      }

      const nextManualClosedAt =
        typeof body.updates.isOpen === 'boolean'
          ? body.updates.isOpen
            ? undefined
            : db.store.isOpen !== false
              ? new Date().toISOString()
              : db.store.manualClosedAt
          : db.store.manualClosedAt;

      db.store = {
        ...db.store,
        ...body.updates,
        ...sanitizedPixUpdates,
        manualClosedAt: nextManualClosedAt,
        name: nextName,
        evolution: nextEvolution,
      };
      persistDeliveryStore();
      return NextResponse.json({ ok: true, store: db.store });
    }

    if (body.action === 'reset_clean') {
      if ((body.confirmText ?? '').trim().toUpperCase() !== 'ZERAR') {
        return NextResponse.json(
          {
            ok: false,
            error: 'Digite ZERAR no campo de confirmação para limpar os dados.',
          },
          { status: 400 },
        );
      }
      const nextState = clearDeliveryStore({
        storeName: body.storeName,
        clearCatalogAndStock: body.clearCatalogAndStock,
        clearTeam: body.clearTeam,
      });
      return NextResponse.json({ ok: true, state: nextState });
    }

    if (body.action === 'restore_demo') {
      if ((body.confirmText ?? '').trim().toUpperCase() !== 'DEMO') {
        return NextResponse.json(
          {
            ok: false,
            error: 'Confirmação inválida para restaurar dados de demonstração.',
          },
          { status: 400 },
        );
      }
      const nextState = resetDeliveryStore();
      return NextResponse.json({ ok: true, state: nextState });
    }

    return NextResponse.json(
      { ok: false, error: 'Ação inválida.' },
      { status: 400 },
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Erro ao atualizar loja.' },
      { status: 400 },
    );
  }
}

export const GET = withTenantHandler(handleGET);
export const PATCH = withTenantHandler(handlePATCH);

