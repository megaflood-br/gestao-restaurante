import { NextRequest, NextResponse } from 'next/server';
import { getDeliveryStore, persistDeliveryStore } from '@/lib/server-store';
import { normalizeMenuItemDays } from '@/lib/store-hours';
import { getTenantRuntimeContext } from '@/lib/saas-store';
import { getCurrentTenantSlug } from '@/lib/tenant-context';
import { withTenantHandler } from '@/lib/tenant-request';
import type { Coupon, MenuCategory, MenuItem } from '@/types/delivery';

async function handleGET() {
  const db = getDeliveryStore();
  return NextResponse.json({
    ok: true,
    categories: db.categories,
    menuItems: db.menuItems,
    coupons: db.coupons,
  });
}

async function handlePOST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      entity: 'menu_item' | 'category' | 'coupon';
      data: Partial<MenuItem> & Partial<MenuCategory> & Partial<Coupon>;
    };
    const db = getDeliveryStore();

    if (body.entity === 'menu_item') {
      const tenantCtx = getTenantRuntimeContext(getCurrentTenantSlug());
      if (
        tenantCtx.limits.maxMenuItems !== null &&
        db.menuItems.length >= tenantCtx.limits.maxMenuItems
      ) {
        return NextResponse.json(
          {
            ok: false,
            error: `Limite do pacote ${tenantCtx.planName} atingido (${tenantCtx.limits.maxMenuItems} pratos no cardápio).`,
          },
          { status: 403 },
        );
      }
      const item: MenuItem = {
        id: `item-${Date.now()}`,
        categoryId: body.data.categoryId || db.categories[0]?.id || 'cat-executivas',
        name: (body.data.name || 'Novo Prato').trim(),
        description: (body.data.description || '').trim(),
        price: Math.max(0, Number(body.data.price) || 0),
        promoPrice:
          body.data.promoPrice && Number(body.data.promoPrice) > 0
            ? Number(body.data.promoPrice)
            : undefined,
        image:
          body.data.image?.trim() ||
          '/images/dish_frango_grelhado_1794779703159.jpg',
        available: body.data.available ?? true,
        availableDays: normalizeMenuItemDays(body.data.availableDays),
        prepMinutes: Math.max(1, Number(body.data.prepMinutes) || 20),
        serves: (body.data.serves || 'Serve 1 pessoa').trim(),
        addonGroups: Array.isArray(body.data.addonGroups)
          ? body.data.addonGroups
          : [],
        directCost:
          body.data.directCost && Number(body.data.directCost) > 0
            ? Number(Number(body.data.directCost).toFixed(4))
            : undefined,
      };
      db.menuItems = [item, ...db.menuItems];
      persistDeliveryStore();
      return NextResponse.json({ ok: true, item }, { status: 201 });
    }

    if (body.entity === 'category') {
      const sorted = [...db.categories].sort(
        (a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999),
      );
      const requestedPos = Number(body.data.sortOrder);
      const insertIndex =
        Number.isFinite(requestedPos) && requestedPos >= 1
          ? Math.max(0, Math.min(sorted.length, Math.floor(requestedPos) - 1))
          : sorted.length;
      const category: MenuCategory = {
        id: `cat-${Date.now()}`,
        name: (body.data.name || 'Nova Categoria').trim(),
        description: (body.data.description || '').trim(),
        sortOrder: insertIndex + 1,
        active: body.data.active ?? true,
        sendInWhatsappAi:
          typeof body.data.sendInWhatsappAi === 'boolean'
            ? body.data.sendInWhatsappAi
            : true,
      };
      sorted.splice(insertIndex, 0, category);
      db.categories = sorted.map((cat, idx) => ({ ...cat, sortOrder: idx + 1 }));
      persistDeliveryStore();
      const created =
        db.categories.find((cat) => cat.id === category.id) ?? category;
      return NextResponse.json(
        { ok: true, category: created, categories: db.categories },
        { status: 201 },
      );
    }

    if (body.entity === 'coupon') {
      const code = (body.data.code || '').trim().toUpperCase();
      if (!code) {
        return NextResponse.json(
          { ok: false, error: 'Informe o código do cupom.' },
          { status: 400 },
        );
      }
      if (db.coupons.some((c) => c.code.toUpperCase() === code)) {
        return NextResponse.json(
          { ok: false, error: 'Já existe um cupom com este código.' },
          { status: 400 },
        );
      }
      const coupon: Coupon = {
        id: `cup-${Date.now()}`,
        code,
        description: (body.data.description || `Desconto ${code}`).trim(),
        type: body.data.type === 'fixed' ? 'fixed' : 'percent',
        value: Math.max(1, Number(body.data.value) || 5),
        minOrderValue: Math.max(0, Number(body.data.minOrderValue) || 0),
        active: body.data.active ?? true,
        usageCount: 0,
      };
      db.coupons = [coupon, ...db.coupons];
      persistDeliveryStore();
      return NextResponse.json({ ok: true, coupon }, { status: 201 });
    }

    return NextResponse.json(
      { ok: false, error: 'Entidade inválida.' },
      { status: 400 },
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Erro ao criar item de catálogo.' },
      { status: 400 },
    );
  }
}

