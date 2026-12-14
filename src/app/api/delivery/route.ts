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
import { ALL_PAYMENT_METHODS } from '@/lib/delivery-pricing';
import type { PaymentMethod, StoreSettings } from '@/types/delivery';

async function handleGET() {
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

    const db = getDeliveryStore();

    if (body.action === 'toggle_store') {
      db.store.isOpen = !db.store.isOpen;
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

      if ('acceptedPaymentMethods' in body.updates) {
        const rawMethods = body.updates.acceptedPaymentMethods;
        if (!Array.isArray(rawMethods)) {
          return NextResponse.json(
            { ok: false, error: 'Lista de formas de pagamento inválida.' },
            { status: 400 },
          );
        }
        const cleanedMethods: PaymentMethod[] = [];
        for (const m of rawMethods) {
          if (
            typeof m === 'string' &&
            (ALL_PAYMENT_METHODS as readonly string[]).includes(m) &&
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

      db.store = {
        ...db.store,
        ...body.updates,
        ...sanitizedPixUpdates,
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

