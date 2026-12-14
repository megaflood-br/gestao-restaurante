'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { LogOut } from 'lucide-react';
import { INITIAL_DELIVERY_STATE } from '@/lib/delivery-seed';
import {
  applyOrderStockDeduction,
  applyWasteStockDeduction,
  reverseOrderStockDeduction,
} from '@/lib/stock-engine';
import {
  authFetch,
  clearMemoryAuthToken,
  setActiveTenantSlug,
  setMemoryAuthToken,
} from '@/lib/auth-client';
import {
  canRoleAccessKitchenPortal,
  getHomeRouteForRole,
  getRoleDefinition,
} from '@/lib/rbac';
import { KitchenWorkspaceShell } from '@/components/KitchenWorkspaceShell';
import { PanelLoginScreen } from '@/components/PanelLoginScreen';
import type { RegisterWastePayload } from '@/components/WasteControlSection';
import { useKitchenRealtime } from '@/lib/use-kitchen-realtime';
import { enqueueAutoPrintOrder } from '@/lib/thermal-printer';
import type { AuthSessionResponse, AuthUserPublic } from '@/types/auth';
import type {
  ChecklistRun,
  DeliveryModuleId,
  DeliveryStoreState,
  Order,
  OrderStatus,
  StockMovement,
} from '@/types/delivery';

const STORAGE_KEY = 'casa-tempero-delivery-v1';

function hydrateState(parsed: DeliveryStoreState): DeliveryStoreState {
  const isClean = Boolean(parsed.cleanResetAt);
  const parsedWaste = Array.isArray(parsed.wasteLogs)
    ? parsed.wasteLogs
    : isClean
      ? []
      : INITIAL_DELIVERY_STATE.wasteLogs;

  return {
    ...INITIAL_DELIVERY_STATE,
    ...parsed,
    store: {
      ...INITIAL_DELIVERY_STATE.store,
      ...parsed.store,
    },
    categories: isClean
      ? Array.isArray(parsed.categories)
        ? parsed.categories
        : []
      : Array.isArray(parsed.categories) && parsed.categories.length > 0
        ? parsed.categories
        : INITIAL_DELIVERY_STATE.categories,
    menuItems: isClean
      ? Array.isArray(parsed.menuItems)
        ? parsed.menuItems
        : []
      : Array.isArray(parsed.menuItems) && parsed.menuItems.length > 0
        ? parsed.menuItems
        : INITIAL_DELIVERY_STATE.menuItems,
    ingredients: isClean
      ? Array.isArray(parsed.ingredients)
        ? parsed.ingredients
        : []
      : Array.isArray(parsed.ingredients) && parsed.ingredients.length > 0
        ? parsed.ingredients
        : INITIAL_DELIVERY_STATE.ingredients,
    stockMovements: Array.isArray(parsed.stockMovements)
      ? parsed.stockMovements
      : INITIAL_DELIVERY_STATE.stockMovements,
    checklistTemplates: isClean
      ? Array.isArray(parsed.checklistTemplates)
        ? parsed.checklistTemplates
        : []
      : Array.isArray(parsed.checklistTemplates) &&
          parsed.checklistTemplates.length > 0
        ? parsed.checklistTemplates
        : INITIAL_DELIVERY_STATE.checklistTemplates,
    checklistRuns: Array.isArray(parsed.checklistRuns)
      ? parsed.checklistRuns
      : INITIAL_DELIVERY_STATE.checklistRuns,
    wasteLogs: parsedWaste,
    orders: Array.isArray(parsed.orders)
      ? parsed.orders
      : INITIAL_DELIVERY_STATE.orders,
    employees: Array.isArray(parsed.employees)
      ? parsed.employees
      : INITIAL_DELIVERY_STATE.employees,
    employeeLedger: Array.isArray(parsed.employeeLedger)
      ? parsed.employeeLedger
      : INITIAL_DELIVERY_STATE.employeeLedger,
    couriers: Array.isArray(parsed.couriers)
      ? parsed.couriers
      : INITIAL_DELIVERY_STATE.couriers,
  };
}

