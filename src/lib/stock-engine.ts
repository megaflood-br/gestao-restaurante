import { WASTE_REASON_LABEL } from '@/lib/formatters';
import type {
  MenuItem,
  Order,
  SelectedAddon,
  StockIngredient,
  StockMovement,
  StockUnit,
  TechnicalSheetIngredient,
  WasteAffectedIngredient,
  WasteLog,
  WasteReason,
  WasteTargetType,
} from '@/types/delivery';

export interface MenuItemVariantOption {
  optionId: string;
  optionName: string;
  groupId: string;
  groupTitle: string;
  priceDelta: number;
  salePrice: number;
  isSizeGroup: boolean;
}

const SIZE_GROUP_TITLE_RE =
  /tamanho|marmit|por[çc][aã]o|peso|grama|medida|formato|modelo|op[çc][aã]o/i;
const SIZE_OPTION_NAME_RE =
  /(^|\s|\()(pp|p|m|g|gg|xg|pequen[ao]?|m[eé]di[ao]?|grande|padr[aã]o|mini|executiv[ao]?|individual|fam[ií]lia|\d+\s*(g|kg|ml|l))($|\s|\))/i;

function normalizeMatchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function getMenuItemVariantOptions(
  item: MenuItem,
): MenuItemVariantOption[] {
  const groups = item.addonGroups ?? [];
  if (groups.length === 0) return [];
  const basePrice = item.promoPrice ?? item.price;
  const savedMap = item.variantTechnicalSheets ?? {};

  const scoredGroups = groups
    .filter((group) => group.options.length > 0)
    .map((group, idx) => {
      const hasSaved = group.options.some(
        (opt) => (savedMap[opt.id]?.length ?? 0) > 0,
      );
      const isSingleChoice = group.maxSelect === 1;
      const titleLooksLikeSize = SIZE_GROUP_TITLE_RE.test(group.title);
      const optionsLookLikeSize = group.options.some((opt) =>
        SIZE_OPTION_NAME_RE.test(opt.name),
      );
      const hasPricedOption = group.options.some((opt) => opt.price > 0);
      const isSizeGroup =
        titleLooksLikeSize ||
        (isSingleChoice && optionsLookLikeSize) ||
        (isSingleChoice && group.required && hasPricedOption);
      const include = isSizeGroup || isSingleChoice || hasSaved;
      const priority = titleLooksLikeSize
        ? 0
        : isSizeGroup
          ? 1
          : hasSaved
            ? 2
            : group.required
              ? 3
              : 4;
      return { group, idx, isSizeGroup, include, priority };
    })
    .filter((entry) => entry.include)
    .sort((a, b) => a.priority - b.priority || a.idx - b.idx);

  const result: MenuItemVariantOption[] = [];
  for (const entry of scoredGroups) {
    for (const opt of entry.group.options) {
      result.push({
        optionId: opt.id,
        optionName: opt.name,
        groupId: entry.group.id,
        groupTitle: entry.group.title,
        priceDelta: opt.price,
        salePrice: Number((basePrice + opt.price).toFixed(2)),
        isSizeGroup: entry.isSizeGroup,
      });
    }
  }
  return result;
}

export function convertStockUnit(
  qty: number,
  fromUnit: StockUnit,
  toUnit: StockUnit,
): number {
  if (fromUnit === toUnit) return qty;
  if (fromUnit === 'g' && toUnit === 'kg') return qty / 1000;
  if (fromUnit === 'kg' && toUnit === 'g') return qty * 1000;
  if (fromUnit === 'ml' && toUnit === 'L') return qty / 1000;
  if (fromUnit === 'L' && toUnit === 'ml') return qty * 1000;
  return qty;
}

export function getCompatibleUnits(baseUnit: StockUnit): StockUnit[] {
  if (baseUnit === 'kg' || baseUnit === 'g') return ['g', 'kg'];
  if (baseUnit === 'L' || baseUnit === 'ml') return ['ml', 'L'];
  return ['un'];
}

export function calculateSheetCmv(
  sheet: TechnicalSheetIngredient[],
  ingredients: StockIngredient[],
): number {
  return sheet.reduce((sum, line) => {
    const ing = ingredients.find((i) => i.id === line.ingredientId);
    if (!ing) return sum;
    const qtyInBase = convertStockUnit(line.quantity, line.unit, ing.unit);
    return sum + qtyInBase * ing.unitCost;
  }, 0);
}

export function hasMenuItemDirectCost(item: MenuItem): boolean {
  return (
    typeof item.directCost === 'number' &&
    Number.isFinite(item.directCost) &&
    item.directCost > 0
  );
}