async function handlePATCH(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      entity: 'menu_item' | 'category' | 'categories_reorder' | 'coupon';
      id?: string;
      updates?: Record<string, unknown>;
      orderedIds?: string[];
    };
    const db = getDeliveryStore();

    if (body.entity === 'menu_item' && body.id && body.updates) {
      const sanitizedUpdates = { ...body.updates };
      if ('availableDays' in sanitizedUpdates) {
        sanitizedUpdates.availableDays = normalizeMenuItemDays(
          sanitizedUpdates.availableDays,
        );
      }
      if ('directCost' in sanitizedUpdates) {
        const parsedCost = Number(sanitizedUpdates.directCost);
        sanitizedUpdates.directCost =
          Number.isFinite(parsedCost) && parsedCost > 0
            ? Number(parsedCost.toFixed(4))
            : undefined;
      }
      db.menuItems = db.menuItems.map((item) =>
        item.id === body.id ? { ...item, ...sanitizedUpdates } : item,
      );
      persistDeliveryStore();
      return NextResponse.json({ ok: true, menuItems: db.menuItems });
    }

    if (body.entity === 'categories_reorder') {
      const orderedIds = Array.isArray(body.orderedIds) ? body.orderedIds : [];
      const byId = new Map(db.categories.map((cat) => [cat.id, cat]));
      const next: MenuCategory[] = [];
      for (const id of orderedIds) {
        const found = byId.get(id);
        if (found) {
          next.push(found);
          byId.delete(id);
        }
      }
      for (const remaining of byId.values()) {
        next.push(remaining);
      }
      db.categories = next.map((cat, idx) => ({ ...cat, sortOrder: idx + 1 }));
      persistDeliveryStore();
      return NextResponse.json({ ok: true, categories: db.categories });
    }

    if (body.entity === 'category' && body.id && body.updates) {
      const sanitizedCatUpdates: Partial<MenuCategory> = {};
      if (typeof body.updates.name === 'string' && body.updates.name.trim()) {
        sanitizedCatUpdates.name = body.updates.name.trim();
      }
      if (typeof body.updates.description === 'string') {
        sanitizedCatUpdates.description = body.updates.description.trim();
      }
      if (typeof body.updates.active === 'boolean') {
        sanitizedCatUpdates.active = body.updates.active;
      }
      if (typeof body.updates.sendInWhatsappAi === 'boolean') {
        sanitizedCatUpdates.sendInWhatsappAi = body.updates.sendInWhatsappAi;
      }
      const requestedOrder =
        typeof body.updates.sortOrder === 'number' &&
        Number.isFinite(body.updates.sortOrder)
          ? Math.floor(body.updates.sortOrder)
          : null;

      const sorted = [...db.categories].sort(
        (a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999),
      );
      const currentIdx = sorted.findIndex((cat) => cat.id === body.id);
      if (currentIdx === -1) {
        return NextResponse.json(
          { ok: false, error: 'Categoria não encontrada.' },
          { status: 404 },
        );
      }

      const updatedCat: MenuCategory = {
        ...sorted[currentIdx],
        ...sanitizedCatUpdates,
      };
      if (requestedOrder !== null) {
        const targetIdx = Math.max(
          0,
          Math.min(sorted.length - 1, requestedOrder - 1),
        );
        sorted.splice(currentIdx, 1);
        sorted.splice(targetIdx, 0, updatedCat);
      } else {
        sorted[currentIdx] = updatedCat;
      }

      db.categories = sorted.map((cat, idx) => ({ ...cat, sortOrder: idx + 1 }));
      persistDeliveryStore();
      return NextResponse.json({ ok: true, categories: db.categories });
    }

    if (body.entity === 'coupon' && body.id && body.updates) {
      db.coupons = db.coupons.map((c) =>
        c.id === body.id ? { ...c, ...body.updates } : c,
      );
      persistDeliveryStore();
      return NextResponse.json({ ok: true, coupons: db.coupons });
    }

    return NextResponse.json(
      { ok: false, error: 'Entidade inválida.' },
      { status: 400 },
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Erro ao atualizar catálogo.' },
      { status: 400 },
    );
  }
}

async function handleDELETE(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      entity: 'menu_item' | 'category' | 'coupon';
      id: string;
    };
    const db = getDeliveryStore();

    if (body.entity === 'menu_item') {
      db.menuItems = db.menuItems.filter((item) => item.id !== body.id);
      persistDeliveryStore();
      return NextResponse.json({ ok: true });
    }

    if (body.entity === 'category') {
      const linkedCount = db.menuItems.filter(
        (item) => item.categoryId === body.id,
      ).length;
      if (linkedCount > 0) {
        return NextResponse.json(
          {
            ok: false,
            error: `Esta categoria possui ${linkedCount} prato(s) vinculado(s). Mova os pratos antes de excluir.`,
          },
          { status: 400 },
        );
      }
      db.categories = db.categories
        .filter((cat) => cat.id !== body.id)
        .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999))
        .map((cat, idx) => ({ ...cat, sortOrder: idx + 1 }));
      persistDeliveryStore();
      return NextResponse.json({ ok: true, categories: db.categories });
    }

    if (body.entity === 'coupon') {
      db.coupons = db.coupons.filter((c) => c.id !== body.id);
      persistDeliveryStore();
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json(
      { ok: false, error: 'Entidade inválida.' },
      { status: 400 },
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Erro ao remover item.' },
      { status: 400 },
    );
  }
}

export const GET = withTenantHandler(handleGET);
export const POST = withTenantHandler(handlePOST);
export const PATCH = withTenantHandler(handlePATCH);
export const DELETE = withTenantHandler(handleDELETE);

