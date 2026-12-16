'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Layers,
  Package,
  PackagePlus,
  Pencil,
  Plus,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { ReceiptStockScannerModal } from '@/components/ReceiptStockScannerModal';
import { formatCurrencyBRL, formatDateTimeBR } from '@/lib/formatters';
import {
  calculateItemCmv,
  calculateSheetCmv,
  convertStockUnit,
  formatStockQty,
  getCompatibleUnits,
  getMenuItemVariantOptions,
  hasMenuItemCostConfig,
  hasMenuItemDirectCost,
} from '@/lib/stock-engine';
import type {
  DeliveryStoreState,
  FinancialEntry,
  StockIngredient,
  StockMovement,
  StockUnit,
  TechnicalSheetIngredient,
} from '@/types/delivery';

interface StockTechnicalSheetSectionProps {
  state: DeliveryStoreState;
  onUpdateTechnicalSheet: (
    menuItemId: string,
    technicalSheet: TechnicalSheetIngredient[],
    variantOptionId?: string | null,
  ) => void;
  onUpdateDirectCost: (menuItemId: string, directCost: number | undefined) => void;
  onAddIngredient: (
    ingredient: StockIngredient,
    movement?: StockMovement | null,
  ) => void;
  onUpdateIngredient: (
    id: string,
    updates: Partial<StockIngredient>,
    movement?: StockMovement | null,
  ) => void;
  onDeleteIngredient: (id: string) => void;
  onAdjustStock: (
    ingredientId: string,
    movementType: 'entrada' | 'ajuste',
    quantity: number,
    reason: string,
  ) => Promise<void>;
  onApplyReceiptBatch?: (payload: {
    ingredients: StockIngredient[];
    newMovements: StockMovement[];
    financialEntry: FinancialEntry | null;
  }) => void;
}