export function KitchenWastePortalPage({
  tenantSlug = 'default',
}: {
  tenantSlug?: string;
} = {}) {
  setActiveTenantSlug(tenantSlug);
  const router = useRouter();
  useEffect(() => {
    setActiveTenantSlug(tenantSlug);
  }, [tenantSlug]);
  const [authLoading, setAuthLoading] = useState(true);
  const [currentUser, setCurrentUser] = useState<AuthUserPublic | null>(null);
  const [sessionAllowedModules, setSessionAllowedModules] = useState<
    DeliveryModuleId[]
  >([]);
  const [sessionCanAccessKitchen, setSessionCanAccessKitchen] = useState(false);
  const [setupRequired, setSetupRequired] = useState(false);
  const [state, setState] = useState<DeliveryStoreState>(INITIAL_DELIVERY_STATE);
  const [isDark, setIsDark] = useState(false);

  const persistState = useCallback(
    (
      updater:
        | DeliveryStoreState
        | ((prev: DeliveryStoreState) => DeliveryStoreState),
    ) => {
      setState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    },
    [],
  );

  const loadFromSources = useCallback(async (forceServer = false) => {
    let localCleanResetAt: string | undefined;
    let loadedFromLocal = false;
    if (!forceServer) {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as DeliveryStoreState;
          if (parsed.store) {
            localCleanResetAt = parsed.cleanResetAt;
            loadedFromLocal = true;
            setState(hydrateState(parsed));
          }
        }
      } catch {
        // fallback to server
      }
    }
    try {
      const res = await authFetch('/api/delivery', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as DeliveryStoreState;
        const serverWasReset = Boolean(data.cleanResetAt);
        const serverResetIsNewer =
          serverWasReset &&
          (!localCleanResetAt ||
            String(data.cleanResetAt) > String(localCleanResetAt));
        if (forceServer || !loadedFromLocal || serverResetIsNewer) {
          const hydrated = hydrateState(data);
          setState(hydrated);
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(hydrated));
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // keep initial
    }
  }, []);

  useEffect(() => {
    setIsDark(document.documentElement.classList.contains('dark'));
    loadFromSources(false);

    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY || !e.newValue) return;
      try {
        const parsed = JSON.parse(e.newValue) as DeliveryStoreState;
        if (parsed.store) setState(hydrateState(parsed));
      } catch {
        // ignore
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [loadFromSources]);

  useEffect(() => {
    let active = true;
    async function loadSession() {
      try {
        const res = await authFetch('/api/auth/session');
        const data = (await res.json()) as AuthSessionResponse;
        if (!active) return;
        setSetupRequired(Boolean(data.setupRequired));
        if (data.authenticated && data.user) {
          if (data.token) setMemoryAuthToken(data.token);
          const allowed = Array.isArray(data.allowedModules)
            ? data.allowedModules
            : getRoleDefinition(data.user.role).allowedModules;
          const canKitchen =
            typeof data.canAccessKitchenPortal === 'boolean'
              ? data.canAccessKitchenPortal
              : canRoleAccessKitchenPortal(data.user.role);
          if (!canKitchen) {
            const target = data.homeRoute ?? getHomeRouteForRole(data.user.role);
            router.replace(target);
            return;
          }
          setCurrentUser(data.user);
          setSessionAllowedModules(allowed);
          setSessionCanAccessKitchen(canKitchen);
        } else {
          setCurrentUser(null);
          setSessionAllowedModules([]);
          setSessionCanAccessKitchen(false);
        }
      } catch {
        if (active) {
          setCurrentUser(null);
          setSessionAllowedModules([]);
          setSessionCanAccessKitchen(false);
        }
      } finally {
        if (active) setAuthLoading(false);
      }
    }
    loadSession();
    return () => {
      active = false;
    };
  }, [router]);

  const handleKitchenLogout = async () => {
    try {
      await authFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    clearMemoryAuthToken();
    setCurrentUser(null);
    setSessionAllowedModules([]);
    setSessionCanAccessKitchen(false);
    router.replace('/');
  };

  const latestStoreRef = useRef(state.store);
  useEffect(() => {
    latestStoreRef.current = state.store;
  }, [state.store]);

  const realtime = useKitchenRealtime({
    enabled: Boolean(currentUser && sessionCanAccessKitchen),
    ordersSnapshot: state.orders,
    actorName: currentUser?.name || 'Cozinheira',
    onOrderEvent: (event) => {
      if (!event.order) return;
      const incoming = event.order;
      persistState((prev) => {
        const exists = prev.orders.some((o) => o.id === incoming.id);
        const nextOrders = exists
          ? prev.orders.map((o) => (o.id === incoming.id ? incoming : o))
          : [incoming, ...prev.orders];
        return { ...prev, orders: nextOrders };
      });
      if (event.type === 'order:created' && !incoming.retroactive) {
        enqueueAutoPrintOrder(incoming, latestStoreRef.current);
      }
    },
  });

  const handleToggleTheme = () => {
    const nextDark = !isDark;
    setIsDark(nextDark);
    document.documentElement.classList.toggle('dark', nextDark);
    try {
      localStorage.setItem('vertice-theme', nextDark ? 'dark' : 'light');
    } catch {
      // ignore
    }
  };

  const handleUpdateOrderStatus = async (
    orderId: string,
    status: OrderStatus,
    courierId?: string,
  ) => {
    const now = new Date().toISOString();
    persistState((prev) => {
      let nextIngredients = prev.ingredients;
      let nextMovements = prev.stockMovements;
      const updatedOrders = prev.orders.map((order) => {
        if (order.id !== orderId) return order;
        let nextOrder: Order = {
          ...order,
          status,
          courierId: courierId !== undefined ? courierId : order.courierId,
          updatedAt: now,
          history: [...order.history, { status, at: now }],
        };
        if (status === 'cancelado' && order.stockDeducted) {
          const rev = reverseOrderStockDeduction({
            order,
            ingredients: nextIngredients,
            stockMovements: nextMovements,
            nowIso: now,
          });
          if (rev.reversed) {
            nextIngredients = rev.ingredients;
            nextMovements = [...rev.newMovements, ...nextMovements];
            nextOrder = { ...nextOrder, stockDeducted: false };
          }
        } else if (
          status !== 'pendente' &&
          status !== 'cancelado' &&
          !order.stockDeducted
        ) {
          const ded = applyOrderStockDeduction({
            order: nextOrder,
            menuItems: prev.menuItems,
            ingredients: nextIngredients,
            nowIso: now,
          });
          if (ded.deducted) {
            nextIngredients = ded.ingredients;
            nextMovements = [...ded.newMovements, ...nextMovements];
            nextOrder = { ...nextOrder, stockDeducted: true };
          }
        }
        return nextOrder;
      });
      return {
        ...prev,
        orders: updatedOrders,
        ingredients: nextIngredients,
        stockMovements: nextMovements,
      };
    });

    await fetch('/api/orders', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: orderId, status, courierId }),
    }).catch(() => {});
  };

  const handleAdjustStock = async (
    ingredientId: string,
    movementType: 'entrada' | 'ajuste',
    quantity: number,
    reason: string,
  ) => {
    const now = new Date().toISOString();
    persistState((prev) => {
      const target = prev.ingredients.find((i) => i.id === ingredientId);
      if (!target) return prev;
      const previousQty = Number(target.currentQty.toFixed(4));
      const newQty =
        movementType === 'ajuste'
          ? Math.max(0, Number(quantity.toFixed(4)))
          : Math.max(0, Number((previousQty + quantity).toFixed(4)));
      const delta = Number(Math.abs(newQty - previousQty).toFixed(4));
      const movement: StockMovement = {
        id: `mov-adj-${Date.now()}`,
        ingredientId: target.id,
        ingredientName: target.name,
        type: movementType,
        quantity: delta,
        unit: target.unit,
        previousQty,
        newQty,
        reason,
        createdAt: now,
      };
      return {
        ...prev,
        ingredients: prev.ingredients.map((i) =>
          i.id === ingredientId
            ? { ...i, currentQty: newQty, updatedAt: now }
            : i,
        ),
        stockMovements: [movement, ...prev.stockMovements],
      };
    });

    await fetch('/api/stock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'adjust_stock',
        ingredientId,
        movementType,
        quantity,
        reason,
      }),
    }).catch(() => {});
  };

  const handleRegisterWaste = async (payload: RegisterWastePayload) => {
    persistState((prev) => {
      const result = applyWasteStockDeduction({
        ...payload,
        menuItems: prev.menuItems,
        ingredients: prev.ingredients,
      });
      return {
        ...prev,
        ingredients: result.ingredients,
        stockMovements:
          result.newMovements.length > 0
            ? [...result.newMovements, ...prev.stockMovements]
            : prev.stockMovements,
        wasteLogs: [result.wasteLog, ...(prev.wasteLogs ?? [])],
      };
    });

    await fetch('/api/waste', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {});
  };

  const handleSubmitChecklistRun = async (run: ChecklistRun) => {
    persistState((prev) => {
      const exists = (prev.checklistRuns ?? []).some((r) => r.id === run.id);
      const nextRuns = exists
        ? prev.checklistRuns.map((r) => (r.id === run.id ? run : r))
        : [run, ...(prev.checklistRuns ?? [])];
      return { ...prev, checklistRuns: nextRuns };
    });

    await fetch('/api/checklists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'submit_run', run }),
    }).catch(() => {});
  };

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f7f7f9] dark:bg-[#0c0d11] text-slate-600 dark:text-slate-400">
        <p className="text-sm font-semibold text-slate-900 dark:text-white">
          Verificando acesso à cozinha...
        </p>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <PanelLoginScreen
        storeName={state.store.name}
        logoImage={state.store.logoImage}
        setupRequired={setupRequired}
        contextTitle="Acesso ao Painel da Cozinha"
        contextSubtitle="Entre com seu login de Cozinheira, Gerente ou Administrador Total. Outros cargos serão direcionados automaticamente ao seu painel."
        onAuthenticated={(session) => {
          setSetupRequired(Boolean(session.setupRequired));
          if (session.user) {
            const canKitchen =
              typeof session.canAccessKitchenPortal === 'boolean'
                ? session.canAccessKitchenPortal
                : canRoleAccessKitchenPortal(session.user.role);
            if (!canKitchen) {
              const target =
                session.homeRoute ?? getHomeRouteForRole(session.user.role);
              router.replace(target);
              return;
            }
            const allowed = Array.isArray(session.allowedModules)
              ? session.allowedModules
              : getRoleDefinition(session.user.role).allowedModules;
            setCurrentUser(session.user);
            setSessionAllowedModules(allowed);
            setSessionCanAccessKitchen(canKitchen);
          }
        }}
      />
    );
  }

  if (!sessionCanAccessKitchen) {
    const roleDef = getRoleDefinition(currentUser.role);
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f7f7f9] dark:bg-[#0c0d11] p-6">
        <div className="max-w-md w-full bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">
            Acesso restrito ao setor de Cozinha
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Você está conectado como <strong>{currentUser.name}</strong> (
            {roleDef.label}). O seu cargo não tem permissão ativa para acessar o
            Portal da Cozinha — peça ao Administrador Total para liberar em
            Acessos e Cargos.
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <Link
              href="/"
              className="px-4 py-2 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg whitespace-nowrap"
            >
              Ir para Meu Painel
            </Link>
            <button
              type="button"
              onClick={handleKitchenLogout}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Trocar de Conta</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <KitchenWorkspaceShell
      state={state}
      currentUser={currentUser}
      allowedModules={sessionAllowedModules}
      realtime={realtime}
      isDark={isDark}
      onToggleTheme={handleToggleTheme}
      onLogout={handleKitchenLogout}
      onRefresh={() => loadFromSources(true)}
      onUpdateOrderStatus={handleUpdateOrderStatus}
      onAdjustStock={handleAdjustStock}
      onRegisterWaste={handleRegisterWaste}
      onSubmitChecklistRun={handleSubmitChecklistRun}
      showAdminBackLink={
        currentUser.role === 'admin' || currentUser.role === 'gerente'
      }
    />
  );
}