export function hasMenuItemTechnicalSheet(item: MenuItem): boolean {
  if ((item.technicalSheet?.length ?? 0) > 0) return true;
  if (item.variantTechnicalSheets) {
    return Object.values(item.variantTechnicalSheets).some(
      (sheet) => Array.isArray(sheet) && sheet.length > 0,
    );
  }
  return false;
}

export function hasMenuItemCostConfig(item: MenuItem): boolean {
  return hasMenuItemTechnicalSheet(item) || hasMenuItemDirectCost(item);
}

export function resolveOrderItemTechnicalSheet(
  menuItem: MenuItem | undefined,
  selectedAddons?: SelectedAddon[],
): { sheet: TechnicalSheetIngredient[]; variantLabel?: string } {
  if (!menuItem) return { sheet: [] };

  const variantMap = menuItem.variantTechnicalSheets;
  if (variantMap && selectedAddons && selectedAddons.length > 0) {
    // 1. Direct match by optionId
    for (const addon of selectedAddons) {
      const candidate = variantMap[addon.optionId];
      if (Array.isArray(candidate) && candidate.length > 0) {
        return { sheet: candidate, variantLabel: addon.optionName };
      }
    }
    // 2. Fallback match by normalized option name (e.g. orders from WhatsApp Bot)
    const allOptions = (menuItem.addonGroups ?? []).flatMap((g) => g.options);
    for (const addon of selectedAddons) {
      const targetName = normalizeMatchText(addon.optionName);
      if (!targetName) continue;
      const matchedOpt = allOptions.find(
        (opt) => normalizeMatchText(opt.name) === targetName,
      );
      if (matchedOpt) {
        const candidate = variantMap[matchedOpt.id];
        if (Array.isArray(candidate) && candidate.length > 0) {
          return { sheet: candidate, variantLabel: addon.optionName };
        }
      }
    }
  }

  if ((menuItem.technicalSheet?.length ?? 0) > 0) {
    return { sheet: menuItem.technicalSheet ?? [] };
  }

  // Fallback if only variant sheets exist and no specific addon matched
  if (variantMap) {
    for (const candidate of Object.values(variantMap)) {
      if (Array.isArray(candidate) && candidate.length > 0) {
        return { sheet: candidate };
      }
    }
  }

  return { sheet: [] };
}

export function calculateItemCmv(
  item: MenuItem,
  ingredients: StockIngredient[],
  selectedAddons?: SelectedAddon[],
): number {
  const { sheet } = resolveOrderItemTechnicalSheet(item, selectedAddons);
  if (sheet.length > 0) {
    return calculateSheetCmv(sheet, ingredients);
  }
  if (hasMenuItemDirectCost(item)) {
    return item.directCost as number;
  }
  return 0;
}

export function formatStockQty(qty: number, unit: StockUnit): string {
  const decimals = unit === 'un' ? 0 : unit === 'kg' || unit === 'L' ? 3 : 0;
  return `${qty.toLocaleString('pt-BR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })} ${unit}`;
}

export function applyOrderStockDeduction(params: {
  order: Order;
  menuItems: MenuItem[];
  ingredients: StockIngredient[];
  nowIso?: string;
}): {
  ingredients: StockIngredient[];
  newMovements: StockMovement[];
  deducted: boolean;
} {
  const { order, menuItems, ingredients } = params;
  const nowIso = params.nowIso ?? new Date().toISOString();

  if (order.stockDeducted || order.status === 'cancelado') {
    return { ingredients, newMovements: [], deducted: false };
  }

  const requiredByIngredient = new Map<
    string,
    { qty: number; itemLabels: Set<string> }
  >();

  for (const orderItem of order.items) {
    const menuItem = menuItems.find((m) => m.id === orderItem.menuItemId);
    const { sheet, variantLabel } = resolveOrderItemTechnicalSheet(
      menuItem,
      orderItem.selectedAddons,
    );
    const labelSuffix = variantLabel ? ` (${variantLabel})` : '';
    for (const line of sheet) {
      const ing = ingredients.find((i) => i.id === line.ingredientId);
      if (!ing) continue;
      const qtyInBase = convertStockUnit(
        line.quantity * orderItem.quantity,
        line.unit,
        ing.unit,
      );
      if (qtyInBase <= 0) continue;
      const existing = requiredByIngredient.get(ing.id) ?? {
        qty: 0,
        itemLabels: new Set<string>(),
      };
      existing.qty += qtyInBase;
      existing.itemLabels.add(`${orderItem.quantity}x ${orderItem.name}${labelSuffix}`);
      requiredByIngredient.set(ing.id, existing);
    }
  }

  if (requiredByIngredient.size === 0) {
    return { ingredients, newMovements: [], deducted: false };
  }

  const newMovements: StockMovement[] = [];
  let seq = 0;

  const updatedIngredients = ingredients.map((ing) => {
    const req = requiredByIngredient.get(ing.id);
    if (!req) return ing;
    seq += 1;
    const previousQty = Number(ing.currentQty.toFixed(4));
    const deductedQty = Number(req.qty.toFixed(4));
    const newQty = Math.max(0, Number((previousQty - deductedQty).toFixed(4)));

    newMovements.push({
      id: `mov-${order.orderNumber}-${ing.id}-${Date.now()}-${seq}`,
      ingredientId: ing.id,
      ingredientName: ing.name,
      type: 'saida_pedido',
      quantity: deductedQty,
      unit: ing.unit,
      previousQty,
      newQty,
      reason: `Baixa automática · Pedido #${order.orderNumber} (${[...req.itemLabels].join(', ')})`,
      orderNumber: order.orderNumber,
      createdAt: nowIso,
    });

    return {
      ...ing,
      currentQty: newQty,
      updatedAt: nowIso,
    };
  });

  return {
    ingredients: updatedIngredients,
    newMovements,
    deducted: newMovements.length > 0,
  };
}

