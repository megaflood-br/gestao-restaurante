'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  Calendar,
  Columns3,
  Flame,
  History,
  List,
  Plus,
  Printer,
  QrCode,
  Search,
  Volume2,
} from 'lucide-react';
import {
  formatCurrencyBRL,
  formatDateTimeBR,
  formatTimeBR,
  getOrderPaymentLabel,
  ORDER_SOURCE_LABEL,
  ORDER_STATUS_META,
  resolveOrderPaymentStatus,
} from '@/lib/formatters';
import { ManualOrderModal } from '@/components/ManualOrderModal';
import { OrderDetailDrawer } from '@/components/OrderDetailDrawer';
import { KitchenQrScannerBar } from '@/components/KitchenQrScannerBar';
import type { OrderCreatedSideEffects } from '@/components/CartCheckoutDrawer';
import type {
  CrmCustomer,
  DeliveryStoreState,
  Order,
  OrderPaymentStatus,
  OrderPriority,
  OrderStatus,
} from '@/types/delivery';

interface OrdersManagerSectionProps {
  state: DeliveryStoreState;
  preselectedCustomer?: CrmCustomer | null;
  onClearPreselectedCustomer?: () => void;
  onOrderCreated: (order: Order, sideEffects?: OrderCreatedSideEffects) => void;
  onUpdateOrderStatus: (
    orderId: string,
    status: OrderStatus,
    courierId?: string,
  ) => Promise<void>;
  onUpdateOrderPriority?: (
    orderId: string,
    priority: OrderPriority,
    priorityReason?: string,
  ) => Promise<void>;
  onUpdateOrderPaymentStatus?: (
    orderId: string,
    paymentStatus: OrderPaymentStatus,
  ) => Promise<void>;
  onDeleteOrder?: (orderId: string) => Promise<void>;
}

const KANBAN_COLUMNS: Array<{ status: OrderStatus; title: string }> = [
  { status: 'pendente', title: 'Pendentes' },
  { status: 'preparo', title: 'Em Preparo' },
  { status: 'pronto', title: 'Prontos' },
  { status: 'entrega', title: 'Em Rota' },
  { status: 'finalizado', title: 'Finalizados' },
];

function playPendingChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.38);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
  } catch {
    // Audio playback blocked before user gesture
  }
}

const DEFAULT_TZ = 'America/Sao_Paulo';

