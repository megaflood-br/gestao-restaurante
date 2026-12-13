import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-server';
import { getDeliveryStore } from '@/lib/server-store';
import { convertStockUnit, getCompatibleUnits } from '@/lib/stock-engine';
import { withTenantHandler } from '@/lib/tenant-request';
import type {
  FinancialEntry,
  StockIngredient,
  StockMovement,
  StockUnit,
  TechnicalSheetIngredient,
} from '@/types/delivery';

interface ReceiptBatchEntryItem {
  mode: 'existing' | 'new';
  ingredientId?: string;
  name: string;
  category?: string;
  quantity: number;
  unit: StockUnit;
  unitCost: number;
  minQty?: number;
}

async function handleGET() {
  const db = getDeliveryStore();
  return NextResponse.json({
    ok: true,
    ingredients: db.ingredients,
    stockMovements: db.stockMovements,
  });
}

async function handlePOST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      action: 'create_ingredient' | 'adjust_stock' | 'batch_receipt_entry';
      name?: string;
      category?: string;
      unit?: StockUnit;
      currentQty?: number;
      minQty?: number;
      unitCost?: number;
      ingredientId?: string;
      movementType?: 'entrada' | 'ajuste';
      quantity?: number;
      reason?: string;
      // batch_receipt_entry fields
      supplierName?: string;
      invoiceNumber?: string;
      purchaseDate?: string;
      updateUnitCost?: boolean;
      recordFinancialEntry?: boolean;
      totalAmount?: number;
      items?: ReceiptBatchEntryItem[];
    };

    const db = getDeliveryStore();
    const now = new Date().toISOString();

    if (body.action === 'create_ingredient') {
      if (!body.name?.trim()) {
        return NextResponse.json(
          { ok: false, error: 'Informe o nome do insumo.' },
          { status: 400 },
        );
      }

      const initialQty = Math.max(0, Number(body.currentQty) || 0);
      const unit: StockUnit = body.unit || 'kg';
      const ingredient: StockIngredient = {
        id: `ing-${Date.now()}`,
        name: body.name.trim(),
        category: body.category?.trim() || 'Insumos Gerais',
        unit,
        currentQty: initialQty,
        minQty: Math.max(0, Number(body.minQty) || 1),
        unitCost: Math.max(0, Number(body.unitCost) || 0),
        updatedAt: now,
      };

      db.ingredients = [ingredient, ...db.ingredients];

      let movement: StockMovement | null = null;
      if (initialQty > 0) {
        movement = {
          id: `mov-init-${Date.now()}`,
          ingredientId: ingredient.id,
          ingredientName: ingredient.name,
          type: 'entrada',
          quantity: initialQty,
          unit,
          previousQty: 0,
          newQty: initialQty,
          reason: 'Saldo inicial de cadastro',
          createdAt: now,
        };
        db.stockMovements = [movement, ...db.stockMovements];
      }

      return NextResponse.json(
        { ok: true, ingredient, movement },
        { status: 201 },
      );
    }

    if (body.action === 'adjust_stock') {
      const ing = db.ingredients.find((i) => i.id === body.ingredientId);
      if (!ing) {
        return NextResponse.json(
          { ok: false, error: 'Insumo não encontrado.' },
          { status: 404 },
        );
      }

      const qty = Number(body.quantity) || 0;
      const previousQty = Number(ing.currentQty.toFixed(4));
      let newQty = previousQty;
      let delta = qty;

      if (body.movementType === 'ajuste') {
        newQty = Math.max(0, Number(qty.toFixed(4)));
        delta = Number(Math.abs(newQty - previousQty).toFixed(4));
      } else {
        newQty = Math.max(0, Number((previousQty + qty).toFixed(4)));
        delta = Number(Math.abs(qty).toFixed(4));
      }

      ing.currentQty = newQty;
      ing.updatedAt = now;

      const movement: StockMovement = {
        id: `mov-adj-${Date.now()}`,
        ingredientId: ing.id,
        ingredientName: ing.name,
        type: body.movementType === 'ajuste' ? 'ajuste' : 'entrada',
        quantity: delta,
        unit: ing.unit,
        previousQty,
        newQty,
        reason:
          body.reason?.trim() ||
          (body.movementType === 'ajuste'
            ? 'Ajuste manual de inventário'
            : 'Entrada de estoque'),
        createdAt: now,
      };

      db.stockMovements = [movement, ...db.stockMovements];
      return NextResponse.json({ ok: true, ingredient: ing, movement });
    }

    if (body.action === 'batch_receipt_entry') {
      const auth = requireAuth(request);
      if (!auth.ok) return auth.response;

      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0) {
        return NextResponse.json(
          { ok: false, error: 'Selecione pelo menos um item para dar entrada.' },
          { status: 400 },
        );
      }

      const supplier = (body.supplierName ?? '').trim().slice(0, 90) || 'Fornecedor';
      const invNum = (body.invoiceNumber ?? '').trim().slice(0, 40);
      const reasonPrefix = invNum
        ? `NF/Cupom #${invNum} — ${supplier}`
        : `Cupom Fiscal — ${supplier}`;

      const newMovements: StockMovement[] = [];
      let updatedCount = 0;
      let createdCount = 0;
      let computedReceiptTotal = 0;

      rawItems.slice(0, 120).forEach((item, idx) => {
        const qty = Math.max(0, Number(item.quantity) || 0);
        if (qty <= 0) return;
        const unitCost = Math.max(0, Number(item.unitCost) || 0);
        const unit: StockUnit = ['kg', 'g', 'L', 'ml', 'un'].includes(item.unit)
          ? item.unit
          : 'un';
        computedReceiptTotal += qty * unitCost;

        const existing =
          item.mode === 'existing' && item.ingredientId
            ? db.ingredients.find((i) => i.id === item.ingredientId)
            : undefined;

        if (existing) {
          const compatible = getCompatibleUnits(existing.unit).includes(unit);
          const qtyInStockUnit = compatible
            ? convertStockUnit(qty, unit, existing.unit)
            : qty;
          const previousQty = Number(existing.currentQty.toFixed(4));
          const newQty = Number((previousQty + qtyInStockUnit).toFixed(4));
          existing.currentQty = newQty;

          if (body.updateUnitCost !== false && unitCost > 0 && qtyInStockUnit > 0) {
            const totalLineCost = qty * unitCost;
            existing.unitCost = Number((totalLineCost / qtyInStockUnit).toFixed(4));
          }
          existing.updatedAt = now;

          const movement: StockMovement = {
            id: `mov-nf-${Date.now()}-${idx}`,
            ingredientId: existing.id,
            ingredientName: existing.name,
            type: 'entrada',
            quantity: Number(qtyInStockUnit.toFixed(4)),
            unit: existing.unit,
            previousQty,
            newQty,
            reason: reasonPrefix,
            createdAt: now,
          };
          newMovements.push(movement);
          updatedCount += 1;
        } else {
          const cleanName = (item.name ?? '').trim().slice(0, 90);
          if (!cleanName) return;
          const ingredient: StockIngredient = {
            id: `ing-nf-${Date.now()}-${idx}`,
            name: cleanName,
            category: (item.category ?? '').trim().slice(0, 50) || 'Insumos Gerais',
            unit,
            currentQty: Number(qty.toFixed(4)),
            minQty: Math.max(0.5, Number(item.minQty) || Math.max(1, Number((qty * 0.25).toFixed(2)))),
            unitCost: Number(unitCost.toFixed(4)),
            updatedAt: now,
          };
          db.ingredients = [ingredient, ...db.ingredients];

          const movement: StockMovement = {
            id: `mov-nf-new-${Date.now()}-${idx}`,
            ingredientId: ingredient.id,
            ingredientName: ingredient.name,
            type: 'entrada',
            quantity: ingredient.currentQty,
            unit: ingredient.unit,
            previousQty: 0,
            newQty: ingredient.currentQty,
            reason: `${reasonPrefix} (novo insumo)`,
            createdAt: now,
          };
          newMovements.push(movement);
          createdCount += 1;
        }
      });

      if (newMovements.length === 0) {
        return NextResponse.json(
          { ok: false, error: 'Nenhum item válido para entrada no estoque.' },
          { status: 400 },
        );
      }

      db.stockMovements = [...newMovements, ...db.stockMovements];

      let financialEntry: FinancialEntry | null = null;
      if (body.recordFinancialEntry) {
        const finalAmount = Number(
          (
            (typeof body.totalAmount === 'number' && body.totalAmount > 0
              ? body.totalAmount
              : computedReceiptTotal) || 0
          ).toFixed(2),
        );
        if (finalAmount > 0) {
          const dateStr =
            typeof body.purchaseDate === 'string' &&
            /^\d{4}-\d{2}-\d{2}$/.test(body.purchaseDate)
              ? body.purchaseDate
              : now.slice(0, 10);
          const createdEntry: FinancialEntry = {
            id: `fin-nf-${Date.now()}`,
            type: 'custo',
            category: 'insumos_compras',
            description: reasonPrefix,
            amount: finalAmount,
            date: dateStr,
            notes: `Entrada automática via foto de cupom/NF (${newMovements.length} itens)`,
            createdAt: now,
          };
          financialEntry = createdEntry;
          db.financialEntries = [createdEntry, ...db.financialEntries];
        }
      }

      return NextResponse.json(
        {
          ok: true,
          ingredients: db.ingredients,
          newMovements,
          createdCount,
          updatedCount,
          financialEntry,
        },
        { status: 201 },
      );
    }

    return NextResponse.json(
      { ok: false, error: 'Ação inválida.' },
      { status: 400 },
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Erro ao processar estoque.' },
      { status: 400 },
    );
  }
}

