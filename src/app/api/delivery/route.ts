import { NextRequest, NextResponse } from 'next/server';
import {
  clearDeliveryStore,
  getDeliveryStore,
  persistDeliveryStore,
  resetDeliveryStore,
  syncStoreNameInTemplates,
} from '@/lib/server-store';
import { getRolePolicy, requireAuth } from '@/lib/auth-server';
import type { StoreSettings } from '@/types/delivery';

export async function GET() {
  return NextResponse.json(getDeliveryStore());
}

export async function PATCH(request: NextRequest) {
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
      db.store = {
        ...db.store,
        ...body.updates,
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
