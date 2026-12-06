'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowLeft,
  Bike,
  Check,
  CheckCircle2,
  ChefHat,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Copy,
  Flame,
  LogOut,
  Moon,
  Package,
  PackageCheck,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  ShoppingCart,
  Sun,
  Trash2,
  Utensils,
  Wallet,
  X,
} from 'lucide-react';
import {
  CHECKLIST_SHIFT_LABEL,
  EMPLOYEE_PAY_TYPE_LABEL,
  formatCurrencyBRL,
  formatDateTimeBR,
  LEDGER_TYPE_LABEL,
  WASTE_REASON_LABEL,
} from '@/lib/formatters';
import {
  formatStockQty,
  getCompatibleUnits,
  previewWasteDeduction,
} from '@/lib/stock-engine';
import {
  computeEmployeePayroll,
  formatDateBRFromYMD,
  getLinkedChecklistsForEmployee,
} from '@/lib/staff-engine';
import { phonesMatch } from '@/lib/crm-engine';
import { getRoleDefinition } from '@/lib/rbac';
import { KitchenPriorityAlertBar } from '@/components/KitchenPriorityAlertBar';
import { KitchenQrScannerBar } from '@/components/KitchenQrScannerBar';
import { KitchenTicketQr } from '@/components/KitchenTicketQr';
import type { RegisterWastePayload } from '@/components/WasteControlSection';
import type { AuthUserPublic } from '@/types/auth';
import type {
  ChecklistRun,
  ChecklistTemplate,
  DeliveryModuleId,
  DeliveryStoreState,
  Employee,
  Order,
  OrderStatus,
  StockIngredient,
  StockUnit,
  WasteReason,
  WasteTargetType,
} from '@/types/delivery';

type KitchenWorkspaceTab =
  | 'pedidos'
  | 'estoque'
  | 'descarte'
  | 'checklists'
  | 'salario';

const REASON_OPTIONS: WasteReason[] = [
  'vencimento',
  'erro_preparo',
  'sobra_buffet',
  'avaria_embalagem',
  'qualidade',
  'outros',
];