export function reverseOrderStockDeduction(params: {
  order: Order;
  ingredients: StockIngredient[];
  stockMovements: StockMovement[];
  nowIso?: string;
}): {
  ingredients: StockIngredient[];
  newMovements: StockMovement[];
  reversed: boolean;
} {
  const { order, ingredients, stockMovements } = params;
  const nowIso = params.nowIso ?? new Date().toISOString();

  if (!order.stockDeducted) {
    return { ingredients, newMovements: [], reversed: false };
  }

  const orderDeductions = stockMovements.filter(
    (m) => m.orderNumber === order.orderNumber && m.type === 'saida_pedido',
  );

  if (orderDeductions.length === 0) {
    return { ingredients, newMovements: [], reversed: false };
  }

  const restoreMap = new Map<string, number>();
  for (const mov of orderDeductions) {
    restoreMap.set(
      mov.ingredientId,
      (restoreMap.get(mov.ingredientId) ?? 0) + mov.quantity,
    );
  }

  const newMovements: StockMovement[] = [];
  let seq = 0;

  const updatedIngredients = ingredients.map((ing) => {
    const qtyToRestore = restoreMap.get(ing.id);
    if (!qtyToRestore) return ing;
    seq += 1;
    const previousQty = Number(ing.currentQty.toFixed(4));
    const restoredQty = Number(qtyToRestore.toFixed(4));
    const newQty = Number((previousQty + restoredQty).toFixed(4));

    newMovements.push({
      id: `mov-est-${order.orderNumber}-${ing.id}-${Date.now()}-${seq}`,
      ingredientId: ing.id,
      ingredientName: ing.name,
      type: 'estorno',
      quantity: restoredQty,
      unit: ing.unit,
      previousQty,
      newQty,
      reason: `Estorno automático · Pedido #${order.orderNumber} cancelado`,
      orderNumber: order.orderNumber,
      createdAt: nowIso,
    });

    return {
      ...ing,
      currentQty: newQty,
      updatedAt: nowIso,
    };
  });

  return {
    ingredients: updatedIngredients,
    newMovements,
    reversed: newMovements.length > 0,
  };
}