export function StockTechnicalSheetSection({
  state,
  onUpdateTechnicalSheet,
  onUpdateDirectCost,
  onAddIngredient,
  onUpdateIngredient,
  onDeleteIngredient,
  onAdjustStock,
  onApplyReceiptBatch,
}: StockTechnicalSheetSectionProps) {
  const [activeTab, setActiveTab] = useState<'fichas' | 'estoque' | 'movimentos'>(
    'fichas',
  );
  const [receiptModalOpen, setReceiptModalOpen] = useState(false);
  const [receiptSuccessMsg, setReceiptSuccessMsg] = useState<string | null>(null);

  // Ficha técnica state
  const [dishSearch, setDishSearch] = useState('');
  const [selectedItemId, setSelectedItemId] = useState<string>(
    state.menuItems[0]?.id ?? '',
  );
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);
  const selectedItem =
    state.menuItems.find((i) => i.id === selectedItemId) ?? state.menuItems[0];

  const selectedItemVariants = useMemo(
    () => (selectedItem ? getMenuItemVariantOptions(selectedItem) : []),
    [selectedItem],
  );

  const activeVariant = useMemo(
    () =>
      selectedVariantId
        ? selectedItemVariants.find((v) => v.optionId === selectedVariantId) ?? null
        : null,
    [selectedItemVariants, selectedVariantId],
  );

  const savedSheetForSelection = useMemo(() => {
    if (!selectedItem) return [];
    if (activeVariant) {
      return selectedItem.variantTechnicalSheets?.[activeVariant.optionId] ?? [];
    }
    return selectedItem.technicalSheet ?? [];
  }, [selectedItem, activeVariant]);

  const [draftSheet, setDraftSheet] = useState<TechnicalSheetIngredient[]>(
    savedSheetForSelection,
  );
  const [addIngId, setAddIngId] = useState<string>(
    state.ingredients[0]?.id ?? '',
  );
  const [addQty, setAddQty] = useState<string>('100');
  const [addUnit, setAddUnit] = useState<StockUnit>('g');
  const [sheetSavedFeedback, setSheetSavedFeedback] = useState(false);

  // Direct cost (ready-to-sell / resale product without recipe)
  const [directCostInput, setDirectCostInput] = useState<string>(
    selectedItem?.directCost ? String(selectedItem.directCost) : '',
  );
  const [directCostSavedFeedback, setDirectCostSavedFeedback] = useState(false);
  const [linkingResaleStock, setLinkingResaleStock] = useState(false);

  // Stock table & ingredient create/edit/delete state
  const [stockSearch, setStockSearch] = useState('');
  const [onlyLowStock, setOnlyLowStock] = useState(false);
  const [showNewIngForm, setShowNewIngForm] = useState(false);
  const [editingIngId, setEditingIngId] = useState<string | null>(null);
  const [confirmDeleteIngId, setConfirmDeleteIngId] = useState<string | null>(null);
  const [newIngName, setNewIngName] = useState('');
  const [newIngCategory, setNewIngCategory] = useState('Proteínas');
  const [newIngUnit, setNewIngUnit] = useState<StockUnit>('kg');
  const [newIngQty, setNewIngQty] = useState('10');
  const [newIngMin, setNewIngMin] = useState('3');
  const [newIngCost, setNewIngCost] = useState('25');

  // Inline restock / adjust state
  const [adjustingId, setAdjustingId] = useState<string | null>(null);
  const [adjustType, setAdjustType] = useState<'entrada' | 'ajuste'>('entrada');
  const [adjustQty, setAdjustQty] = useState('');
  const [adjustReason, setAdjustReason] = useState('');

  useEffect(() => {
    setDraftSheet(savedSheetForSelection);
    setSheetSavedFeedback(false);
  }, [selectedItem?.id, activeVariant?.optionId, savedSheetForSelection]);

  useEffect(() => {
    setDirectCostInput(
      selectedItem?.directCost ? String(selectedItem.directCost) : '',
    );
    setDirectCostSavedFeedback(false);
  }, [selectedItem?.id, selectedItem?.directCost]);

  useEffect(() => {
    const ing = state.ingredients.find((i) => i.id === addIngId);
    if (ing) {
      const units = getCompatibleUnits(ing.unit);
      if (!units.includes(addUnit)) {
        setAddUnit(units[0]);
      }
    } else if (state.ingredients[0]) {
      setAddIngId(state.ingredients[0].id);
    }
  }, [addIngId, addUnit, state.ingredients]);

  const filteredMenuItems = useMemo(() => {
    const q = dishSearch.trim().toLowerCase();
    if (!q) return state.menuItems;
    return state.menuItems.filter((item) => {
      if (item.name.toLowerCase().includes(q)) return true;
      return getMenuItemVariantOptions(item).some((opt) =>
        opt.optionName.toLowerCase().includes(q),
      );
    });
  }, [state.menuItems, dishSearch]);

  const linkedCount = state.menuItems.filter((m) =>
    hasMenuItemCostConfig(m),
  ).length;

  const lowStockIngredients = state.ingredients.filter(
    (i) => i.currentQty <= i.minQty,
  );

  const avgCmvPercent = useMemo(() => {
    const valid = state.menuItems.filter((m) => hasMenuItemCostConfig(m));
    if (valid.length === 0) return 0;
    const totalPct = valid.reduce((sum, m) => {
      const sale = m.promoPrice ?? m.price;
      const cmv = calculateItemCmv(m, state.ingredients);
      return sum + (sale > 0 ? (cmv / sale) * 100 : 0);
    }, 0);
    return totalPct / valid.length;
  }, [state.menuItems, state.ingredients]);

  const draftCmv = useMemo(
    () => calculateSheetCmv(draftSheet, state.ingredients),
    [draftSheet, state.ingredients],
  );

  const parsedDirectCost = useMemo(() => {
    const cleaned = Number(directCostInput.replace(',', '.'));
    return Number.isFinite(cleaned) && cleaned > 0 ? cleaned : 0;
  }, [directCostInput]);

  const isUsingDirectCost =
    !activeVariant && draftSheet.length === 0 && parsedDirectCost > 0;
  const effectiveCmv = isUsingDirectCost ? parsedDirectCost : draftCmv;

  const selectedSalePrice = selectedItem
    ? activeVariant
      ? activeVariant.salePrice
      : selectedItem.promoPrice ?? selectedItem.price
    : 0;
  const draftMarginValue = selectedSalePrice - effectiveCmv;
  const draftMarginPct =
    selectedSalePrice > 0 ? (draftMarginValue / selectedSalePrice) * 100 : 0;

  const copySourceTemplate = useMemo(() => {
    if (!selectedItem || !activeVariant) return null;
    if ((selectedItem.technicalSheet?.length ?? 0) > 0) {
      return {
        label: 'Ficha Base',
        sheet: selectedItem.technicalSheet ?? [],
      };
    }
    for (const opt of selectedItemVariants) {
      if (opt.optionId === activeVariant.optionId) continue;
      const candidate = selectedItem.variantTechnicalSheets?.[opt.optionId];
      if (candidate && candidate.length > 0) {
        return {
          label: opt.optionName,
          sheet: candidate,
        };
      }
    }
    return null;
  }, [selectedItem, activeVariant, selectedItemVariants]);

  const filteredIngredients = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    return state.ingredients.filter((ing) => {
      if (onlyLowStock && ing.currentQty > ing.minQty) return false;
      if (!q) return true;
      return (
        ing.name.toLowerCase().includes(q) ||
        ing.category.toLowerCase().includes(q)
      );
    });
  }, [state.ingredients, stockSearch, onlyLowStock]);

  const handleSelectDish = (itemId: string, variantId: string | null = null) => {
    setSelectedItemId(itemId);
    setSelectedVariantId(variantId);
    setSheetSavedFeedback(false);
  };

  const handleCopySheetWithMultiplier = (multiplier: number) => {
    if (!copySourceTemplate) return;
    const copied = copySourceTemplate.sheet.map((line) => ({
      ...line,
      quantity:
        line.unit === 'un'
          ? Math.max(1, Math.round(line.quantity * multiplier))
          : Number((line.quantity * multiplier).toFixed(2)),
    }));
    setDraftSheet(copied);
    setSheetSavedFeedback(false);
  };

  const handleAddLineToSheet = (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Math.max(0.001, Number(addQty) || 0);
    if (!addIngId || qty <= 0) return;

    setDraftSheet((prev) => {
      const exists = prev.find((l) => l.ingredientId === addIngId);
      if (exists) {
        return prev.map((l) =>
          l.ingredientId === addIngId
            ? { ...l, quantity: qty, unit: addUnit }
            : l,
        );
      }
      return [...prev, { ingredientId: addIngId, quantity: qty, unit: addUnit }];
    });
    setSheetSavedFeedback(false);
  };

  const handleSaveSheet = () => {
    if (!selectedItem) return;
    onUpdateTechnicalSheet(
      selectedItem.id,
      draftSheet,
      activeVariant?.optionId ?? null,
    );
    setSheetSavedFeedback(true);
    setTimeout(() => setSheetSavedFeedback(false), 3000);
  };

  const handleSaveDirectCost = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selectedItem) return;
    const cleanCost = parsedDirectCost > 0 ? Number(parsedDirectCost.toFixed(4)) : undefined;
    onUpdateDirectCost(selectedItem.id, cleanCost);
    setDirectCostSavedFeedback(true);
    setTimeout(() => setDirectCostSavedFeedback(false), 3000);
  };

  const handleClearDirectCost = () => {
    if (!selectedItem) return;
    setDirectCostInput('');
    onUpdateDirectCost(selectedItem.id, undefined);
  };

  const handleQuickLinkResaleStock = async () => {
    if (!selectedItem || linkingResaleStock) return;
    setLinkingResaleStock(true);
    try {
      const unitCost =
        parsedDirectCost > 0
          ? Number(parsedDirectCost.toFixed(4))
          : selectedItem.directCost ?? 0;
      const normalizedTarget = selectedItem.name.trim().toLowerCase();
      let targetIng = state.ingredients.find(
        (i) => i.name.trim().toLowerCase() === normalizedTarget && i.unit === 'un',
      );

      if (!targetIng) {
        const cat = state.categories.find((c) => c.id === selectedItem.categoryId);
        const payload = {
          action: 'create_ingredient',
          name: selectedItem.name.trim(),
          category: cat?.name || 'Bebidas / Revenda',
          unit: 'un' as StockUnit,
          currentQty: 0,
          minQty: 6,
          unitCost,
        };
        const res = await fetch('/api/stock', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }).catch(() => null);
        const data = res
          ? ((await res.json()) as {
              ok: boolean;
              ingredient?: StockIngredient;
              movement?: StockMovement | null;
            })
          : null;

        if (data?.ok && data.ingredient) {
          targetIng = data.ingredient;
          onAddIngredient(data.ingredient, data.movement);
        } else {
          targetIng = {
            id: `ing-${Date.now()}`,
            name: payload.name,
            category: payload.category,
            unit: 'un',
            currentQty: 0,
            minQty: 6,
            unitCost,
            updatedAt: new Date().toISOString(),
          };
          onAddIngredient(targetIng, null);
        }
      }

      const nextSheet: TechnicalSheetIngredient[] = [
        { ingredientId: targetIng.id, quantity: 1, unit: 'un' },
      ];
      setDraftSheet(nextSheet);
      onUpdateTechnicalSheet(selectedItem.id, nextSheet, null);
      setSheetSavedFeedback(true);
      setTimeout(() => setSheetSavedFeedback(false), 3000);
    } finally {
      setLinkingResaleStock(false);
    }
  };

  const resetIngForm = () => {
    setEditingIngId(null);
    setNewIngName('');
    setNewIngCategory('Proteínas');
    setNewIngUnit('kg');
    setNewIngQty('10');
    setNewIngMin('3');
    setNewIngCost('25');
    setShowNewIngForm(false);
  };

  const openNewIngForm = () => {
    if (showNewIngForm && !editingIngId) {
      resetIngForm();
      return;
    }
    setEditingIngId(null);
    setNewIngName('');
    setNewIngCategory('Proteínas');
    setNewIngUnit('kg');
    setNewIngQty('10');
    setNewIngMin('3');
    setNewIngCost('25');
    setShowNewIngForm(true);
  };

  const openEditIngForm = (ing: StockIngredient) => {
    setEditingIngId(ing.id);
    setNewIngName(ing.name);
    setNewIngCategory(ing.category);
    setNewIngUnit(ing.unit);
    setNewIngQty(String(ing.currentQty));
    setNewIngMin(String(ing.minQty));
    setNewIngCost(String(ing.unitCost));
    setShowNewIngForm(true);
    setAdjustingId(null);
    setConfirmDeleteIngId(null);
  };

  const handleSaveIngredientForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newIngName.trim()) return;

    const cleanName = newIngName.trim();
    const cleanCategory = newIngCategory.trim() || 'Insumos Gerais';
    const cleanQty = Math.max(0, Number(newIngQty) || 0);
    const cleanMin = Math.max(0, Number(newIngMin) || 0);
    const cleanCost = Math.max(0, Number(newIngCost) || 0);

    if (editingIngId) {
      const updates: Partial<StockIngredient> = {
        name: cleanName,
        category: cleanCategory,
        unit: newIngUnit,
        currentQty: cleanQty,
        minQty: cleanMin,
        unitCost: cleanCost,
      };
      const res = await fetch('/api/stock', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_ingredient',
          id: editingIngId,
          updates,
        }),
      }).catch(() => null);
      const data = res
        ? ((await res.json()) as {
            ok: boolean;
            ingredient?: StockIngredient;
            movement?: StockMovement | null;
          })
        : null;

      onUpdateIngredient(
        editingIngId,
        data?.ingredient ?? updates,
        data?.movement ?? null,
      );
      resetIngForm();
      return;
    }

    const payload = {
      action: 'create_ingredient',
      name: cleanName,
      category: cleanCategory,
      unit: newIngUnit,
      currentQty: cleanQty,
      minQty: cleanMin,
      unitCost: cleanCost,
    };

    const res = await fetch('/api/stock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => null);

    const data = res
      ? ((await res.json()) as {
          ok: boolean;
          ingredient?: StockIngredient;
          movement?: StockMovement | null;
        })
      : null;

    if (data?.ok && data.ingredient) {
      onAddIngredient(data.ingredient, data.movement);
    } else {
      const now = new Date().toISOString();
      const ing: StockIngredient = {
        id: `ing-${Date.now()}`,
        name: payload.name,
        category: payload.category,
        unit: payload.unit,
        currentQty: payload.currentQty,
        minQty: payload.minQty,
        unitCost: payload.unitCost,
        updatedAt: now,
      };
      onAddIngredient(
        ing,
        payload.currentQty > 0
          ? {
              id: `mov-init-${Date.now()}`,
              ingredientId: ing.id,
              ingredientName: ing.name,
              type: 'entrada',
              quantity: payload.currentQty,
              unit: ing.unit,
              previousQty: 0,
              newQty: payload.currentQty,
              reason: 'Saldo inicial de cadastro',
              createdAt: now,
            }
          : null,
      );
    }

    resetIngForm();
  };

  const countIngredientUsage = (ingredientId: string): number => {
    let count = 0;
    for (const item of state.menuItems) {
      if (item.technicalSheet?.some((l) => l.ingredientId === ingredientId)) {
        count += 1;
      }
      if (item.variantTechnicalSheets) {
        for (const sheet of Object.values(item.variantTechnicalSheets)) {
          if (sheet.some((l) => l.ingredientId === ingredientId)) {
            count += 1;
          }
        }
      }
    }
    return count;
  };

  const handleApplyAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustingId) return;
    const qty = Number(adjustQty);
    if (!Number.isFinite(qty) || qty < 0) return;

    await onAdjustStock(
      adjustingId,
      adjustType,
      qty,
      adjustReason.trim() ||
        (adjustType === 'entrada'
          ? 'Entrada de fornecedor'
          : 'Ajuste manual de inventário'),
    );
    setAdjustingId(null);
    setAdjustQty('');
    setAdjustReason('');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
            Ficha Técnica e Estoque Automático
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Vincule insumos e quantidades a cada prato do cardápio. Toda saída de pedido dá baixa automática no estoque.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setReceiptModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg whitespace-nowrap transition-colors"
          >
            <Camera className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Entrada por Foto (Cupom/NF)</span>
          </button>

          <div
            role="tablist"
            aria-label="Seções de ficha técnica e estoque"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
          >
            {(
              [
                { id: 'fichas', label: 'Fichas Técnicas' },
                { id: 'estoque', label: 'Estoque de Insumos' },
                { id: 'movimentos', label: 'Baixas e Movimentações' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  activeTab === tab.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {receiptSuccessMsg && (
        <div className="px-4 py-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl flex items-center justify-between gap-3 text-xs text-emerald-900 dark:text-emerald-200">
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{receiptSuccessMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setReceiptSuccessMsg(null)}
            className="font-semibold underline"
          >
            Fechar
          </button>
        </div>
      )}

      {lowStockIngredients.length > 0 && (
        <div className="px-4 py-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              Alerta de reposição: {lowStockIngredients.length}{' '}
              {lowStockIngredients.length === 1
                ? 'insumo está abaixo do estoque mínimo'
                : 'insumos estão abaixo do estoque mínimo'}{' '}
              ({lowStockIngredients.map((i) => i.name).join(', ')}).
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setActiveTab('estoque');
              setOnlyLowStock(true);
            }}
            className="font-semibold underline self-start sm:self-auto whitespace-nowrap"
          >
            Ver itens críticos
          </button>
        </div>
      )}

      <section
        aria-label="Indicadores de ficha técnica e estoque"
        className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800"
      >
        <div className="p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Itens Custead. (Ficha / Direto)
          </p>
          <p className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
            {linkedCount}/{state.menuItems.length}
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Insumos Cadastrados
          </p>
          <p className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
            {state.ingredients.length}
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            CMV Médio do Cardápio
          </p>
          <p className="mt-1 text-2xl font-bold font-mono-tabular text-brand-600 dark:text-brand-400">
            {avgCmvPercent.toFixed(1)}%
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Insumos em Alerta
          </p>
          <p
            className={`mt-1 text-2xl font-bold font-mono-tabular ${
              lowStockIngredients.length > 0
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {lowStockIngredients.length}
          </p>
        </div>
      </section>

      {activeTab === 'fichas' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <section className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Itens do Cardápio ({state.menuItems.length})
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Selecione um prato ou clique direto no tamanho da marmita para editar sua ficha técnica.
                </p>
              </div>
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={dishSearch}
                  onChange={(e) => setDishSearch(e.target.value)}
                  placeholder="Buscar prato ou tamanho..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
              </div>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[680px] overflow-y-auto">
              {filteredMenuItems.map((item) => {
                const isSelected = selectedItem?.id === item.id;
                const salePrice = item.promoPrice ?? item.price;
                const cmv = calculateItemCmv(item, state.ingredients);
                const sheetCount = item.technicalSheet?.length ?? 0;
                const variants = getMenuItemVariantOptions(item);
                const sizeVariants = variants.filter((v) => v.isSizeGroup);
                const previewVariants =
                  sizeVariants.length > 0 ? sizeVariants : variants;
                const configuredVariantsCount = variants.filter(
                  (v) =>
                    (item.variantTechnicalSheets?.[v.optionId]?.length ?? 0) > 0,
                ).length;

                return (
                  <div
                    key={item.id}
                    className={`px-5 py-3.5 transition-colors ${
                      isSelected
                        ? 'bg-brand-50/70 dark:bg-brand-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectDish(item.id, null)}
                      className="w-full text-left flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p
                          className={`text-sm font-semibold truncate ${
                            isSelected
                              ? 'text-brand-800 dark:text-brand-300'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {item.name}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                          {sheetCount > 0 ? (
                            `${sheetCount} ${sheetCount === 1 ? 'insumo base' : 'insumos base'}`
                          ) : configuredVariantsCount === 0 &&
                            hasMenuItemDirectCost(item) ? (
                            <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                              Produto pronto (custo direto)
                            </span>
                          ) : (
                            'Sem ficha base'
                          )}
                          {configuredVariantsCount > 0
                            ? ` · ${configuredVariantsCount} ${
                                configuredVariantsCount === 1
                                  ? 'tamanho configurado'
                                  : 'tamanhos configurados'
                              }`
                            : ''}{' '}
                          · CMV {formatCurrencyBRL(cmv)}
                        </p>
                      </div>
                      <span className="text-xs font-mono-tabular font-bold text-slate-900 dark:text-white whitespace-nowrap">
                        {formatCurrencyBRL(salePrice)}
                      </span>
                    </button>

                    {previewVariants.length > 0 && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {previewVariants.map((opt) => {
                          const optSheetLen =
                            item.variantTechnicalSheets?.[opt.optionId]?.length ??
                            0;
                          const isThisVariantSelected =
                            isSelected && activeVariant?.optionId === opt.optionId;
                          return (
                            <button
                              key={opt.optionId}
                              type="button"
                              onClick={() =>
                                handleSelectDish(item.id, opt.optionId)
                              }
                              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                                isThisVariantSelected
                                  ? 'bg-brand-600 text-white border-brand-600'
                                  : optSheetLen > 0
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800 hover:bg-emerald-100'
                                    : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-brand-400'
                              }`}
                            >
                              <span>{opt.optionName}</span>
                              {optSheetLen > 0 && (
                                <span
                                  className={`font-mono-tabular text-[10px] ${
                                    isThisVariantSelected
                                      ? 'text-white/90'
                                      : 'text-emerald-700 dark:text-emerald-400'
                                  }`}
                                >
                                  ({optSheetLen})
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          <section className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            {selectedItem ? (
              <>
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                      {selectedItem.name}
                      {activeVariant ? (
                        <span className="ml-2 text-sm font-semibold text-brand-600 dark:text-brand-400">
                          — {activeVariant.optionName}
                        </span>
                      ) : null}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {activeVariant
                        ? `Ficha técnica específica para "${activeVariant.optionName}". Quando o cliente pedir este tamanho, a baixa no estoque e o CMV usam esta receita.`
                        : 'Ficha técnica padrão do prato (usada quando não há ficha específica para o tamanho selecionado).'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleSaveSheet}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg whitespace-nowrap shrink-0"
                  >
                    {sheetSavedFeedback ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Ficha Salva</span>
                      </>
                    ) : (
                      <>
                        <Save className="w-3.5 h-3.5" />
                        <span>
                          {activeVariant
                            ? `Salvar (${activeVariant.optionName})`
                            : 'Salvar Ficha Base'}
                        </span>
                      </>
                    )}
                  </button>
                </div>

                {selectedItemVariants.length > 0 && (
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5 text-brand-600" aria-hidden="true" />
                        <span>Tamanho / Variação da Ficha Técnica</span>
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Configure gramagens diferentes por tamanho
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedVariantId(null)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                          !activeVariant
                            ? 'bg-brand-600 text-white border-brand-600'
                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-brand-400'
                        }`}
                      >
                        <span>Ficha Base (Padrão)</span>
                        <span
                          className={`text-[11px] font-mono-tabular ${
                            !activeVariant
                              ? 'text-white/90'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          ({selectedItem.technicalSheet?.length ?? 0})
                        </span>
                      </button>

                      {selectedItemVariants.map((opt) => {
                        const savedLen =
                          selectedItem.variantTechnicalSheets?.[opt.optionId]
                            ?.length ?? 0;
                        const isActive = activeVariant?.optionId === opt.optionId;
                        return (
                          <button
                            key={opt.optionId}
                            type="button"
                            onClick={() => setSelectedVariantId(opt.optionId)}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                              isActive
                                ? 'bg-brand-600 text-white border-brand-600'
                                : savedLen > 0
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800 hover:bg-emerald-100'
                                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-brand-400'
                            }`}
                          >
                            <span>{opt.optionName}</span>
                            <span
                              className={`text-[11px] font-mono-tabular ${
                                isActive
                                  ? 'text-white/90'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              · {formatCurrencyBRL(opt.salePrice)}
                              {savedLen > 0 ? ` (${savedLen})` : ''}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg divide-x divide-slate-200 dark:divide-slate-800">
                  <div className="p-3.5">
                    <p className="text-[11px] text-slate-500">
                      {activeVariant
                        ? `Preço (${activeVariant.optionName})`
                        : 'Preço de Venda'}
                    </p>
                    <p className="mt-0.5 text-base font-bold font-mono-tabular text-slate-900 dark:text-white">
                      {formatCurrencyBRL(selectedSalePrice)}
                    </p>
                  </div>
                  <div className="p-3.5">
                    <p className="text-[11px] text-slate-500">
                      {isUsingDirectCost
                        ? 'Custo Direto (Revenda)'
                        : 'CMV da Receita'}
                    </p>
                    <p className="mt-0.5 text-base font-bold font-mono-tabular text-brand-600 dark:text-brand-400">
                      {formatCurrencyBRL(effectiveCmv)}
                    </p>
                  </div>
                  <div className="p-3.5">
                    <p className="text-[11px] text-slate-500">Margem Bruta</p>
                    <p className="mt-0.5 text-base font-bold font-mono-tabular text-emerald-700 dark:text-emerald-400">
                      {formatCurrencyBRL(draftMarginValue)} ({draftMarginPct.toFixed(0)}%)
                    </p>
                  </div>
                </div>

                {!activeVariant && draftSheet.length === 0 && (
                  <div className="p-4 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/60 space-y-3">
                    <div className="flex items-start gap-2.5">
                      <Package
                        className="w-4 h-4 text-emerald-700 dark:text-emerald-400 mt-0.5 shrink-0"
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          Produto Pronto / Revenda (sem precisar de ficha técnica)
                        </p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400">
                          Para bebidas e itens prontos (água, refrigerante, sobremesa), basta informar o custo unitário abaixo — o CMV e a margem já entram direto no Financeiro.
                        </p>
                      </div>
                    </div>

                    <form
                      onSubmit={handleSaveDirectCost}
                      className="flex flex-wrap items-end gap-2"
                    >
                      <div className="w-44">
                        <label
                          htmlFor="direct-cost-input"
                          className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                        >
                          Custo Unitário Direto (R$)
                        </label>
                        <input
                          id="direct-cost-input"
                          type="number"
                          step="0.01"
                          min="0"
                          value={directCostInput}
                          onChange={(e) => {
                            setDirectCostInput(e.target.value);
                            setDirectCostSavedFeedback(false);
                          }}
                          placeholder="Ex.: 2.50"
                          className="w-full px-3 py-1.5 text-xs font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                        />
                      </div>

                      <button
                        type="submit"
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg whitespace-nowrap"
                      >
                        {directCostSavedFeedback ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Custo Salvo</span>
                          </>
                        ) : (
                          <>
                            <Save className="w-3.5 h-3.5" />
                            <span>Salvar Custo Direto</span>
                          </>
                        )}
                      </button>

                      {hasMenuItemDirectCost(selectedItem) && (
                        <button
                          type="button"
                          onClick={handleClearDirectCost}
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                        >
                          Limpar
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={linkingResaleStock}
                        onClick={handleQuickLinkResaleStock}
                        title="Cria automaticamente o item no estoque (un) com este custo e vincula 1 un na ficha para baixa automática"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-brand-700 dark:text-brand-300 bg-white dark:bg-slate-900 border border-brand-200 dark:border-brand-800 hover:bg-brand-50 dark:hover:bg-brand-950/40 rounded-lg whitespace-nowrap disabled:opacity-50"
                      >
                        <PackagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {linkingResaleStock
                            ? 'Vinculando...'
                            : 'Também controlar estoque (1 un)'}
                        </span>
                      </button>
                    </form>
                  </div>
                )}

                {draftSheet.length === 0 ? (
                  <div className="py-6 px-4 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg space-y-3">
                    <p className="text-xs text-slate-500">
                      {activeVariant
                        ? `Nenhum insumo específico configurado para "${activeVariant.optionName}" ainda. Enquanto estiver vazia, o sistema usa a Ficha Base.`
                        : hasMenuItemDirectCost(selectedItem)
                          ? 'Este item usa Custo Direto (produto pronto). Se preferir detalhar ingredientes de receita, adicione abaixo.'
                          : 'Para pratos preparados com vários ingredientes, adicione os insumos da receita abaixo.'}
                    </p>
                    {copySourceTemplate && (
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleCopySheetWithMultiplier(1)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-brand-700 dark:text-brand-300 bg-brand-50 dark:bg-brand-950/40 border border-brand-200 dark:border-brand-800 hover:bg-brand-100 rounded-lg"
                        >
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Copiar de {copySourceTemplate.label} (100%)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopySheetWithMultiplier(1.3)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                        >
                          <span>+30%</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopySheetWithMultiplier(1.5)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                        >
                          <span>+50%</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950">
                          <th className="py-2.5 px-4">Insumo</th>
                          <th className="py-2.5 px-3">Consumo / Porção</th>
                          <th className="py-2.5 px-3 text-right">Custo</th>
                          <th className="py-2.5 px-3 text-right">Estoque Atual</th>
                          <th className="py-2.5 px-3 text-right">Ação</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {draftSheet.map((line) => {
                          const ing = state.ingredients.find(
                            (i) => i.id === line.ingredientId,
                          );
                          if (!ing) return null;
                          const units = getCompatibleUnits(ing.unit);
                          const cost =
                            convertStockUnit(line.quantity, line.unit, ing.unit) *
                            ing.unitCost;

                          return (
                            <tr key={line.ingredientId}>
                              <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-white">
                                {ing.name}
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="inline-flex items-center gap-1.5">
                                  <input
                                    type="number"
                                    min="0.001"
                                    step="any"
                                    value={line.quantity}
                                    onChange={(e) => {
                                      const val = Math.max(
                                        0,
                                        Number(e.target.value) || 0,
                                      );
                                      setDraftSheet((prev) =>
                                        prev.map((l) =>
                                          l.ingredientId === line.ingredientId
                                            ? { ...l, quantity: val }
                                            : l,
                                        ),
                                      );
                                    }}
                                    className="w-20 px-2 py-1 font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
                                  />
                                  <select
                                    value={line.unit}
                                    onChange={(e) =>
                                      setDraftSheet((prev) =>
                                        prev.map((l) =>
                                          l.ingredientId === line.ingredientId
                                            ? {
                                                ...l,
                                                unit: e.target.value as StockUnit,
                                              }
                                            : l,
                                        ),
                                      )
                                    }
                                    className="px-2 py-1 font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
                                  >
                                    {units.map((u) => (
                                      <option key={u} value={u}>
                                        {u}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-slate-900 dark:text-white">
                                {formatCurrencyBRL(cost)}
                              </td>
                              <td
                                className={`py-2.5 px-3 text-right font-mono-tabular ${
                                  ing.currentQty <= ing.minQty
                                    ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                    : 'text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {formatStockQty(ing.currentQty, ing.unit)}
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDraftSheet((prev) =>
                                      prev.filter(
                                        (l) => l.ingredientId !== line.ingredientId,
                                      ),
                                    )
                                  }
                                  aria-label={`Remover ${ing.name}`}
                                  className="p-1 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                <form
                  onSubmit={handleAddLineToSheet}
                  className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-2"
                >
                  <select
                    value={addIngId}
                    onChange={(e) => setAddIngId(e.target.value)}
                    aria-label="Selecionar insumo"
                    className="flex-1 px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  >
                    {state.ingredients.map((ing) => (
                      <option key={ing.id} value={ing.id}>
                        {ing.name} ({formatStockQty(ing.currentQty, ing.unit)})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="0.001"
                    step="any"
                    value={addQty}
                    onChange={(e) => setAddQty(e.target.value)}
                    placeholder="Qtd."
                    className="w-24 px-3 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                  <select
                    value={addUnit}
                    onChange={(e) => setAddUnit(e.target.value as StockUnit)}
                    className="w-20 px-2.5 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  >
                    {getCompatibleUnits(
                      state.ingredients.find((i) => i.id === addIngId)?.unit ?? 'kg',
                    ).map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Vincular</span>
                  </button>
                </form>
              </>
            ) : (
              <p className="text-xs text-slate-500">
                Cadastre um prato primeiro para configurar a ficha técnica.
              </p>
            )}
          </section>
        </div>
      )}

      {activeTab === 'estoque' && (
        <div className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative w-full sm:w-64">
                <Search
                  className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={stockSearch}
                  onChange={(e) => setStockSearch(e.target.value)}
                  placeholder="Buscar insumo ou categoria..."
                  className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
              </div>

              <button
                type="button"
                onClick={() => setOnlyLowStock((v) => !v)}
                className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors ${
                  onlyLowStock
                    ? 'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-700'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                {onlyLowStock ? 'Mostrando Críticos' : 'Filtrar Estoque Baixo'}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 self-start md:self-auto">
              <button
                type="button"
                onClick={() => setReceiptModalOpen(true)}
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold text-brand-700 dark:text-brand-300 bg-brand-50 dark:bg-brand-950/40 border border-brand-200 dark:border-brand-800 hover:bg-brand-100 dark:hover:bg-brand-950/60 rounded-lg whitespace-nowrap"
              >
                <Camera className="w-4 h-4" aria-hidden="true" />
                <span>Ler Cupom / NF (Foto)</span>
              </button>
              <button
                type="button"
                onClick={openNewIngForm}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg whitespace-nowrap"
              >
                <PackagePlus className="w-4 h-4" aria-hidden="true" />
                <span>Novo Insumo</span>
              </button>
            </div>
          </div>

          {showNewIngForm && (
            <form
              onSubmit={handleSaveIngredientForm}
              className={`border rounded-xl p-5 space-y-3 ${
                editingIngId
                  ? 'bg-brand-50/40 dark:bg-brand-950/20 border-brand-300 dark:border-brand-800'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-900 dark:text-white">
                  {editingIngId
                    ? `Editando Insumo: ${state.ingredients.find((i) => i.id === editingIngId)?.name ?? ''}`
                    : 'Cadastrar Novo Insumo'}
                </p>
                <button
                  type="button"
                  onClick={resetIngForm}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Cancelar</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 items-end">
                <div className="lg:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Nome do Insumo
                  </label>
                  <input
                    required
                    value={newIngName}
                    onChange={(e) => setNewIngName(e.target.value)}
                    placeholder="Ex.: Bacon em Cubos"
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Categoria
                  </label>
                  <input
                    value={newIngCategory}
                    onChange={(e) => setNewIngCategory(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Unidade
                  </label>
                  <select
                    value={newIngUnit}
                    onChange={(e) => setNewIngUnit(e.target.value as StockUnit)}
                    className="w-full px-2.5 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  >
                    <option value="kg">kg</option>
                    <option value="L">L</option>
                    <option value="un">un</option>
                    <option value="g">g</option>
                    <option value="ml">ml</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {editingIngId ? 'Saldo Atual' : 'Saldo Inicial'}
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={newIngQty}
                    onChange={(e) => setNewIngQty(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Mínimo / Custo (R$)
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={newIngMin}
                      onChange={(e) => setNewIngMin(e.target.value)}
                      title="Estoque mínimo"
                      className="w-1/2 px-2 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={newIngCost}
                      onChange={(e) => setNewIngCost(e.target.value)}
                      title="Custo por unidade"
                      className="w-1/2 px-2 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="py-2 px-4 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg whitespace-nowrap"
                >
                  {editingIngId ? 'Salvar Alterações' : 'Salvar Insumo'}
                </button>
              </div>
            </form>
          )}

          {adjustingId && (
            <form
              onSubmit={handleApplyAdjustment}
              className="bg-brand-50/70 dark:bg-brand-950/30 border border-brand-200 dark:border-brand-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-end gap-3"
            >
              <div className="flex-1 text-xs">
                <p className="font-semibold text-slate-900 dark:text-white">
                  Movimentar:{' '}
                  {state.ingredients.find((i) => i.id === adjustingId)?.name}
                </p>
                <p className="text-slate-600 dark:text-slate-400">
                  {adjustType === 'entrada'
                    ? 'Informe quanto entrou na compra (será somado ao saldo atual).'
                    : 'Informe o novo saldo contado no inventário.'}
                </p>
              </div>
              <input
                type="number"
                step="any"
                min="0"
                required
                value={adjustQty}
                onChange={(e) => setAdjustQty(e.target.value)}
                placeholder="Quantidade"
                className="w-32 px-3 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
              <input
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="Nota Fiscal / Motivo (opcional)"
                className="sm:w-56 px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  className="px-3.5 py-2 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg"
                >
                  Confirmar
                </button>
                <button
                  type="button"
                  onClick={() => setAdjustingId(null)}
                  className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                >
                  Cancelar
                </button>
              </div>
            </form>
          )}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-5">Insumo</th>
                    <th className="py-3 px-4">Categoria</th>
                    <th className="py-3 px-4 text-right">Saldo Atual</th>
                    <th className="py-3 px-4 text-right">Mínimo</th>
                    <th className="py-3 px-4 text-right">Custo Unit.</th>
                    <th className="py-3 px-4 text-right">Valor em Estoque</th>
                    <th className="py-3 px-5 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {filteredIngredients.map((ing) => {
                    const isLow = ing.currentQty <= ing.minQty;
                    const stockValue = ing.currentQty * ing.unitCost;
                    return (
                      <tr
                        key={ing.id}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                      >
                        <td className="py-3.5 px-5 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                          {ing.name}
                        </td>
                        <td className="py-3.5 px-4 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {ing.category}
                        </td>
                        <td
                          className={`py-3.5 px-4 text-right font-mono-tabular font-bold whitespace-nowrap ${
                            isLow
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {formatStockQty(ing.currentQty, ing.unit)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-500 whitespace-nowrap">
                          {formatStockQty(ing.minQty, ing.unit)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {formatCurrencyBRL(ing.unitCost)}/{ing.unit}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-tabular font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                          {formatCurrencyBRL(stockValue)}
                        </td>
                        <td className="py-3.5 px-5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setAdjustingId(ing.id);
                                setAdjustType('entrada');
                                setAdjustQty('');
                                setAdjustReason('');
                              }}
                              className="px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-md"
                            >
                              + Entrada
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setAdjustingId(ing.id);
                                setAdjustType('ajuste');
                                setAdjustQty(String(ing.currentQty));
                                setAdjustReason('');
                              }}
                              className="px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-md"
                            >
                              Ajustar
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditIngForm(ing)}
                              aria-label={`Editar insumo ${ing.name}`}
                              title="Editar nome, categoria, unidade, mínimo ou custo"
                              className={`p-1.5 rounded-md border transition-colors ${
                                editingIngId === ing.id
                                  ? 'bg-brand-600 text-white border-brand-600'
                                  : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                            {confirmDeleteIngId === ing.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (editingIngId === ing.id) {
                                      resetIngForm();
                                    }
                                    if (adjustingId === ing.id) {
                                      setAdjustingId(null);
                                    }
                                    onDeleteIngredient(ing.id);
                                    setConfirmDeleteIngId(null);
                                  }}
                                  className="px-2 py-1 text-xs font-semibold rounded-md bg-red-600 hover:bg-red-700 text-white"
                                >
                                  Confirmar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteIngId(null)}
                                  className="px-2 py-1 text-xs font-medium rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                                >
                                  Não
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteIngId(ing.id)}
                                aria-label={`Excluir insumo ${ing.name}`}
                                title={(() => {
                                  const usedIn = countIngredientUsage(ing.id);
                                  return usedIn > 0
                                    ? `Excluir insumo (também será desvinculado de ${usedIn} ficha(s) técnica(s))`
                                    : 'Excluir insumo';
                                })()}
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 hover:border-red-200 dark:hover:text-red-400 dark:hover:border-red-900 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'movimentos' && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="w-4 h-4 text-brand-600 dark:text-brand-400" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Histórico de Baixas Automáticas e Entradas
              </h2>
            </div>
            <span className="text-xs font-mono-tabular text-slate-500">
              {state.stockMovements.length} registros
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">Data / Hora</th>
                  <th className="py-3 px-4">Insumo</th>
                  <th className="py-3 px-4">Tipo</th>
                  <th className="py-3 px-4 text-right">Movimentação</th>
                  <th className="py-3 px-4 text-right">Saldo (Antes → Depois)</th>
                  <th className="py-3 px-5">Motivo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {state.stockMovements.map((mov) => {
                  const isOutbound =
                    mov.type === 'saida_pedido' || mov.type === 'desperdicio';
                  return (
                    <tr
                      key={mov.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    >
                      <td className="py-3 px-5 font-mono-tabular text-slate-500 whitespace-nowrap">
                        {formatDateTimeBR(mov.createdAt)}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                        {mov.ingredientName}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            mov.type === 'desperdicio'
                              ? 'text-amber-700 dark:text-amber-400'
                              : isOutbound
                                ? 'text-red-700 dark:text-red-400'
                                : mov.type === 'estorno'
                                  ? 'text-brand-600 dark:text-brand-400'
                                  : mov.type === 'entrada'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {isOutbound ? (
                            <ArrowDownRight className="w-3.5 h-3.5" />
                          ) : (
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {mov.type === 'saida_pedido'
                              ? 'Baixa Pedido'
                              : mov.type === 'desperdicio'
                                ? 'Desperdício'
                                : mov.type === 'entrada'
                                  ? 'Entrada'
                                  : mov.type === 'estorno'
                                    ? 'Estorno'
                                    : 'Ajuste'}
                          </span>
                        </span>
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono-tabular font-bold whitespace-nowrap ${
                          isOutbound
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {isOutbound ? '-' : '+'}
                        {formatStockQty(mov.quantity, mov.unit)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatStockQty(mov.previousQty, mov.unit)} →{' '}
                        <strong className="text-slate-900 dark:text-white">
                          {formatStockQty(mov.newQty, mov.unit)}
                        </strong>
                      </td>
                      <td className="py-3 px-5 text-slate-600 dark:text-slate-300 max-w-sm">
                        {mov.reason}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <ReceiptStockScannerModal
        open={receiptModalOpen}
        ingredients={state.ingredients}
        onClose={() => setReceiptModalOpen(false)}
        onCommitted={({
          ingredients,
          newMovements,
          createdCount,
          updatedCount,
          financialEntry,
        }) => {
          onApplyReceiptBatch?.({
            ingredients,
            newMovements,
            financialEntry,
          });
          const parts: string[] = [];
          if (updatedCount > 0) parts.push(`${updatedCount} insumo(s) abastecido(s)`);
          if (createdCount > 0) parts.push(`${createdCount} novo(s) cadastrado(s)`);
          if (financialEntry) parts.push('despesa lançada no Financeiro/DRE');
          setReceiptSuccessMsg(
            `Entrada por cupom concluída: ${parts.join(' · ')}.`,
          );
          setActiveTab('estoque');
        }}
      />
    </div>
  );
}