function normalizePersonName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function formatElapsedMinutes(isoDate: string, nowMs: number): string {
  const diffMs = Math.max(0, nowMs - new Date(isoDate).getTime());
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'agora';
  if (mins < 60) return `há ${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `há ${hrs}h ${rem}min` : `há ${hrs}h`;
}

function getStockStatus(ing: StockIngredient): {
  level: 'critico' | 'baixo' | 'ok';
  label: string;
} {
  if (ing.currentQty <= ing.minQty) {
    return { level: 'critico', label: 'Abaixo do mínimo · Comprar' };
  }
  if (ing.currentQty <= ing.minQty * 1.25) {
    return { level: 'baixo', label: 'Próximo do mínimo' };
  }
  return { level: 'ok', label: 'Quantidade OK' };
}

function suggestPurchaseQty(ing: StockIngredient): number {
  const target = Math.max(ing.minQty * 2, ing.minQty + 1);
  const missing = Math.max(1, target - ing.currentQty);
  return ing.unit === 'un'
    ? Math.ceil(missing)
    : Number(missing.toFixed(1));
}

export interface KitchenRealtimeBindings {
  connectionStatus: 'conectando' | 'conectado' | 'reconectando';
  activePriorityOrders: Order[];
  unacknowledgedPriorityOrders: Order[];
  soundEnabled: boolean;
  notifPermission: NotificationPermission | 'unsupported';
  actionLoadingId: string | null;
  toggleSound: () => void;
  playUrgentChime: () => void;
  requestBrowserNotifications: () => Promise<void>;
  acknowledgePriorityOrder: (orderId: string) => Promise<void>;
  startPreparingOrder: (orderId: string) => Promise<void>;
}

interface KitchenWorkspaceShellProps {
  state: DeliveryStoreState;
  currentUser: AuthUserPublic;
  allowedModules: DeliveryModuleId[];
  realtime: KitchenRealtimeBindings;
  isDark: boolean;
  onToggleTheme: () => void;
  onLogout: () => void;
  onRefresh?: () => Promise<void>;
  onUpdateOrderStatus: (
    orderId: string,
    status: OrderStatus,
    courierId?: string,
  ) => Promise<void>;
  onAdjustStock: (
    ingredientId: string,
    movementType: 'entrada' | 'ajuste',
    quantity: number,
    reason: string,
  ) => Promise<void>;
  onRegisterWaste: (payload: RegisterWastePayload) => Promise<void>;
  onSubmitChecklistRun: (run: ChecklistRun) => Promise<void>;
  showAdminBackLink?: boolean;
  extraModulesButton?: {
    count: number;
    onOpenFullPanel: () => void;
  };
}

export function KitchenWorkspaceShell({
  state,
  currentUser,
  allowedModules,
  realtime,
  isDark,
  onToggleTheme,
  onLogout,
  onRefresh,
  onUpdateOrderStatus,
  onAdjustStock,
  onRegisterWaste,
  onSubmitChecklistRun,
  showAdminBackLink = false,
  extraModulesButton,
}: KitchenWorkspaceShellProps) {
  const canPedidos =
    currentUser.role === 'admin' ||
    currentUser.role === 'gerente' ||
    allowedModules.includes('pedidos');
  const canEstoque =
    currentUser.role === 'admin' ||
    currentUser.role === 'gerente' ||
    allowedModules.includes('estoque');
  const canDescarte =
    currentUser.role === 'admin' ||
    currentUser.role === 'gerente' ||
    allowedModules.includes('desperdicios');
  const canChecklists =
    currentUser.role === 'admin' ||
    currentUser.role === 'gerente' ||
    allowedModules.includes('checklists');

  const availableTabs = useMemo(() => {
    const list: Array<{
      id: KitchenWorkspaceTab;
      label: string;
      icon: typeof ClipboardList;
    }> = [];
    if (canPedidos) {
      list.push({ id: 'pedidos', label: 'Pedidos', icon: Flame });
    }
    if (canEstoque) {
      list.push({ id: 'estoque', label: 'Estoque', icon: PackageCheck });
    }
    if (canDescarte) {
      list.push({ id: 'descarte', label: 'Descarte', icon: Trash2 });
    }
    if (canChecklists) {
      list.push({ id: 'checklists', label: 'Checklists', icon: ClipboardCheck });
    }
    list.push({ id: 'salario', label: 'Meu Salário', icon: Wallet });
    return list;
  }, [canPedidos, canEstoque, canDescarte, canChecklists]);

  const [activeTab, setActiveTab] = useState<KitchenWorkspaceTab>(
    () => availableTabs[0]?.id ?? 'pedidos',
  );
  const effectiveTab: KitchenWorkspaceTab = availableTabs.some(
    (t) => t.id === activeTab,
  )
    ? activeTab
    : (availableTabs[0]?.id ?? 'salario');

  const [logoFailed, setLogoFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [bannerFeedback, setBannerFeedback] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Orders view filter
  const [orderView, setOrderView] = useState<'cozinha' | 'enviados'>('cozinha');
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [printingOrder, setPrintingOrder] = useState<Order | null>(null);

  // Stock conference & shopping list state (NO prices, NO ingredient creation)
  const [stockSearch, setStockSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<'todos' | 'baixos' | 'compras'>(
    'todos',
  );
  const [countedValues, setCountedValues] = useState<Record<string, string>>({});
  const [savingStockId, setSavingStockId] = useState<string | null>(null);
  const [shoppingQtyById, setShoppingQtyById] = useState<Record<string, string>>(
    () => {
      const initial: Record<string, string> = {};
      for (const ing of state.ingredients) {
        if (ing.currentQty <= ing.minQty) {
          initial[ing.id] = String(suggestPurchaseQty(ing));
        }
      }
      return initial;
    },
  );
  const [shoppingNote, setShoppingNote] = useState('');
  const [copiedShoppingList, setCopiedShoppingList] = useState(false);

  // Waste form state (ONLY quantities, ZERO R$ values)
  const [targetType, setTargetType] = useState<WasteTargetType>('insumo');
  const [targetId, setTargetId] = useState<string>(
    state.ingredients[0]?.id ?? '',
  );
  const [quantityStr, setQuantityStr] = useState('0.5');
  const [unit, setUnit] = useState<StockUnit>(
    state.ingredients[0]?.unit ?? 'kg',
  );
  const [reason, setReason] = useState<WasteReason>('vencimento');
  const [wasteNotes, setWasteNotes] = useState('');
  const [confirmingWaste, setConfirmingWaste] = useState(false);

  // Checklists runner state (NO create/edit/delete)
  const [activeRun, setActiveRun] = useState<ChecklistRun | null>(null);

  // Salary receipt toggle
  const [expandedReceiptId, setExpandedReceiptId] = useState<string | null>(null);

  const roleDef = getRoleDefinition(currentUser.role);

  // Match logged-in cook to her own Employee profile (for salary & assigned checklists)
  const matchedEmployee: Employee | null = useMemo(() => {
    const employees = state.employees ?? [];
    if (employees.length === 0) return null;
    if (currentUser.linkedEmployeeId) {
      const byId = employees.find((e) => e.id === currentUser.linkedEmployeeId);
      if (byId) return byId;
    }
    if (currentUser.phone) {
      const byPhone = employees.find((e) =>
        phonesMatch(e.phone, currentUser.phone || ''),
      );
      if (byPhone) return byPhone;
    }
    const targetName = normalizePersonName(currentUser.name);
    if (targetName) {
      const exact = employees.find(
        (e) => normalizePersonName(e.name) === targetName,
      );
      if (exact) return exact;
      const firstToken = targetName.split(' ')[0];
      if (firstToken && firstToken.length >= 3) {
        const partialMatches = employees.filter((e) =>
          normalizePersonName(e.name).includes(firstToken),
        );
        if (partialMatches.length === 1) return partialMatches[0];
      }
    }
    return null;
  }, [state.employees, currentUser]);

  // Orders for kitchen
  const kitchenQueueOrders = useMemo(
    () =>
      state.orders
        .filter((o) => o.status === 'pendente' || o.status === 'preparo')
        .sort((a, b) => {
          const aPrio = a.priority === 'prioritario' ? 0 : 1;
          const bPrio = b.priority === 'prioritario' ? 0 : 1;
          if (aPrio !== bPrio) return aPrio - bPrio;
          if (a.status === 'preparo' && b.status !== 'preparo') return -1;
          if (b.status === 'preparo' && a.status !== 'preparo') return 1;
          return a.createdAt.localeCompare(b.createdAt);
        }),
    [state.orders],
  );

  const sentToCourierOrders = useMemo(
    () =>
      state.orders
        .filter((o) => o.status === 'pronto' || o.status === 'entrega')
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [state.orders],
  );

  const pendingCount = useMemo(
    () => kitchenQueueOrders.filter((o) => o.status === 'pendente').length,
    [kitchenQueueOrders],
  );
  const preparingCount = useMemo(
    () => kitchenQueueOrders.filter((o) => o.status === 'preparo').length,
    [kitchenQueueOrders],
  );
  const readyForMotoboyCount = useMemo(
    () => state.orders.filter((o) => o.status === 'pronto').length,
    [state.orders],
  );

  const handleMarkOrderStatus = async (order: Order, nextStatus: OrderStatus) => {
    setBusyOrderId(order.id);
    setNowMs(Date.now());
    try {
      await onUpdateOrderStatus(order.id, nextStatus);
      if (nextStatus === 'pronto') {
        setBannerFeedback(
          order.deliveryMode === 'entrega'
            ? `Pedido #${order.orderNumber} marcado como preparado e enviado automaticamente para o setor do Motoboy.`
            : `Pedido #${order.orderNumber} marcado como preparado para retirada no balcão.`,
        );
      } else if (nextStatus === 'preparo') {
        setBannerFeedback(`Pedido #${order.orderNumber} iniciado na cozinha.`);
      }
    } finally {
      setBusyOrderId(null);
    }
  };

  // Stock conference & shopping list helpers
  const lowStockCount = useMemo(
    () => state.ingredients.filter((i) => i.currentQty <= i.minQty).length,
    [state.ingredients],
  );

  const shoppingItems = useMemo(() => {
    return state.ingredients
      .filter((ing) => shoppingQtyById[ing.id] !== undefined)
      .map((ing) => ({
        ingredient: ing,
        qtyText: shoppingQtyById[ing.id] ?? '',
      }));
  }, [state.ingredients, shoppingQtyById]);

  const filteredIngredients = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    return state.ingredients
      .filter((ing) => {
        if (stockFilter === 'baixos' && ing.currentQty > ing.minQty * 1.25) {
          return false;
        }
        if (stockFilter === 'compras' && shoppingQtyById[ing.id] === undefined) {
          return false;
        }
        if (q) {
          return (
            ing.name.toLowerCase().includes(q) ||
            ing.category.toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => {
        const aRatio = a.minQty > 0 ? a.currentQty / a.minQty : 99;
        const bRatio = b.minQty > 0 ? b.currentQty / b.minQty : 99;
        return aRatio - bRatio;
      });
  }, [state.ingredients, stockSearch, stockFilter, shoppingQtyById]);

  const handleSaveStockCount = async (ing: StockIngredient) => {
    const raw = countedValues[ing.id];
    if (raw === undefined || raw.trim() === '') return;
    const parsed = Number(raw.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed < 0) return;

    setSavingStockId(ing.id);
    try {
      await onAdjustStock(
        ing.id,
        'ajuste',
        parsed,
        `Conferência física de estoque (${currentUser.name})`,
      );
      setCountedValues((prev) => {
        const next = { ...prev };
        delete next[ing.id];
        return next;
      });
      if (parsed <= ing.minQty) {
        setShoppingQtyById((prev) => ({
          ...prev,
          [ing.id]:
            prev[ing.id] ??
            String(suggestPurchaseQty({ ...ing, currentQty: parsed })),
        }));
      }
      setBannerFeedback(
        `Contagem de "${ing.name}" atualizada para ${formatStockQty(parsed, ing.unit)}.`,
      );
    } finally {
      setSavingStockId(null);
    }
  };

  const handleToggleShoppingItem = (ing: StockIngredient) => {
    setShoppingQtyById((prev) => {
      if (prev[ing.id] !== undefined) {
        const next = { ...prev };
        delete next[ing.id];
        return next;
      }
      return {
        ...prev,
        [ing.id]: String(suggestPurchaseQty(ing)),
      };
    });
  };

  const handleLoadAllLowToShopping = () => {
    setShoppingQtyById((prev) => {
      const next = { ...prev };
      for (const ing of state.ingredients) {
        if (ing.currentQty <= ing.minQty && next[ing.id] === undefined) {
          next[ing.id] = String(suggestPurchaseQty(ing));
        }
      }
      return next;
    });
    setBannerFeedback('Itens abaixo do mínimo adicionados à lista de compras.');
  };

  const handleCopyShoppingList = async () => {
    if (shoppingItems.length === 0) return;
    const todayLabel = new Date().toLocaleDateString('pt-BR');
    const lines = [
      `LISTA DE COMPRAS — ${state.store.name}`,
      `Data: ${todayLabel} · Conferência: ${currentUser.name}`,
      '',
      ...shoppingItems.map(({ ingredient, qtyText }) => {
        const qty = Number(qtyText.replace(',', '.'));
        const askLabel =
          Number.isFinite(qty) && qty > 0
            ? formatStockQty(qty, ingredient.unit)
            : `Repor (${ingredient.unit})`;
        return `- ${ingredient.name}: pedir ${askLabel} (saldo atual: ${formatStockQty(ingredient.currentQty, ingredient.unit)})`;
      }),
    ];
    if (shoppingNote.trim()) {
      lines.push('', `Obs.: ${shoppingNote.trim()}`);
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedShoppingList(true);
      setTimeout(() => setCopiedShoppingList(false), 2500);
    } catch {
      setBannerFeedback('Não foi possível copiar automaticamente neste navegador.');
    }
  };

  // Waste form helpers (no R$ values displayed)
  const effectiveWasteTargetId = useMemo(() => {
    if (targetType === 'insumo') {
      return state.ingredients.some((i) => i.id === targetId)
        ? targetId
        : (state.ingredients[0]?.id ?? '');
    }
    return state.menuItems.some((m) => m.id === targetId)
      ? targetId
      : (state.menuItems[0]?.id ?? '');
  }, [targetType, targetId, state.ingredients, state.menuItems]);

  const selectedWasteIngredient = useMemo(
    () =>
      targetType === 'insumo'
        ? state.ingredients.find((i) => i.id === effectiveWasteTargetId)
        : undefined,
    [targetType, effectiveWasteTargetId, state.ingredients],
  );

  const compatibleUnits = useMemo<StockUnit[]>(() => {
    if (!selectedWasteIngredient) return ['un'];
    return getCompatibleUnits(selectedWasteIngredient.unit);
  }, [selectedWasteIngredient]);

  const effectiveUnit: StockUnit =
    targetType === 'insumo' && compatibleUnits.includes(unit)
      ? unit
      : (selectedWasteIngredient?.unit ?? 'kg');

  const parsedWasteQty = Number(quantityStr.replace(',', '.'));

  const wastePreview = useMemo(
    () =>
      previewWasteDeduction({
        targetType,
        targetId: effectiveWasteTargetId,
        quantity: Number.isFinite(parsedWasteQty) ? parsedWasteQty : 0,
        unit: targetType === 'insumo' ? effectiveUnit : undefined,
        menuItems: state.menuItems,
        ingredients: state.ingredients,
      }),
    [
      targetType,
      effectiveWasteTargetId,
      parsedWasteQty,
      effectiveUnit,
      state.menuItems,
      state.ingredients,
    ],
  );

  const canSubmitWaste =
    Boolean(effectiveWasteTargetId) &&
    Number.isFinite(parsedWasteQty) &&
    parsedWasteQty > 0;

  const handleSwitchWasteType = (next: WasteTargetType) => {
    setTargetType(next);
    setConfirmingWaste(false);
    if (next === 'insumo') {
      const first = state.ingredients[0];
      setTargetId(first?.id ?? '');
      setUnit(first?.unit ?? 'kg');
      setQuantityStr('0.5');
    } else {
      const firstDish =
        state.menuItems.find((m) => (m.technicalSheet?.length ?? 0) > 0) ??
        state.menuItems[0];
      setTargetId(firstDish?.id ?? '');
      setQuantityStr('1');
    }
  };

  const handleConfirmWaste = async () => {
    if (!canSubmitWaste) return;
    await onRegisterWaste({
      targetType,
      targetId: effectiveWasteTargetId,
      quantity: parsedWasteQty,
      unit: targetType === 'insumo' ? effectiveUnit : undefined,
      reason,
      employeeName: currentUser.name,
      notes: wasteNotes.trim() || undefined,
    });
    setConfirmingWaste(false);
    setWasteNotes('');
    setBannerFeedback(
      'Descarte lançado com sucesso e quantidade baixada automaticamente do estoque.',
    );
  };

  // Checklists assigned to kitchen (read-only templates, execute only)
  const kitchenTemplates = useMemo(() => {
    const activeOnly = (state.checklistTemplates ?? []).filter((t) => t.active);
    if (matchedEmployee) {
      const linked = getLinkedChecklistsForEmployee(matchedEmployee, activeOnly);
      if (linked.allMatched.length > 0) return linked.allMatched;
    }
    return activeOnly.filter(
      (t) => t.role === 'cozinha' || t.role === 'limpeza',
    );
  }, [state.checklistTemplates, matchedEmployee]);

  const todayYmd = new Date().toISOString().slice(0, 10);

  const kitchenRecentRuns = useMemo(() => {
    return (state.checklistRuns ?? [])
      .filter((r) => {
        if (matchedEmployee && r.employeeId === matchedEmployee.id) return true;
        return r.role === 'cozinha' || r.role === 'limpeza';
      })
      .slice(0, 12);
  }, [state.checklistRuns, matchedEmployee]);

  const handleStartChecklist = async (tpl: ChecklistTemplate) => {
    const newRun: ChecklistRun = {
      id: `run-${Date.now()}`,
      templateId: tpl.id,
      templateTitle: tpl.title,
      role: tpl.role,
      shift: tpl.shift,
      employeeId: matchedEmployee?.id,
      employeeName: currentUser.name,
      status: 'em_andamento',
      startedAt: new Date().toISOString(),
      items: tpl.items.map((item) => ({
        itemId: item.id,
        title: item.title,
        instruction: item.instruction,
        critical: item.critical,
        checked: false,
      })),
    };
    setActiveRun(newRun);
    await onSubmitChecklistRun(newRun);
  };

  const handleToggleChecklistStep = async (itemId: string) => {
    if (!activeRun) return;
    const nowIso = new Date().toISOString();
    const updated: ChecklistRun = {
      ...activeRun,
      items: activeRun.items.map((step) =>
        step.itemId === itemId
          ? {
              ...step,
              checked: !step.checked,
              checkedAt: !step.checked ? nowIso : undefined,
            }
          : step,
      ),
    };
    setActiveRun(updated);
    await onSubmitChecklistRun(updated);
  };

  const handleCompleteChecklist = async () => {
    if (!activeRun) return;
    const completed: ChecklistRun = {
      ...activeRun,
      status: 'concluido',
      completedAt: new Date().toISOString(),
    };
    await onSubmitChecklistRun(completed);
    setActiveRun(null);
    setBannerFeedback(
      `Checklist "${completed.templateTitle}" concluído com sucesso.`,
    );
  };

  // Personal salary / payroll summary (strictly scoped to matchedEmployee)
  const myPayroll = useMemo(() => {
    if (!matchedEmployee) return null;
    return computeEmployeePayroll(matchedEmployee, state.employeeLedger ?? []);
  }, [matchedEmployee, state.employeeLedger]);

  const myLedgerEntries = useMemo(() => {
    if (!matchedEmployee) return [];
    return (state.employeeLedger ?? [])
      .filter((entry) => entry.employeeId === matchedEmployee.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [matchedEmployee, state.employeeLedger]);

  const handleManualRefresh = async () => {
    setNowMs(Date.now());
    if (!onRefresh) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f7f7f9] dark:bg-[#0c0d11] text-slate-900 dark:text-slate-100">
      {/* Top Bar: Clean 3-Zone Layout */}
      <header className="sticky top-0 z-30 bg-white dark:bg-[#13151c] border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {state.store.logoImage && !logoFailed ? (
              <img
                src={state.store.logoImage}
                alt={state.store.name}
                referrerPolicy="no-referrer"
                onError={() => setLogoFailed(true)}
                className="w-8 h-8 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
            ) : (
              <span className="w-8 h-8 rounded-lg bg-brand-600 text-white flex items-center justify-center shrink-0">
                <ChefHat className="w-4 h-4" aria-hidden="true" />
              </span>
            )}
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                Painel da Cozinha
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {currentUser.name} · {roleDef.shortLabel}
              </p>
            </div>
          </div>

          {/* Desktop Center Navigation */}
          <nav
            aria-label="Seções da cozinha"
            className="hidden lg:flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
          >
            {availableTabs.map((tab) => {
              const Icon = tab.icon;
              const active = effectiveTab === tab.id;
              const counter =
                tab.id === 'pedidos' && kitchenQueueOrders.length > 0
                  ? kitchenQueueOrders.length
                  : tab.id === 'estoque' && lowStockCount > 0
                    ? lowStockCount
                    : null;

              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab.id);
                    setBannerFeedback(null);
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-2 ${
                    active
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{tab.label}</span>
                  {counter !== null && (
                    <span
                      className={`font-mono-tabular text-[11px] font-bold ${
                        tab.id === 'pedidos'
                          ? 'text-brand-600 dark:text-brand-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {counter}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right Controls */}
          <div className="flex items-center gap-2 shrink-0">
            {showAdminBackLink && (
              <Link
                href="/"
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Painel Admin</span>
              </Link>
            )}
            {extraModulesButton && extraModulesButton.count > 0 && (
              <button
                type="button"
                onClick={extraModulesButton.onOpenFullPanel}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
              >
                <span>Outros Módulos ({extraModulesButton.count})</span>
              </button>
            )}
            {onRefresh && (
              <button
                type="button"
                onClick={handleManualRefresh}
                aria-label="Atualizar dados"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <RefreshCw
                  className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              </button>
            )}
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Alternar tema"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {isDark ? (
                <Moon className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Sun className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[40px] px-3 inline-flex items-center gap-1.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-950/70 text-xs font-semibold text-red-700 dark:text-red-400 whitespace-nowrap"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">Sair</span>
            </button>
          </div>
        </div>

        {/* Mobile / Tablet Navigation Bar */}
        <div className="lg:hidden border-t border-slate-200 dark:border-slate-800 px-3 py-2 overflow-x-auto">
          <div className="flex items-center gap-1.5 min-w-max">
            {availableTabs.map((tab) => {
              const Icon = tab.icon;
              const active = effectiveTab === tab.id;
              const counter =
                tab.id === 'pedidos' && kitchenQueueOrders.length > 0
                  ? kitchenQueueOrders.length
                  : tab.id === 'estoque' && lowStockCount > 0
                    ? lowStockCount
                    : null;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab.id);
                    setBannerFeedback(null);
                  }}
                  className={`min-h-[42px] px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors ${
                    active
                      ? 'bg-brand-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{tab.label}</span>
                  {counter !== null && (
                    <span className="font-mono-tabular font-bold">
                      ({counter})
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Live Priority Alerts */}
        {(realtime.activePriorityOrders.length > 0 ||
          effectiveTab === 'pedidos') && (
          <KitchenPriorityAlertBar
            connectionStatus={realtime.connectionStatus}
            activePriorityOrders={realtime.activePriorityOrders}
            unacknowledgedPriorityOrders={realtime.unacknowledgedPriorityOrders}
            soundEnabled={realtime.soundEnabled}
            notifPermission={realtime.notifPermission}
            actionLoadingId={realtime.actionLoadingId}
            actorName={currentUser.name}
            onToggleSound={realtime.toggleSound}
            onTestSound={realtime.playUrgentChime}
            onRequestBrowserNotifications={realtime.requestBrowserNotifications}
            onAcknowledge={realtime.acknowledgePriorityOrder}
            onStartPrep={realtime.startPreparingOrder}
            compactHeaderOnlyWhenEmpty
          />
        )}

        {bannerFeedback && (
          <div
            role="status"
            className="px-4 py-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-sm font-medium text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span>{bannerFeedback}</span>
            </div>
            <button
              type="button"
              onClick={() => setBannerFeedback(null)}
              className="text-xs font-semibold hover:underline whitespace-nowrap shrink-0"
            >
              Fechar
            </button>
          </div>
        )}

        {/* ============================================================
            TAB 1: PEDIDOS PARA PREPARAR (KDS — ZERO VALORES, 1 CLIQUE P/ MOTOBOY)
           ============================================================ */}
        {effectiveTab === 'pedidos' && (
          <section className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
                  Pedidos na Cozinha
                </h1>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                  Confira os pratos e quantidades. Ao clicar em <strong>Marcar como Preparado</strong>, o pedido vai automaticamente para o setor do Motoboy.
                </p>
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setOrderView('cozinha')}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
                    orderView === 'cozinha'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Para Preparar ({kitchenQueueOrders.length})
                </button>
                <button
                  type="button"
                  onClick={() => setOrderView('enviados')}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
                    orderView === 'enviados'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Enviados p/ Motoboy ({sentToCourierOrders.length})
                </button>
              </div>
            </div>

            <KitchenQrScannerBar
              actorName={currentUser.name}
              onOrderScanned={() => {
                if (onRefresh) {
                  void onRefresh();
                }
              }}
            />

            {/* Clean 3-KPI Strip (Counts Only — Zero Money) */}
            <div className="grid grid-cols-3 bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl divide-x divide-slate-200 dark:divide-slate-800">
              <div className="p-4 sm:p-5">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Novos na Fila
                </p>
                <p className="mt-1 text-2xl font-bold font-mono-tabular text-amber-700 dark:text-amber-400">
                  {pendingCount}
                </p>
              </div>
              <div className="p-4 sm:p-5">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Em Preparo Agora
                </p>
                <p className="mt-1 text-2xl font-bold font-mono-tabular text-brand-700 dark:text-brand-400">
                  {preparingCount}
                </p>
              </div>
              <div className="p-4 sm:p-5">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Aguardando Motoboy
                </p>
                <p className="mt-1 text-2xl font-bold font-mono-tabular text-emerald-700 dark:text-emerald-400">
                  {readyForMotoboyCount}
                </p>
              </div>
            </div>

            {orderView === 'cozinha' ? (
              kitchenQueueOrders.length === 0 ? (
                <div className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
                  <p className="text-base font-bold text-slate-900 dark:text-white">
                    Nenhum pedido pendente no momento
                  </p>
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    Assim que um novo pedido chegar, ele aparecerá automaticamente aqui com as quantidades para preparo.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {kitchenQueueOrders.map((order) => {
                    const isPriority = order.priority === 'prioritario';
                    const isPreparing = order.status === 'preparo';
                    const isBusy = busyOrderId === order.id;
                    const totalQty = order.items.reduce(
                      (acc, item) => acc + item.quantity,
                      0,
                    );

                    return (
                      <article
                        key={order.id}
                        className={`bg-white dark:bg-[#13151c] border rounded-xl p-5 flex flex-col justify-between gap-4 ${
                          isPriority
                            ? 'border-red-300 dark:border-red-800'
                            : isPreparing
                              ? 'border-brand-300 dark:border-brand-800'
                              : 'border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        <div className="space-y-3.5">
                          {/* Order Header — Clean Unboxed Metadata */}
                          <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                            <div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <h2 className="text-xl font-extrabold font-mono-tabular text-slate-900 dark:text-white">
                                  Pedido #{order.orderNumber}
                                </h2>
                                {isPriority && (
                                  <span className="text-xs font-bold text-red-700 dark:text-red-400">
                                    · PRIORITÁRIO
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                                {order.customerName} ·{' '}
                                {order.deliveryMode === 'entrega'
                                  ? 'Entrega (Motoboy)'
                                  : order.deliveryMode === 'salao'
                                    ? order.tableNumber
                                      ? `Almoço no Salão (${order.tableNumber})`
                                      : 'Almoço no Salão'
                                    : 'Retirada no Balcão'}{' '}
                                ·{' '}
                                <span className="font-mono-tabular">
                                  {formatElapsedMinutes(order.createdAt, nowMs)}
                                </span>
                              </p>
                            </div>

                            <div className="text-right shrink-0">
                              <span
                                className={`block text-xs font-bold ${
                                  isPreparing
                                    ? 'text-brand-700 dark:text-brand-400'
                                    : 'text-amber-700 dark:text-amber-400'
                                }`}
                              >
                                {isPreparing ? 'Em preparo' : 'Novo'}
                              </span>
                              <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                                {totalQty}{' '}
                                {totalQty === 1 ? 'item' : 'itens'}
                              </span>
                            </div>
                          </div>

                          {isPriority && order.priorityReason && (
                            <p className="text-xs font-semibold text-red-700 dark:text-red-400">
                              Atenção: {order.priorityReason}
                            </p>
                          )}

                          {/* Dish Quantities — High Legibility, ZERO Prices */}
                          <ul className="space-y-2.5">
                            {order.items.map((item) => (
                              <li
                                key={item.id}
                                className="flex items-start gap-3 text-sm"
                              >
                                <span className="font-mono-tabular font-extrabold text-base text-brand-700 dark:text-brand-400 min-w-[2.25rem] shrink-0">
                                  {item.quantity}x
                                </span>
                                <div className="min-w-0 flex-1">
                                  <p className="font-bold text-slate-900 dark:text-white leading-snug">
                                    {item.name}
                                  </p>
                                  {item.selectedAddons.length > 0 && (
                                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                                      +{' '}
                                      {item.selectedAddons
                                        .map((a) => a.optionName)
                                        .join(', ')}
                                    </p>
                                  )}
                                  {item.notes && (
                                    <p className="text-xs font-semibold text-amber-800 dark:text-amber-300 mt-1">
                                      Obs.: {item.notes}
                                    </p>
                                  )}
                                </div>
                              </li>
                            ))}
                          </ul>

                          {order.notes && (
                            <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 text-xs font-medium text-amber-900 dark:text-amber-200">
                              Observação geral: {order.notes}
                            </div>
                          )}
                        </div>

                        {/* Big Clear Action Buttons */}
                        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                          <div className="flex items-center gap-2">
                            {!isPreparing && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  handleMarkOrderStatus(order, 'preparo')
                                }
                                className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg transition-colors"
                              >
                                <Clock className="w-4 h-4" aria-hidden="true" />
                                <span>Iniciar Preparo</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setPrintingOrder(order)}
                              className={`${
                                isPreparing ? 'w-full' : 'shrink-0'
                              } min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap`}
                            >
                              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Imprimir Comanda (QR)</span>
                            </button>
                          </div>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              handleMarkOrderStatus(order, 'pronto')
                            }
                            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg transition-colors"
                          >
                            <Bike className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>
                              {isBusy
                                ? 'Enviando...'
                                : order.deliveryMode === 'entrega'
                                  ? 'Marcar como Preparado (Enviar Motoboy)'
                                  : order.deliveryMode === 'salao'
                                    ? order.tableNumber
                                      ? `Marcar como Preparado (${order.tableNumber})`
                                      : 'Marcar como Preparado (Salão)'
                                    : 'Marcar como Preparado (Balcão)'}
                            </span>
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )
            ) : sentToCourierOrders.length === 0 ? (
              <div className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                  Nenhum pedido pronto ou em entrega no momento.
                </p>
              </div>
            ) : (
              <div className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
                {sentToCourierOrders.map((order) => {
                  const courierName = state.couriers.find(
                    (c) => c.id === order.courierId,
                  )?.name;
                  return (
                    <div
                      key={order.id}
                      className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                            Pedido #{order.orderNumber}
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            · {order.customerName}
                          </span>
                          <span
                            className={`text-xs font-semibold ${
                              order.status === 'entrega'
                                ? 'text-brand-700 dark:text-brand-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            ·{' '}
                            {order.status === 'entrega'
                              ? `Com Motoboy${courierName ? ` (${courierName})` : ''}`
                              : order.deliveryMode === 'entrega'
                                ? 'Pronto · No setor do Motoboy'
                                : order.deliveryMode === 'salao'
                                  ? order.tableNumber
                                    ? `Pronto · Servir na ${order.tableNumber}`
                                    : 'Pronto · Servir no Salão'
                                  : 'Pronto p/ Retirada'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-300">
                          {order.items
                            .map((i) => `${i.quantity}x ${i.name}`)
                            .join(' · ')}
                        </p>
                      </div>

                      {order.status === 'pronto' && (
                        <button
                          type="button"
                          disabled={busyOrderId === order.id}
                          onClick={() =>
                            handleMarkOrderStatus(order, 'preparo')
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap self-start sm:self-auto"
                        >
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Voltar p/ Preparo</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* ============================================================
            TAB 2: CONFERÊNCIA DE ESTOQUE & PEDIDO DE COMPRAS (SÓ QUANTIDADES)
           ============================================================ */}
        {effectiveTab === 'estoque' && (
          <section className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
                  Conferência de Estoque e Pedido de Compras
                </h1>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                  Confira as quantidades físicas na cozinha e monte a lista de compras para enviar à administração.
                </p>
              </div>

              <button
                type="button"
                onClick={handleLoadAllLowToShopping}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap self-start sm:self-auto"
              >
                <ShoppingCart className="w-4 h-4" aria-hidden="true" />
                <span>Adicionar todos os itens baixos ({lowStockCount})</span>
              </button>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              {/* Stock Conference Table */}
              <div className="xl:col-span-8 bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="relative flex-1 max-w-sm">
                    <Search
                      className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      value={stockSearch}
                      onChange={(e) => setStockSearch(e.target.value)}
                      placeholder="Buscar insumo ou categoria..."
                      className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
                    {(
                      [
                        { id: 'todos', label: 'Todos' },
                        { id: 'baixos', label: `Baixos (${lowStockCount})` },
                        {
                          id: 'compras',
                          label: `Na Lista (${shoppingItems.length})`,
                        },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setStockFilter(opt.id)}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
                          stockFilter === opt.id
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredIngredients.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    Nenhum insumo encontrado para o filtro selecionado.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {filteredIngredients.map((ing) => {
                      const status = getStockStatus(ing);
                      const inShopping = shoppingQtyById[ing.id] !== undefined;
                      const draftCount = countedValues[ing.id] ?? '';
                      const isSaving = savingStockId === ing.id;

                      return (
                        <div
                          key={ing.id}
                          className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                                {ing.name}
                              </h2>
                              <span className="text-xs text-slate-500 dark:text-slate-400">
                                · {ing.category}
                              </span>
                            </div>
                            <div className="flex items-center gap-3 flex-wrap text-xs">
                              <span className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                                Atual: {formatStockQty(ing.currentQty, ing.unit)}
                              </span>
                              <span className="text-slate-400" aria-hidden="true">
                                ·
                              </span>
                              <span className="font-mono-tabular text-slate-500 dark:text-slate-400">
                                Mínimo: {formatStockQty(ing.minQty, ing.unit)}
                              </span>
                              <span className="text-slate-400" aria-hidden="true">
                                ·
                              </span>
                              <span
                                className={`font-semibold ${
                                  status.level === 'critico'
                                    ? 'text-red-700 dark:text-red-400'
                                    : status.level === 'baixo'
                                      ? 'text-amber-700 dark:text-amber-400'
                                      : 'text-emerald-700 dark:text-emerald-400'
                                }`}
                              >
                                {status.label}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <div className="inline-flex items-center gap-1.5">
                              <input
                                type="number"
                                step="any"
                                min="0"
                                aria-label={`Conferir quantidade real de ${ing.name}`}
                                value={draftCount}
                                onChange={(e) =>
                                  setCountedValues((prev) => ({
                                    ...prev,
                                    [ing.id]: e.target.value,
                                  }))
                                }
                                placeholder={`Contado (${ing.unit})`}
                                className="w-28 min-h-[40px] px-2.5 py-1.5 text-xs font-mono-tabular bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                              />
                              <button
                                type="button"
                                disabled={isSaving || !draftCount.trim()}
                                onClick={() => handleSaveStockCount(ing)}
                                className="min-h-[40px] px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 dark:hover:bg-slate-600 disabled:opacity-40 rounded-lg whitespace-nowrap"
                              >
                                {isSaving ? 'Salvando...' : 'Conferir'}
                              </button>
                            </div>

                            <button
                              type="button"
                              onClick={() => handleToggleShoppingItem(ing)}
                              className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap transition-colors ${
                                inShopping
                                  ? 'bg-brand-50 dark:bg-brand-950/50 text-brand-700 dark:text-brand-300 border-brand-300 dark:border-brand-800'
                                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                              }`}
                            >
                              {inShopping ? (
                                <>
                                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Na Compra</span>
                                </>
                              ) : (
                                <>
                                  <ShoppingCart
                                    className="w-3.5 h-3.5"
                                    aria-hidden="true"
                                  />
                                  <span>Pedir</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Shopping Request Panel */}
              <aside className="xl:col-span-4 bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <ShoppingCart
                      className="w-4 h-4 text-brand-600 dark:text-brand-400"
                      aria-hidden="true"
                    />
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      Lista de Compras
                    </h2>
                  </div>
                  <span className="text-xs font-mono-tabular font-semibold text-slate-500 dark:text-slate-400">
                    {shoppingItems.length}{' '}
                    {shoppingItems.length === 1 ? 'item' : 'itens'}
                  </span>
                </div>

                {shoppingItems.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    Clique em <strong>Pedir</strong> nos insumos ao lado para montar a lista de compras por quantidade.
                  </p>
                ) : (
                  <div className="space-y-2.5 max-h-[360px] overflow-y-auto pr-1">
                    {shoppingItems.map(({ ingredient, qtyText }) => (
                      <div
                        key={ingredient.id}
                        className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800/80 last:border-b-0"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {ingredient.name}
                          </p>
                          <p className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                            Atual:{' '}
                            {formatStockQty(ingredient.currentQty, ingredient.unit)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <input
                            type="number"
                            step="any"
                            min="0.1"
                            aria-label={`Quantidade a comprar de ${ingredient.name}`}
                            value={qtyText}
                            onChange={(e) =>
                              setShoppingQtyById((prev) => ({
                                ...prev,
                                [ingredient.id]: e.target.value,
                              }))
                            }
                            className="w-20 px-2 py-1.5 text-xs font-mono-tabular text-right bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-white"
                          />
                          <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400 w-7">
                            {ingredient.unit}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleToggleShoppingItem(ingredient)}
                            aria-label={`Remover ${ingredient.name} da lista`}
                            className="text-xs text-slate-400 hover:text-red-600 px-1"
                          >
                            ×
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div>
                  <label
                    htmlFor="kitchen-shopping-note"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Observação para compras (opcional)
                  </label>
                  <input
                    id="kitchen-shopping-note"
                    type="text"
                    value={shoppingNote}
                    onChange={(e) => setShoppingNote(e.target.value)}
                    placeholder="Ex.: Precisa chegar antes das 10h"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                  />
                </div>

                <button
                  type="button"
                  disabled={shoppingItems.length === 0}
                  onClick={handleCopyShoppingList}
                  className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-50 rounded-lg transition-colors"
                >
                  {copiedShoppingList ? (
                    <>
                      <Check className="w-4 h-4" aria-hidden="true" />
                      <span>Lista Copiada p/ WhatsApp</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" aria-hidden="true" />
                      <span>Copiar Pedido de Compras</span>
                    </>
                  )}
                </button>
              </aside>
            </div>
          </section>
        )}

        {/* ============================================================
            TAB 3: LANÇAR DESCARTE (APENAS QUANTIDADE — ZERO R$)
           ============================================================ */}
        {effectiveTab === 'descarte' && (
          <section className="space-y-5">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
                Lançar Descarte / Desperdício
              </h1>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                Informe apenas o item e a quantidade descartada para manter o saldo de estoque sempre correto.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7 bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleSwitchWasteType('insumo')}
                    className={`min-h-[46px] inline-flex items-center justify-center gap-2 px-3 py-2.5 text-sm font-semibold rounded-lg border transition-colors ${
                      targetType === 'insumo'
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                        : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <Package className="w-4 h-4" aria-hidden="true" />
                    <span>Insumo / Ingrediente</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchWasteType('prato')}
                    className={`min-h-[46px] inline-flex items-center justify-center gap-2 px-3 py-2.5 text-sm font-semibold rounded-lg border transition-colors ${
                      targetType === 'prato'
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                        : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <Utensils className="w-4 h-4" aria-hidden="true" />
                    <span>Prato / Marmita</span>
                  </button>
                </div>

                {targetType === 'insumo' ? (
                  <div>
                    <label
                      htmlFor="kitchen-waste-ingredient"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Qual insumo foi descartado?
                    </label>
                    <select
                      id="kitchen-waste-ingredient"
                      value={effectiveWasteTargetId}
                      onChange={(e) => {
                        const id = e.target.value;
                        setTargetId(id);
                        setConfirmingWaste(false);
                        const found = state.ingredients.find((i) => i.id === id);
                        if (found) setUnit(found.unit);
                      }}
                      className="w-full min-h-[46px] px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white"
                    >
                      {state.ingredients.map((ing) => (
                        <option key={ing.id} value={ing.id}>
                          {ing.name} — Saldo:{' '}
                          {formatStockQty(ing.currentQty, ing.unit)}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label
                      htmlFor="kitchen-waste-dish"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Qual prato / marmita pronta foi descartada?
                    </label>
                    <select
                      id="kitchen-waste-dish"
                      value={effectiveWasteTargetId}
                      onChange={(e) => {
                        setTargetId(e.target.value);
                        setConfirmingWaste(false);
                      }}
                      className="w-full min-h-[46px] px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white"
                    >
                      {state.menuItems.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="kitchen-waste-qty"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {targetType === 'insumo' ? 'Quantidade' : 'Qtd. de Porções'}
                    </label>
                    <input
                      id="kitchen-waste-qty"
                      type="number"
                      step="any"
                      min="0.01"
                      value={quantityStr}
                      onChange={(e) => {
                        setQuantityStr(e.target.value);
                        setConfirmingWaste(false);
                      }}
                      className="w-full min-h-[46px] px-3 py-2.5 text-sm font-mono-tabular bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white"
                    />
                  </div>

                  {targetType === 'insumo' ? (
                    <div>
                      <label
                        htmlFor="kitchen-waste-unit"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Unidade
                      </label>
                      <select
                        id="kitchen-waste-unit"
                        value={effectiveUnit}
                        onChange={(e) => {
                          setUnit(e.target.value as StockUnit);
                          setConfirmingWaste(false);
                        }}
                        className="w-full min-h-[46px] px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white"
                      >
                        {compatibleUnits.map((u) => (
                          <option key={u} value={u}>
                            {u}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        Baixa no Estoque
                      </label>
                      <input
                        readOnly
                        value="Automática por porção"
                        className="w-full min-h-[46px] px-3 py-2.5 text-sm bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-500"
                      />
                    </div>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="kitchen-waste-reason"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Motivo do Descarte
                  </label>
                  <select
                    id="kitchen-waste-reason"
                    value={reason}
                    onChange={(e) => setReason(e.target.value as WasteReason)}
                    className="w-full min-h-[46px] px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white"
                  >
                    {REASON_OPTIONS.map((r) => (
                      <option key={r} value={r}>
                        {WASTE_REASON_LABEL[r]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="kitchen-waste-notes"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Observação (opcional)
                  </label>
                  <input
                    id="kitchen-waste-notes"
                    type="text"
                    value={wasteNotes}
                    onChange={(e) => setWasteNotes(e.target.value)}
                    placeholder="Ex.: Passou do ponto / embalagem rasgada"
                    className="w-full min-h-[46px] px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white"
                  />
                </div>

                {/* Quantity-Only Preview — ZERO Money */}
                <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Quantidades que serão baixadas do estoque:
                  </p>
                  {wastePreview.affectedIngredients.length === 0 ? (
                    <p className="text-xs text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                      <AlertTriangle
                        className="w-4 h-4 shrink-0"
                        aria-hidden="true"
                      />
                      <span>
                        {targetType === 'prato'
                          ? 'Prato sem ficha técnica — o descarte será registrado apenas no histórico.'
                          : 'Informe uma quantidade válida acima.'}
                      </span>
                    </p>
                  ) : (
                    <ul className="space-y-1.5 text-xs">
                      {wastePreview.affectedIngredients.map((item) => (
                        <li
                          key={item.ingredientId}
                          className="flex items-center justify-between gap-2 text-slate-700 dark:text-slate-300"
                        >
                          <span>{item.ingredientName}</span>
                          <span className="font-mono-tabular font-bold text-red-700 dark:text-red-400">
                            -{formatStockQty(item.quantity, item.unit)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {confirmingWaste ? (
                  <div className="p-4 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-3">
                    <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                      Confirmar descarte e atualizar o saldo do estoque?
                    </p>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => setConfirmingWaste(false)}
                        className="min-h-[44px] px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={handleConfirmWaste}
                        className="min-h-[44px] px-4 py-2 text-sm font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg"
                      >
                        Confirmar Descarte
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={!canSubmitWaste}
                    onClick={() => setConfirmingWaste(true)}
                    className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-bold text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-50 rounded-lg transition-colors"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                    <span>Registrar Descarte</span>
                  </button>
                )}
              </div>

              {/* Recent Discards — Quantities Only (Zero R$) */}
              <div className="lg:col-span-5 bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Últimos Descartes
                  </h2>
                  <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                    {(state.wasteLogs ?? []).length} registros
                  </span>
                </div>

                {(state.wasteLogs ?? []).length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    Nenhum descarte lançado ainda.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[540px] overflow-y-auto">
                    {(state.wasteLogs ?? []).slice(0, 15).map((log) => (
                      <div key={log.id} className="p-4 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-bold text-slate-900 dark:text-white">
                              {log.targetName}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                              {formatDateTimeBR(log.createdAt)} ·{' '}
                              {log.employeeName}
                            </p>
                          </div>
                          <span className="text-sm font-mono-tabular font-bold text-red-700 dark:text-red-400 shrink-0">
                            {log.quantity} {log.unitLabel}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-300">
                          Motivo: {WASTE_REASON_LABEL[log.reason]}
                          {log.notes ? ` · ${log.notes}` : ''}
                        </p>
                        {log.affectedIngredients.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-0.5">
                            {log.affectedIngredients.map((aff) => (
                              <span
                                key={aff.ingredientId}
                                className="inline-flex items-center gap-1 text-[11px] font-mono-tabular text-slate-600 dark:text-slate-400"
                              >
                                <ArrowDownRight
                                  className="w-3 h-3 text-red-600"
                                  aria-hidden="true"
                                />
                                {formatStockQty(aff.quantity, aff.unit)}{' '}
                                {aff.ingredientName}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* ============================================================
            TAB 4: MEUS CHECKLISTS (APENAS ACOMPANHAR E EXECUTAR)
           ============================================================ */}
        {effectiveTab === 'checklists' && (
          <section className="space-y-5">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
                Meus Checklists da Cozinha
              </h1>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                Acompanhe e marque cada etapa da rotina diária conforme for concluindo.
              </p>
            </div>

            {activeRun ? (
              <div className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5 max-w-3xl">
                <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                      {activeRun.templateTitle}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {CHECKLIST_SHIFT_LABEL[activeRun.shift]} ·{' '}
                      <span className="font-mono-tabular font-semibold text-brand-700 dark:text-brand-400">
                        {activeRun.items.filter((i) => i.checked).length} de{' '}
                        {activeRun.items.length} etapas concluídas
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveRun(null)}
                    className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:underline whitespace-nowrap"
                  >
                    Voltar à lista
                  </button>
                </div>

                <div className="space-y-2.5">
                  {activeRun.items.map((step, idx) => (
                    <button
                      key={step.itemId}
                      type="button"
                      onClick={() => handleToggleChecklistStep(step.itemId)}
                      className={`w-full min-h-[54px] p-4 rounded-xl border flex items-start gap-3 text-left transition-colors ${
                        step.checked
                          ? 'bg-emerald-50/50 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800'
                          : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 hover:bg-slate-100/70 dark:hover:bg-slate-900'
                      }`}
                    >
                      <span
                        className={`w-6 h-6 rounded-md border-2 flex items-center justify-center shrink-0 mt-0.5 ${
                          step.checked
                            ? 'bg-emerald-600 border-emerald-600 text-white'
                            : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700'
                        }`}
                      >
                        {step.checked && (
                          <Check className="w-4 h-4" aria-hidden="true" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-sm font-semibold ${
                            step.checked
                              ? 'line-through text-slate-500'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {idx + 1}. {step.title}
                          {step.critical && !step.checked && (
                            <span className="ml-2 text-xs font-bold text-red-700 dark:text-red-400">
                              · Obrigatório
                            </span>
                          )}
                        </p>
                        {step.instruction && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {step.instruction}
                          </p>
                        )}
                      </div>
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleCompleteChecklist}
                  className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors"
                >
                  <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
                  <span>Concluir Checklist</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-7 space-y-3">
                  {kitchenTemplates.length === 0 ? (
                    <div className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center">
                      <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                        Nenhum checklist disponível para a cozinha no momento.
                      </p>
                    </div>
                  ) : (
                    kitchenTemplates.map((tpl) => {
                      const doneToday = (state.checklistRuns ?? []).some(
                        (r) =>
                          r.templateId === tpl.id &&
                          r.status === 'concluido' &&
                          (r.completedAt ?? r.startedAt).startsWith(todayYmd),
                      );
                      return (
                        <article
                          key={tpl.id}
                          className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                        >
                          <div className="space-y-1">
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {CHECKLIST_SHIFT_LABEL[tpl.shift]} ·{' '}
                              <span className="font-mono-tabular">
                                {tpl.items.length} etapas
                              </span>
                              {doneToday && (
                                <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                  {' '}
                                  · Concluído hoje
                                </span>
                              )}
                            </p>
                            <h2 className="text-base font-bold text-slate-900 dark:text-white">
                              {tpl.title}
                            </h2>
                            {tpl.description && (
                              <p className="text-xs text-slate-600 dark:text-slate-400">
                                {tpl.description}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleStartChecklist(tpl)}
                            className="min-h-[44px] px-4 py-2.5 text-sm font-bold text-white bg-brand-600 hover:bg-brand-700 rounded-lg whitespace-nowrap shrink-0"
                          >
                            {doneToday ? 'Fazer Novamente' : 'Iniciar Checklist'}
                          </button>
                        </article>
                      );
                    })
                  )}
                </div>

                {/* Recent Runs History */}
                <div className="lg:col-span-5 bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800">
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      Checklists Realizados
                    </h2>
                  </div>
                  {kitchenRecentRuns.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                      Nenhum checklist finalizado recentemente.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {kitchenRecentRuns.map((run) => {
                        const checkedCount = run.items.filter(
                          (i) => i.checked,
                        ).length;
                        return (
                          <div key={run.id} className="p-4 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                                {run.templateTitle}
                              </p>
                              <span
                                className={`text-xs font-semibold whitespace-nowrap ${
                                  run.status === 'concluido'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-amber-700 dark:text-amber-400'
                                }`}
                              >
                                {run.status === 'concluido'
                                  ? 'Concluído'
                                  : 'Em andamento'}
                              </span>
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                              {formatDateTimeBR(run.completedAt ?? run.startedAt)}{' '}
                              · {checkedCount}/{run.items.length} etapas ·{' '}
                              {run.employeeName}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {/* ============================================================
            TAB 5: MEU SALÁRIO (EXTRATO INDIVIDUAL DA FUNCIONÁRIA)
           ============================================================ */}
        {effectiveTab === 'salario' && (
          <section className="space-y-5">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
                Meu Salário e Recebimentos
              </h1>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                Acompanhe seu pagamento previsto, vales, bônus e recibos já quitados pela empresa.
              </p>
            </div>

            {!matchedEmployee || !myPayroll ? (
              <div className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-8 max-w-xl space-y-2">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Cadastro salarial ainda não vinculado
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  Seu usuário (<strong>{currentUser.name}</strong>) ainda não está vinculado a uma ficha em <strong>Funcionários</strong>. Peça ao administrador para vincular seu acesso ao seu cadastro de funcionária para consultar seu salário e recibos aqui.
                </p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
                  <div className="p-4 sm:p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Salário Base ({EMPLOYEE_PAY_TYPE_LABEL[matchedEmployee.payType]})
                    </p>
                    <p className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                      {formatCurrencyBRL(myPayroll.grossBase)}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      Pagamento previsto: dia{' '}
                      <span className="font-mono-tabular font-semibold">
                        {matchedEmployee.payDay}
                      </span>
                    </p>
                  </div>

                  <div className="p-4 sm:p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Vales / Descontos em Aberto
                    </p>
                    <p className="mt-1 text-2xl font-bold font-mono-tabular text-amber-700 dark:text-amber-400">
                      {formatCurrencyBRL(
                        myPayroll.openValesTotal +
                          myPayroll.openDeductibleConsumosTotal,
                      )}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      Bônus em aberto:{' '}
                      <span className="font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-400">
                        +{formatCurrencyBRL(myPayroll.openBonusTotal)}
                      </span>
                    </p>
                  </div>

                  <div className="p-4 sm:p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Previsto Líquido a Receber
                    </p>
                    <p className="mt-1 text-2xl font-bold font-mono-tabular text-emerald-700 dark:text-emerald-400">
                      {formatCurrencyBRL(myPayroll.netPayable)}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {matchedEmployee.pixKey
                        ? `Pix: ${matchedEmployee.pixKey}`
                        : 'Pix não informado'}
                    </p>
                  </div>

                  <div className="p-4 sm:p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Total Já Recebido
                    </p>
                    <p className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                      {formatCurrencyBRL(myPayroll.totalPaidAllTime)}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      Histórico acumulado de pagamentos
                    </p>
                  </div>
                </div>

                {/* Personal Payment & Vale History */}
                <div className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      Histórico de Pagamentos, Vales e Bônus
                    </h2>
                    <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                      {myLedgerEntries.length}{' '}
                      {myLedgerEntries.length === 1
                        ? 'lançamento'
                        : 'lançamentos'}
                    </span>
                  </div>

                  {myLedgerEntries.length === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                      Nenhum lançamento registrado na sua folha ainda.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {myLedgerEntries.map((entry) => {
                        const isCredit =
                          entry.type === 'pagamento' || entry.type === 'bonus';
                        const isExpanded = expandedReceiptId === entry.id;
                        return (
                          <div key={entry.id} className="p-4 sm:p-5 space-y-2.5">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div>
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-sm font-bold text-slate-900 dark:text-white">
                                    {LEDGER_TYPE_LABEL[entry.type]}
                                  </span>
                                  <span className="text-xs text-slate-500 dark:text-slate-400">
                                    · {entry.description}
                                  </span>
                                </div>
                                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular mt-0.5">
                                  {formatDateBRFromYMD(entry.date)}
                                  {entry.paymentMethod
                                    ? ` · ${entry.paymentMethod}`
                                    : ''}
                                  {' · '}
                                  {entry.type === 'pagamento'
                                    ? 'Pago'
                                    : entry.settled
                                      ? 'Quitado'
                                      : entry.deductFromPay
                                        ? 'Desconta no próximo pagamento'
                                        : 'Em aberto'}
                                </p>
                              </div>

                              <div className="flex items-center gap-3 shrink-0">
                                <span
                                  className={`text-base font-bold font-mono-tabular ${
                                    isCredit
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-amber-700 dark:text-amber-400'
                                  }`}
                                >
                                  {isCredit ? '+' : '-'}
                                  {formatCurrencyBRL(entry.amount)}
                                </span>
                                {entry.receiptText && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedReceiptId(
                                        isExpanded ? null : entry.id,
                                      )
                                    }
                                    className="px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
                                  >
                                    {isExpanded ? 'Ocultar Recibo' : 'Ver Recibo'}
                                  </button>
                                )}
                              </div>
                            </div>

                            {isExpanded && entry.receiptText && (
                              <pre className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono-tabular text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                                {entry.receiptText}
                              </pre>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        )}
      </main>

      {printingOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="kitchen-print-ticket-title"
        >
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setPrintingOrder(null)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <h3
                id="kitchen-print-ticket-title"
                className="text-sm font-bold text-slate-900 dark:text-white"
              >
                Comanda Cozinha #{printingOrder.orderNumber}
              </h3>
              <button
                type="button"
                onClick={() => setPrintingOrder(null)}
                aria-label="Fechar prévia de impressão"
                className="p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto">
              <div className="thermal-receipt-80mm p-4 bg-white text-slate-950 border border-slate-200 rounded-lg font-mono-tabular text-xs space-y-2.5">
                <div className="text-center border-b border-dashed border-slate-400 pb-2">
                  <p className="font-bold uppercase">{state.store.name}</p>
                  <p className="mt-1 text-sm font-extrabold">
                    COMANDA COZINHA #{printingOrder.orderNumber}
                  </p>
                  <p>{formatDateTimeBR(printingOrder.createdAt)}</p>
                  {printingOrder.priority === 'prioritario' && (
                    <p className="mt-1 font-extrabold">*** PRIORITÁRIO ***</p>
                  )}
                </div>

                <div className="border-b border-dashed border-slate-400 pb-2 space-y-0.5">
                  <p>CLIENTE: {printingOrder.customerName}</p>
                  <p>
                    MODO:{' '}
                    {printingOrder.deliveryMode === 'entrega'
                      ? `ENTREGA (${printingOrder.neighborhood})`
                      : printingOrder.deliveryMode === 'salao'
                        ? printingOrder.tableNumber
                          ? `ALMOÇO NO SALÃO · ${printingOrder.tableNumber.toUpperCase()}`
                          : 'ALMOÇO NO SALÃO'
                        : 'RETIRADA NO BALCÃO'}
                  </p>
                </div>

                <div className="space-y-2">
                  {printingOrder.items.map((item) => (
                    <div key={item.id}>
                      <p className="font-bold text-sm">
                        {item.quantity}x {item.name}
                      </p>
                      {item.selectedAddons.map((addon) => (
                        <p
                          key={`${item.id}-${addon.optionId}`}
                          className="pl-3 text-[11px]"
                        >
                          + {addon.optionName}
                        </p>
                      ))}
                      {item.notes && (
                        <p className="pl-3 text-[11px] font-bold">
                          OBS: {item.notes}
                        </p>
                      )}
                    </div>
                  ))}
                  {printingOrder.notes && (
                    <p className="pt-1 border-t border-dashed border-slate-300 font-bold">
                      OBS GERAL: {printingOrder.notes}
                    </p>
                  )}
                </div>

                <KitchenTicketQr order={printingOrder} />
              </div>
            </div>

            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPrintingOrder(null)}
                className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                Fechar
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-brand-600 hover:bg-brand-700 rounded-lg"
              >
                <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Imprimir 80mm</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