export function previewWasteDeduction(params: {
  targetType: WasteTargetType;
  targetId: string;
  quantity: number;
  unit?: StockUnit;
  menuItems: MenuItem[];
  ingredients: StockIngredient[];
}): {
  targetName: string;
  unitLabel: string;
  affectedIngredients: WasteAffectedIngredient[];
  estimatedCost: number;
} {
  const { targetType, targetId, quantity, unit, menuItems, ingredients } = params;
  if (!targetId || !Number.isFinite(quantity) || quantity <= 0) {
    return {
      targetName: '',
      unitLabel: unit ?? 'un',
      affectedIngredients: [],
      estimatedCost: 0,
    };
  }

  if (targetType === 'insumo') {
    const ing = ingredients.find((i) => i.id === targetId);
    if (!ing) {
      return {
        targetName: '',
        unitLabel: unit ?? 'un',
        affectedIngredients: [],
        estimatedCost: 0,
      };
    }
    const chosenUnit = unit ?? ing.unit;
    const qtyInBase = Number(
      convertStockUnit(quantity, chosenUnit, ing.unit).toFixed(4),
    );
    const estimatedCost = Number((qtyInBase * ing.unitCost).toFixed(2));
    return {
      targetName: ing.name,
      unitLabel: chosenUnit,
      affectedIngredients: [
        {
          ingredientId: ing.id,
          ingredientName: ing.name,
          quantity: qtyInBase,
          unit: ing.unit,
          estimatedCost,
        },
      ],
      estimatedCost,
    };
  }

  const menuItem = menuItems.find((m) => m.id === targetId);
  if (!menuItem) {
    return {
      targetName: '',
      unitLabel: 'un',
      affectedIngredients: [],
      estimatedCost: 0,
    };
  }

  const { sheet } = resolveOrderItemTechnicalSheet(menuItem);
  const agg = new Map<string, number>();
  for (const line of sheet) {
    const ing = ingredients.find((i) => i.id === line.ingredientId);
    if (!ing) continue;
    const qtyInBase = convertStockUnit(line.quantity * quantity, line.unit, ing.unit);
    if (qtyInBase <= 0) continue;
    agg.set(ing.id, (agg.get(ing.id) ?? 0) + qtyInBase);
  }

  const affectedIngredients: WasteAffectedIngredient[] = [];
  let totalCost = 0;

  for (const [ingredientId, qty] of agg.entries()) {
    const ing = ingredients.find((i) => i.id === ingredientId);
    if (!ing) continue;
    const roundedQty = Number(qty.toFixed(4));
    const lineCost = Number((roundedQty * ing.unitCost).toFixed(2));
    totalCost += lineCost;
    affectedIngredients.push({
      ingredientId: ing.id,
      ingredientName: ing.name,
      quantity: roundedQty,
      unit: ing.unit,
      estimatedCost: lineCost,
    });
  }

  const finalCost =
    totalCost > 0
      ? totalCost
      : hasMenuItemDirectCost(menuItem)
        ? (menuItem.directCost as number) * quantity
        : 0;

  return {
    targetName: menuItem.name,
    unitLabel: quantity === 1 ? 'porção' : 'porções',
    affectedIngredients,
    estimatedCost: Number(finalCost.toFixed(2)),
  };
}

export function applyWasteStockDeduction(params: {
  targetType: WasteTargetType;
  targetId: string;
  quantity: number;
  unit?: StockUnit;
  reason: WasteReason;
  employeeName: string;
  notes?: string;
  menuItems: MenuItem[];
  ingredients: StockIngredient[];
  nowIso?: string;
}): {
  wasteLog: WasteLog;
  ingredients: StockIngredient[];
  newMovements: StockMovement[];
  deducted: boolean;
} {
  const {
    targetType,
    targetId,
    quantity,
    unit,
    reason,
    employeeName,
    notes,
    menuItems,
    ingredients,
  } = params;
  const nowIso = params.nowIso ?? new Date().toISOString();

  const preview = previewWasteDeduction({
    targetType,
    targetId,
    quantity,
    unit,
    menuItems,
    ingredients,
  });

  const deductionMap = new Map<string, number>();
  for (const item of preview.affectedIngredients) {
    deductionMap.set(item.ingredientId, item.quantity);
  }

  const newMovements: StockMovement[] = [];
  let seq = 0;
  const reasonLabel = WASTE_REASON_LABEL[reason] ?? reason;
  const cleanEmployee = employeeName.trim() || 'Cozinha';
  const cleanNotes = notes?.trim();

  const updatedIngredients = ingredients.map((ing) => {
    const deductQty = deductionMap.get(ing.id);
    if (!deductQty || deductQty <= 0) return ing;
    seq += 1;
    const previousQty = Number(ing.currentQty.toFixed(4));
    const newQty = Math.max(0, Number((previousQty - deductQty).toFixed(4)));

    newMovements.push({
      id: `mov-waste-${ing.id}-${Date.now()}-${seq}`,
      ingredientId: ing.id,
      ingredientName: ing.name,
      type: 'desperdicio',
      quantity: deductQty,
      unit: ing.unit,
      previousQty,
      newQty,
      reason: `Descarte (${cleanEmployee}) · ${reasonLabel} · ${preview.targetName}${
        cleanNotes ? ` (${cleanNotes})` : ''
      }`,
      createdAt: nowIso,
    });

    return {
      ...ing,
      currentQty: newQty,
      updatedAt: nowIso,
    };
  });

  const wasteLog: WasteLog = {
    id: `waste-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    targetType,
    targetId,
    targetName: preview.targetName || 'Item não encontrado',
    quantity,
    unitLabel: preview.unitLabel,
    reason,
    employeeName: cleanEmployee,
    notes: cleanNotes || undefined,
    estimatedCost: preview.estimatedCost,
    stockDeducted: newMovements.length > 0,
    affectedIngredients: preview.affectedIngredients,
    createdAt: nowIso,
  };

  return {
    wasteLog,
    ingredients: updatedIngredients,
    newMovements,
    deducted: newMovements.length > 0,
  };
}