function getDateKeyInTimezone(
  input: Date | string,
  timeZone: string = DEFAULT_TZ,
): string {
  const date = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    if (year && month && day) return `${year}-${month}-${day}`;
  } catch {
    // Fallback to local browser timezone below
  }
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function OrdersManagerSection({
  state,
  preselectedCustomer,
  onClearPreselectedCustomer,
  onOrderCreated,
  onUpdateOrderStatus,
  onUpdateOrderPriority,
  onUpdateOrderPaymentStatus,
  onDeleteOrder,
}: OrdersManagerSectionProps) {
  const storeTimezone = state.store.timezone || DEFAULT_TZ;
  const [todayKey, setTodayKey] = useState<string>(() =>
    getDateKeyInTimezone(new Date(), storeTimezone),
  );
  const [selectedDateKey, setSelectedDateKey] = useState<string>(() =>
    getDateKeyInTimezone(new Date(), storeTimezone),
  );
  const [viewMode, setViewMode] = useState<'kanban' | 'lista'>('kanban');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'todos' | OrderStatus>('todos');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualRetroactiveMode, setManualRetroactiveMode] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [dispatchCouriers, setDispatchCouriers] = useState<Record<string, string>>({});
  const [confirmFinalizeOrderId, setConfirmFinalizeOrderId] = useState<string | null>(
    null,
  );

  // Keep "Hoje" synced automatically if the panel stays open past midnight
  useEffect(() => {
    const syncToday = () => {
      const nextToday = getDateKeyInTimezone(new Date(), storeTimezone);
      setTodayKey((prevToday) => {
        if (nextToday !== prevToday) {
          setSelectedDateKey((curSelected) =>
            curSelected === prevToday ? nextToday : curSelected,
          );
        }
        return nextToday;
      });
    };
    syncToday();
    const timer = setInterval(syncToday, 60_000);
    return () => clearInterval(timer);
  }, [storeTimezone]);

  const isViewingToday = selectedDateKey === todayKey;

  const dayOrders = useMemo(() => {
    return state.orders.filter(
      (order) => getDateKeyInTimezone(order.createdAt, storeTimezone) === selectedDateKey,
    );
  }, [state.orders, selectedDateKey, storeTimezone]);

  const pendingCount = dayOrders.filter((o) => o.status === 'pendente').length;
  const prevPendingRef = useRef(pendingCount);

  useEffect(() => {
    if (soundEnabled && pendingCount > prevPendingRef.current) {
      playPendingChime();
    }
    prevPendingRef.current = pendingCount;
  }, [pendingCount, soundEnabled]);

  useEffect(() => {
    if (preselectedCustomer) {
      setManualRetroactiveMode(false);
      setManualOpen(true);
    }
  }, [preselectedCustomer]);

  const filteredOrders = useMemo(() => {
    const query = search.trim().toLowerCase();
    return dayOrders
      .filter((order) => {
        if (viewMode === 'lista' && statusFilter !== 'todos' && order.status !== statusFilter) {
          return false;
        }
        if (!query) return true;
        return (
          String(order.orderNumber).includes(query) ||
          order.customerName.toLowerCase().includes(query) ||
          order.customerPhone.includes(query) ||
          order.neighborhood.toLowerCase().includes(query)
        );
      })
      .sort((a, b) => {
        const aPrio =
          a.priority === 'prioritario' &&
          (a.status === 'pendente' || a.status === 'preparo')
            ? 1
            : 0;
        const bPrio =
          b.priority === 'prioritario' &&
          (b.status === 'pendente' || b.status === 'preparo')
            ? 1
            : 0;
        if (aPrio !== bPrio) return bPrio - aPrio;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
  }, [dayOrders, viewMode, statusFilter, search]);

  const activeSelectedOrder = useMemo(() => {
    if (!selectedOrder) return null;
    return state.orders.find((o) => o.id === selectedOrder.id) ?? selectedOrder;
  }, [selectedOrder, state.orders]);

  const inPrepCount = dayOrders.filter((o) => o.status === 'preparo').length;
  const inTransitCount = dayOrders.filter(
    (o) => o.status === 'pronto' || o.status === 'entrega',
  ).length;
  const revenueToday = dayOrders
    .filter((o) => o.status !== 'cancelado')
    .reduce((sum, o) => sum + o.total, 0);

  const defaultCourierId =
    state.couriers.find((c) => c.status === 'disponivel')?.id ??
    state.couriers[0]?.id ??
    '';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
            Gestor de Pedidos
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Recebimento em tempo real, despacho para entregadores, comanda térmica 80mm e balcão.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              const next = !soundEnabled;
              setSoundEnabled(next);
              if (next) playPendingChime();
            }}
            className={`inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
              soundEnabled
                ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500'
            }`}
          >
            {soundEnabled ? (
              <Bell className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            ) : (
              <BellOff className="w-3.5 h-3.5" />
            )}
            <span>{soundEnabled ? 'Alerta Sonoro Ativo' : 'Som Silenciado'}</span>
          </button>

          <button
            type="button"
            onClick={playPendingChime}
            title="Testar som de novo pedido"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap"
          >
            <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Testar Som</span>
          </button>

          <button
            type="button"
            onClick={() => setScannerOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
              scannerOpen
                ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{scannerOpen ? 'Ocultar Leitor QR' : 'Leitor QR Cozinha'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setManualRetroactiveMode(true);
              setManualOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 hover:bg-amber-100 dark:hover:bg-amber-900/50 rounded-lg whitespace-nowrap"
          >
            <History className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Comanda Retroativa</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setManualRetroactiveMode(false);
              setManualOpen(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg whitespace-nowrap"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Pedido Manual</span>
          </button>
        </div>
      </div>

      {scannerOpen && (
        <KitchenQrScannerBar
          compact
          actorName="Expedição / Balcão"
          onOrderScanned={() => {
            // Realtime SSE channel automatically updates state.orders & whatsappLogs
          }}
        />
      )}

      {/* Pending Visual Alert Strip */}
      {pendingCount > 0 && (
        <div className="px-4 py-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl flex items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
          <span className="font-semibold">
            {pendingCount === 1
              ? '1 pedido pendente aguardando aceite da cozinha.'
              : `${pendingCount} pedidos pendentes aguardando aceite da cozinha.`}
          </span>
          <span className="font-mono-tabular">
            Clique em &ldquo;Aceitar e Preparar&rdquo; para iniciar o preparo
          </span>
        </div>
      )}

      {/* Unified KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Pendentes</p>
          <p className="mt-1 text-2xl font-bold font-mono-tabular text-amber-700 dark:text-amber-400">
            {pendingCount}
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Em Preparo</p>
          <p className="mt-1 text-2xl font-bold font-mono-tabular text-brand-600 dark:text-brand-400">
            {inPrepCount}
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Prontos / Em Rota</p>
          <p className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
            {inTransitCount}
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {isViewingToday ? 'Faturamento do Turno (Hoje)' : 'Faturamento do Dia'}
          </p>
          <p className="mt-1 text-2xl font-bold font-mono-tabular text-emerald-700 dark:text-emerald-400">
            {formatCurrencyBRL(revenueToday)}
          </p>
        </div>
      </section>

      {/* Toolbar: Search + Kanban/List Toggle */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative w-full lg:max-w-xs">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar #pedido, cliente ou bairro..."
            aria-label="Buscar pedidos"
            className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
            <Calendar className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
            <input
              type="date"
              value={selectedDateKey}
              max={todayKey}
              onChange={(e) => {
                if (e.target.value) setSelectedDateKey(e.target.value);
              }}
              aria-label="Filtrar pedidos por data"
              className="text-xs font-medium text-slate-700 dark:text-slate-200 bg-transparent outline-none font-mono-tabular"
            />
            {!isViewingToday && (
              <button
                type="button"
                onClick={() => setSelectedDateKey(todayKey)}
                className="ml-1 px-2 py-0.5 text-[11px] font-semibold text-brand-700 dark:text-brand-300 bg-brand-50 dark:bg-brand-950/50 hover:bg-brand-100 dark:hover:bg-brand-900/60 rounded transition-colors whitespace-nowrap"
              >
                Hoje
              </button>
            )}
          </div>

          {viewMode === 'lista' && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
              {(
                [
                  { id: 'todos', label: 'Todos' },
                  { id: 'pendente', label: 'Pendentes' },
                  { id: 'preparo', label: 'Preparo' },
                  { id: 'pronto', label: 'Prontos' },
                  { id: 'entrega', label: 'Em Rota' },
                  { id: 'finalizado', label: 'Finalizados' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                    statusFilter === tab.id
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}

          <div
            role="group"
            aria-label="Modo de visualização"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
          >
            <button
              type="button"
              onClick={() => setViewMode('kanban')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                viewMode === 'kanban'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Columns3 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Kanban</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('lista')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                viewMode === 'lista'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <List className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Lista</span>
            </button>
          </div>
        </div>
      </div>

      {/* KANBAN VIEW */}
      {viewMode === 'kanban' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4 items-start">
          {KANBAN_COLUMNS.map((col) => {
            const columnOrders = filteredOrders.filter(
              (o) => o.status === col.status,
            );
            return (
              <section
                key={col.status}
                className="bg-slate-100/70 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-3 min-h-[260px]"
              >
                <div className="flex items-center justify-between px-1">
                  <h2 className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    {col.title}
                  </h2>
                  <span className="text-xs font-mono-tabular font-semibold text-slate-500 dark:text-slate-400">
                    {columnOrders.length}
                  </span>
                </div>

                {columnOrders.length === 0 ? (
                  <p className="py-10 text-center text-xs text-slate-400 dark:text-slate-500">
                    Sem pedidos
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {columnOrders.map((order) => {
                      const meta = ORDER_STATUS_META[order.status];
                      const chosenCourierId =
                        dispatchCouriers[order.id] ??
                        order.courierId ??
                        defaultCourierId;
                      const assignedCourier = state.couriers.find(
                        (c) => c.id === order.courierId,
                      );

                      const isPriority = order.priority === 'prioritario';
                      return (
                        <article
                          key={order.id}
                          className={`bg-white dark:bg-slate-900 border rounded-lg p-3.5 space-y-2.5 ${
                            isPriority &&
                            (order.status === 'pendente' ||
                              order.status === 'preparo')
                              ? 'border-red-300 dark:border-red-800 bg-red-50/40 dark:bg-red-950/15'
                              : order.status === 'pendente'
                                ? 'border-amber-300 dark:border-amber-700'
                                : 'border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div
                            onClick={() => setSelectedOrder(order)}
                            className="cursor-pointer space-y-1.5"
                          >
                            {isPriority && (
                              <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-red-700 dark:text-red-300 uppercase tracking-wide">
                                <span className="inline-flex items-center gap-1">
                                  <Flame className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Prioritário</span>
                                </span>
                                {order.priorityAcknowledgedAt && (
                                  <span className="font-mono-tabular font-semibold normal-case text-emerald-700 dark:text-emerald-400">
                                    Ciente {formatTimeBR(order.priorityAcknowledgedAt)}
                                  </span>
                                )}
                              </div>
                            )}

                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                                #{order.orderNumber}
                                {order.retroactive && (
                                  <span className="ml-1.5 font-sans font-semibold text-[10px] text-amber-700 dark:text-amber-400">
                                    · Retroativo
                                  </span>
                                )}
                              </span>
                              <span className="font-mono-tabular text-slate-500 dark:text-slate-400">
                                {order.retroactive
                                  ? formatDateTimeBR(order.createdAt)
                                  : formatTimeBR(order.createdAt)}
                              </span>
                            </div>

                            <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                              {order.customerName}
                            </p>
                            {isPriority && order.priorityReason && (
                              <p className="text-[11px] font-medium text-red-700 dark:text-red-300 truncate">
                                {order.priorityReason}
                              </p>
                            )}

                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {ORDER_SOURCE_LABEL[order.source]} ·{' '}
                              {order.deliveryMode === 'retirada'
                                ? 'Retirada'
                                : order.deliveryMode === 'salao'
                                  ? order.tableNumber
                                    ? `Salão (${order.tableNumber})`
                                    : 'Almoço no Salão'
                                  : order.neighborhood}
                            </p>

                            <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                              {order.items
                                .map((i) => `${i.quantity}x ${i.name}`)
                                .join(', ')}
                            </p>

                            <div className="pt-1 flex items-center justify-between text-xs">
                              <span className="text-slate-500 dark:text-slate-400 truncate">
                                {getOrderPaymentLabel(order, state.store)}
                                {order.status !== 'cancelado' &&
                                  resolveOrderPaymentStatus(order) === 'pendente' && (
                                    <span className="ml-1.5 font-semibold text-amber-700 dark:text-amber-400">
                                      · Pgto pendente
                                    </span>
                                  )}
                              </span>
                              <span className="font-mono-tabular font-bold text-slate-900 dark:text-white shrink-0">
                                {formatCurrencyBRL(order.total)}
                              </span>
                            </div>
                          </div>

                          {order.status === 'pronto' &&
                            order.deliveryMode === 'entrega' && (
                              <select
                                aria-label={`Entregador pedido ${order.orderNumber}`}
                                value={chosenCourierId}
                                onChange={(e) =>
                                  setDispatchCouriers((prev) => ({
                                    ...prev,
                                    [order.id]: e.target.value,
                                  }))
                                }
                                className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
                              >
                                {state.couriers.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    Motoboy: {c.name}
                                  </option>
                                ))}
                              </select>
                            )}

                          {order.status === 'entrega' && assignedCourier && (
                            <p className="text-[11px] text-indigo-700 dark:text-indigo-400 truncate">
                              Com: {assignedCourier.name}
                            </p>
                          )}

                          {meta.nextStatus && (
                            meta.nextStatus === 'finalizado' && order.status === 'entrega' ? (
                              confirmFinalizeOrderId === order.id ? (
                                <div className="grid grid-cols-2 gap-1.5">
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      setConfirmFinalizeOrderId(null);
                                      await onUpdateOrderStatus(
                                        order.id,
                                        'finalizado',
                                        order.courierId,
                                      );
                                    }}
                                    className="py-1.5 px-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors"
                                  >
                                    Sim, Entregue
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmFinalizeOrderId(null)}
                                    className="py-1.5 px-2 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md transition-colors"
                                  >
                                    Cancelar
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmFinalizeOrderId(order.id)}
                                  className="w-full py-1.5 px-2.5 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-md transition-colors"
                                >
                                  {meta.nextLabel}
                                </button>
                              )
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  const isReadyLocal =
                                    order.status === 'pronto' &&
                                    order.deliveryMode !== 'entrega';
                                  const targetStatus: OrderStatus = isReadyLocal
                                    ? 'finalizado'
                                    : meta.nextStatus!;
                                  onUpdateOrderStatus(
                                    order.id,
                                    targetStatus,
                                    targetStatus === 'entrega' &&
                                      order.deliveryMode === 'entrega'
                                      ? chosenCourierId
                                      : order.courierId,
                                  );
                                }}
                                className="w-full py-1.5 px-2.5 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-md transition-colors"
                              >
                                {order.status === 'pronto' &&
                                order.deliveryMode === 'salao'
                                  ? 'Servir / Finalizar'
                                  : order.status === 'pronto' &&
                                      order.deliveryMode === 'retirada'
                                    ? 'Entregar no Balcão'
                                    : meta.nextLabel}
                              </button>
                            )
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        /* COMPACT LIST VIEW */
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {filteredOrders.length === 0 ? (
            <div className="py-12 px-6 text-center text-sm text-slate-500">
              Nenhum pedido localizado com os filtros atuais.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-5">Pedido</th>
                    <th className="py-3 px-4">Cliente / Origem</th>
                    <th className="py-3 px-4">Pagamento</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Total</th>
                    <th className="py-3 px-5 text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {filteredOrders.map((order) => {
                    const meta = ORDER_STATUS_META[order.status];
                    return (
                      <tr
                        key={order.id}
                        onClick={() => setSelectedOrder(order)}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                      >
                        <td className="py-3 px-5 font-mono-tabular text-xs font-bold whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span>#{order.orderNumber}</span>
                            {order.priority === 'prioritario' && (
                              <Flame
                                className="w-3.5 h-3.5 text-red-600 dark:text-red-400"
                                aria-label="Prioritário"
                              />
                            )}
                          </div>
                          <div className="font-normal text-slate-500">
                            {order.retroactive
                              ? `${formatDateTimeBR(order.createdAt)} · Retroativo`
                              : formatTimeBR(order.createdAt)}
                          </div>
                        </td>
                        <td className="py-3 px-4 min-w-[200px]">
                          <div className="font-medium text-slate-900 dark:text-white flex items-center gap-2">
                            <span>{order.customerName}</span>
                            {order.priority === 'prioritario' && (
                              <span className="text-[11px] font-bold text-red-700 dark:text-red-300 uppercase">
                                Prioritário
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500">
                            {ORDER_SOURCE_LABEL[order.source]} ·{' '}
                            {order.deliveryMode === 'retirada'
                              ? 'Retirada'
                              : order.deliveryMode === 'salao'
                                ? order.tableNumber
                                  ? `Salão (${order.tableNumber})`
                                  : 'Almoço no Salão'
                                : order.neighborhood}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          <div>{getOrderPaymentLabel(order, state.store)}</div>
                          {order.status !== 'cancelado' &&
                            resolveOrderPaymentStatus(order) === 'pendente' && (
                              <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                                Pgto pendente
                              </div>
                            )}
                        </td>
                        <td className="py-3 px-4 text-xs font-semibold whitespace-nowrap">
                          <span className={meta.textClass}>{meta.label}</span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono-tabular text-xs font-bold whitespace-nowrap">
                          {formatCurrencyBRL(order.total)}
                        </td>
                        <td
                          className="py-3 px-5 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setSelectedOrder(order)}
                              aria-label={`Abrir comanda #${order.orderNumber}`}
                              className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded-md"
                            >
                              <Printer className="w-4 h-4" />
                            </button>
                            {meta.nextStatus && (
                              meta.nextStatus === 'finalizado' && order.status === 'entrega' ? (
                                confirmFinalizeOrderId === order.id ? (
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        setConfirmFinalizeOrderId(null);
                                        await onUpdateOrderStatus(
                                          order.id,
                                          'finalizado',
                                          order.courierId,
                                        );
                                      }}
                                      className="px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md"
                                    >
                                      Confirmar Entregue?
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmFinalizeOrderId(null)}
                                      className="px-2 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-md"
                                    >
                                      Não
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmFinalizeOrderId(order.id)}
                                    className="px-3 py-1.5 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-md"
                                  >
                                    {meta.nextLabel}
                                  </button>
                                )
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const isReadyLocal =
                                      order.status === 'pronto' &&
                                      order.deliveryMode !== 'entrega';
                                    const targetStatus: OrderStatus = isReadyLocal
                                      ? 'finalizado'
                                      : meta.nextStatus!;
                                    onUpdateOrderStatus(
                                      order.id,
                                      targetStatus,
                                      targetStatus === 'entrega' &&
                                        order.deliveryMode === 'entrega'
                                        ? order.courierId ?? defaultCourierId
                                        : order.courierId,
                                    );
                                  }}
                                  className="px-3 py-1.5 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-md"
                                >
                                  {order.status === 'pronto' &&
                                  order.deliveryMode === 'salao'
                                    ? 'Servir / Finalizar'
                                    : order.status === 'pronto' &&
                                        order.deliveryMode === 'retirada'
                                      ? 'Entregar no Balcão'
                                      : meta.nextLabel}
                                </button>
                              )
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <ManualOrderModal
        open={manualOpen}
        onClose={() => {
          setManualOpen(false);
          setManualRetroactiveMode(false);
          onClearPreselectedCustomer?.();
        }}
        state={state}
        preselectedCustomer={preselectedCustomer}
        initialRetroactive={manualRetroactiveMode}
        onOrderCreated={onOrderCreated}
      />

      <OrderDetailDrawer
        order={activeSelectedOrder}
        store={state.store}
        couriers={state.couriers}
        onClose={() => setSelectedOrder(null)}
        onUpdateStatus={onUpdateOrderStatus}
        onUpdatePriority={onUpdateOrderPriority}
        onUpdatePaymentStatus={onUpdateOrderPaymentStatus}
        onDeleteOrder={onDeleteOrder}
      />
    </div>
  );
}