async function handlePATCH(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      action: 'update_technical_sheet' | 'update_ingredient';
      menuItemId?: string;
      technicalSheet?: TechnicalSheetIngredient[];
      id?: string;
      updates?: Partial<StockIngredient>;
    };

    const db = getDeliveryStore();
    const now = new Date().toISOString();

    if (body.action === 'update_technical_sheet' && body.menuItemId) {
      db.menuItems = db.menuItems.map((item) =>
        item.id === body.menuItemId
          ? { ...item, technicalSheet: body.technicalSheet ?? [] }
          : item,
      );
      return NextResponse.json({ ok: true, menuItems: db.menuItems });
    }

    if (body.action === 'update_ingredient' && body.id && body.updates) {
      db.ingredients = db.ingredients.map((ing) =>
        ing.id === body.id
          ? { ...ing, ...body.updates, updatedAt: now }
          : ing,
      );
      return NextResponse.json({ ok: true, ingredients: db.ingredients });
    }

    return NextResponse.json(
      { ok: false, error: 'Parâmetros inválidos.' },
      { status: 400 },
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Erro ao atualizar ficha técnica ou insumo.' },
      { status: 400 },
    );
  }
}

export const GET = withTenantHandler(handleGET);
export const POST = withTenantHandler(handlePOST);
export const PATCH = withTenantHandler(handlePATCH);

