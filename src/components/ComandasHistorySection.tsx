'use client';

import { useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  History,
  Printer,
  Receipt,
  Search,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  formatCurrencyBRL,
  formatDateTimeBR,
  getOrderPaymentLabel,
  ORDER_SOURCE_LABEL,
  ORDER_STATUS_META,
  PAYMENT_STATUS_META,
  resolveOrderPaymentStatus,
} from '@/lib/formatters';
import { getStorePaymentMethods } from '@/lib/delivery-pricing';
import { OrderDetailDrawer } from '@/components/OrderDetailDrawer';
import { ThermalBatchPrintSheet } from '@/components/ThermalBatchPrintSheet';
import type {
  DeliveryStoreState,
  Order,
  OrderPaymentStatus,
  OrderPriority,
  OrderSource,
  OrderStatus,
  PaymentMethod,
} from '@/types/delivery';

interface ComandasHistorySectionProps {
  state: DeliveryStoreState;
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
  onUpdateOrderPaymentStatus: (
    orderId: string,
    paymentStatus: OrderPaymentStatus,
  ) => Promise<void>;
  onDeleteOrder?: (orderId: string) => Promise<void>;
  onDeleteOrders?: (orderIds: string[]) => Promise<void>;
}

type ComandaTab = 'fechadas' | 'pendentes_pagamento' | 'canceladas' | 'todas';
type PeriodPreset = 'todos' | 'hoje' | 'ontem' | '7d' | 'mes' | 'personalizado';

function toLocalDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getTodayDateKey(): string {
  return toLocalDateKey(new Date().toISOString());
}

function getYesterdayDateKey(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return toLocalDateKey(d.toISOString());
}

function csvCell(value: string | number): string {
  const text = String(value ?? '').replace(/"/g, '""');
  return `"${text}"`;
}

export function ComandasHistorySection({
  state,
  onUpdateOrderStatus,
  onUpdateOrderPriority,
  onUpdateOrderPaymentStatus,
  onDeleteOrder,
  onDeleteOrders,
}: ComandasHistorySectionProps) {
  const [activeTab, setActiveTab] = useState<ComandaTab>('fechadas');
  const [period, setPeriod] = useState<PeriodPreset>('todos');
  const [customStart, setCustomStart] = useState<string>(() => getTodayDateKey());
  const [customEnd, setCustomEnd] = useState<string>(() => getTodayDateKey());
  const [sourceFilter, setSourceFilter] = useState<'todos' | OrderSource>('todos');
  const [paymentFilter, setPaymentFilter] = useState<'todos' | PaymentMethod>('todos');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [printBatchOrders, setPrintBatchOrders] = useState<Order[]>([]);
  const [printBatchTitle, setPrintBatchTitle] = useState(
    'COMANDAS PENDENTES DE PAGAMENTO',
  );
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [confirmDeleteOrderId, setConfirmDeleteOrderId] = useState<string | null>(
    null,
  );
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);
  const [batchDeleting, setBatchDeleting] = useState(false);

  const todayKey = useMemo(() => getTodayDateKey(), []);
  const yesterdayKey = useMemo(() => getYesterdayDateKey(), []);

  const periodFilteredOrders = useMemo(() => {
    const query = search.trim().toLowerCase();
    const now = new Date();
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(now.getDate() - 6);
    const sevenDaysKey = toLocalDateKey(sevenDaysAgo.toISOString());
    const monthPrefix = todayKey.slice(0, 7);

    return [...state.orders]
      .filter((order) => {
        const dayKey = toLocalDateKey(order.createdAt);
        if (period === 'hoje' && dayKey !== todayKey) return false;
        if (period === 'ontem' && dayKey !== yesterdayKey) return false;
        if (period === '7d' && dayKey < sevenDaysKey) return false;
        if (period === 'mes' && !dayKey.startsWith(monthPrefix)) return false;
        if (period === 'personalizado') {
          if (customStart && dayKey < customStart) return false;
          if (customEnd && dayKey > customEnd) return false;
        }
        if (sourceFilter !== 'todos' && order.source !== sourceFilter) return false;
        if (paymentFilter !== 'todos' && order.paymentMethod !== paymentFilter) {
          return false;
        }
        if (!query) return true;
        const itemsText = order.items.map((i) => i.name).join(' ').toLowerCase();
        return (
          String(order.orderNumber).includes(query) ||
          order.customerName.toLowerCase().includes(query) ||
          order.customerPhone.includes(query.replace(/\D/g, '') || query) ||
          (order.tableNumber ?? '').toLowerCase().includes(query) ||
          order.neighborhood.toLowerCase().includes(query) ||
          itemsText.includes(query)
        );
      })
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
  }, [
    state.orders,
    period,
    customStart,
    customEnd,
    sourceFilter,
    paymentFilter,
    search,
    todayKey,
    yesterdayKey,
  ]);

  const closedOrders = useMemo(
    () => periodFilteredOrders.filter((o) => o.status === 'finalizado'),
    [periodFilteredOrders],
  );

  const pendingPaymentOrders = useMemo(
    () =>
      periodFilteredOrders.filter(
        (o) =>
          o.status !== 'cancelado' &&
          resolveOrderPaymentStatus(o) === 'pendente',
      ),
    [periodFilteredOrders],
  );

  const canceledOrders = useMemo(
    () => periodFilteredOrders.filter((o) => o.status === 'cancelado'),
    [periodFilteredOrders],
  );

  const paidOrders = useMemo(
    () =>
      periodFilteredOrders.filter(
        (o) =>
          o.status !== 'cancelado' && resolveOrderPaymentStatus(o) === 'pago',
      ),
    [periodFilteredOrders],
  );

  const visibleOrders = useMemo(() => {
    switch (activeTab) {
      case 'fechadas':
        return closedOrders;
      case 'pendentes_pagamento':
        return pendingPaymentOrders;
      case 'canceladas':
        return canceledOrders;
      default:
        return periodFilteredOrders;
    }
  }, [
    activeTab,
    closedOrders,
    pendingPaymentOrders,
    canceledOrders,
    periodFilteredOrders,
  ]);

  const closedRevenue = useMemo(
    () => closedOrders.reduce((sum, o) => sum + o.total, 0),
    [closedOrders],
  );
  const pendingPaymentTotal = useMemo(
    () => pendingPaymentOrders.reduce((sum, o) => sum + o.total, 0),
    [pendingPaymentOrders],
  );
  const paidTotal = useMemo(
    () => paidOrders.reduce((sum, o) => sum + o.total, 0),
    [paidOrders],
  );
  const canceledTotal = useMemo(
    () => canceledOrders.reduce((sum, o) => sum + o.total, 0),
    [canceledOrders],
  );

  const activeSelectedOrder = useMemo(() => {
    if (!selectedOrder) return null;
    return state.orders.find((o) => o.id === selectedOrder.id) ?? selectedOrder;
  }, [selectedOrder, state.orders]);

  const selectedVisibleOrders = useMemo(
    () => visibleOrders.filter((o) => selectedIds.includes(o.id)),
    [visibleOrders, selectedIds],
  );

  const allVisibleSelected =
    visibleOrders.length > 0 &&
    visibleOrders.every((o) => selectedIds.includes(o.id));

  const toggleSelectOrder = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(visibleOrders.map((o) => o.id));
    }
  };

  const triggerBatchPrint = (ordersToPrint: Order[], title: string) => {
    if (ordersToPrint.length === 0) return;
    setSelectedOrder(null);
    setPrintBatchTitle(title);
    setPrintBatchOrders(ordersToPrint);
    setTimeout(() => {
      window.print();
    }, 80);
  };

  const handleTogglePayment = async (order: Order) => {
    const current = resolveOrderPaymentStatus(order);
    const next: OrderPaymentStatus = current === 'pago' ? 'pendente' : 'pago';
    setBusyOrderId(order.id);
    try {
      await onUpdateOrderPaymentStatus(order.id, next);
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleDeleteSingleOrder = async (orderId: string) => {
    if (!onDeleteOrder) return;
    setBusyOrderId(orderId);
    try {
      await onDeleteOrder(orderId);
      setSelectedIds((prev) => prev.filter((id) => id !== orderId));
      if (selectedOrder?.id === orderId) {
        setSelectedOrder(null);
      }
      setConfirmDeleteOrderId(null);
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleDeleteSelectedBatch = async () => {
    const ids = selectedVisibleOrders.map((o) => o.id);
    if (ids.length === 0) return;
    setBatchDeleting(true);
    try {
      if (onDeleteOrders) {
        await onDeleteOrders(ids);
      } else if (onDeleteOrder) {
        for (const id of ids) {
          await onDeleteOrder(id);
        }
      }
      setSelectedIds([]);
      setConfirmBatchDelete(false);
    } finally {
      setBatchDeleting(false);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'Comanda',
      'Data/Hora',
      'Cliente',
      'Telefone',
      'Canal',
      'Modalidade',
      'Status Pedido',
      'Forma Pagamento',
      'Situacao Pagamento',
      'Itens',
      'Subtotal',
      'Taxa Entrega',
      'Desconto',
      'Total Bruto',
      'Desconto Plataforma',
      'Liquido Loja',
    ];
    const rows = visibleOrders.map((order) => {
      const payStatus =
        order.status === 'cancelado'
          ? 'Cancelado'
          : PAYMENT_STATUS_META[resolveOrderPaymentStatus(order)].label;
      const platformFee =
        typeof order.platformFeeAmount === 'number' && order.platformFeeAmount > 0
          ? order.platformFeeAmount
          : 0;
      const netTotal =
        typeof order.netTotal === 'number' && Number.isFinite(order.netTotal)
          ? order.netTotal
          : Math.max(0, order.total - platformFee);
      return [
        `#${order.orderNumber}`,
        formatDateTimeBR(order.createdAt),
        order.customerName,
        order.customerPhone || '',
        ORDER_SOURCE_LABEL[order.source],
        order.deliveryMode === 'salao'
          ? order.tableNumber || 'Salão'
          : order.deliveryMode === 'retirada'
            ? 'Retirada'
            : order.neighborhood,
        ORDER_STATUS_META[order.status].label,
        getOrderPaymentLabel(order, state.store),
        payStatus,
        order.items.map((i) => `${i.quantity}x ${i.name}`).join(' | '),
        order.subtotal.toFixed(2),
        order.deliveryFee.toFixed(2),
        order.discount.toFixed(2),
        order.total.toFixed(2),
        platformFee.toFixed(2),
        netTotal.toFixed(2),
      ]
        .map(csvCell)
        .join(';');
    });

    const csv = '\uFEFF' + [headers.map(csvCell).join(';'), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `comandas-${activeTab}-${todayKey}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
            Comandas Fechadas e Pendentes
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Consulte o histórico completo de comandas finalizadas, controle recebimentos em aberto e imprima comandas pendentes de pagamento em 80mm.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {selectedVisibleOrders.length > 0 && (
            <>
              <button
                type="button"
                onClick={() =>
                  triggerBatchPrint(
                    selectedVisibleOrders,
                    `COMANDAS SELECIONADAS (${selectedVisibleOrders.length})`,
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Imprimir Selecionadas ({selectedVisibleOrders.length})</span>
              </button>

              {(onDeleteOrders || onDeleteOrder) && (
                confirmBatchDelete ? (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={batchDeleting}
                      onClick={handleDeleteSelectedBatch}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {batchDeleting
                          ? 'Excluindo...'
                          : `Confirmar (${selectedVisibleOrders.length})`}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={batchDeleting}
                      onClick={() => setConfirmBatchDelete(false)}
                      className="px-2.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmBatchDelete(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 hover:bg-red-100 dark:hover:bg-red-950/70 rounded-lg whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Excluir ({selectedVisibleOrders.length})</span>
                  </button>
                )
              )}
            </>
          )}

          <button
            type="button"
            disabled={pendingPaymentOrders.length === 0}
            onClick={() =>
              triggerBatchPrint(
                pendingPaymentOrders,
                'COMANDAS PENDENTES DE PAGAMENTO',
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-45 rounded-lg whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              Imprimir Pendentes ({pendingPaymentOrders.length})
            </span>
          </button>

          <button
            type="button"
            disabled={visibleOrders.length === 0}
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 rounded-lg whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Comandas Fechadas
          </p>
          <p className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
            {closedOrders.length}
          </p>
          <p className="mt-0.5 text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
            {formatCurrencyBRL(closedRevenue)}
          </p>
        </div>

        <div className="p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Pendentes de Pagamento
          </p>
          <p className="mt-1 text-2xl font-bold font-mono-tabular text-amber-700 dark:text-amber-400">
            {pendingPaymentOrders.length}
          </p>
          <p className="mt-0.5 text-xs font-mono-tabular font-semibold text-amber-700 dark:text-amber-400">
            A receber: {formatCurrencyBRL(pendingPaymentTotal)}
          </p>
        </div>

        <div className="p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Total Recebido (Pago)
          </p>
          <p className="mt-1 text-2xl font-bold font-mono-tabular text-emerald-700 dark:text-emerald-400">
            {formatCurrencyBRL(paidTotal)}
          </p>
          <p className="mt-0.5 text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
            {paidOrders.length} {paidOrders.length === 1 ? 'comanda' : 'comandas'}
          </p>
        </div>

        <div className="p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Canceladas
          </p>
          <p className="mt-1 text-2xl font-bold font-mono-tabular text-red-700 dark:text-red-400">
            {canceledOrders.length}
          </p>
          <p className="mt-0.5 text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
            {formatCurrencyBRL(canceledTotal)}
          </p>
        </div>
      </section>

      {/* Tabs + Filters */}
      <div className="space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Visualização de comandas"
            className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl"
          >
            {(
              [
                {
                  id: 'fechadas',
                  label: `Fechadas (${closedOrders.length})`,
                  icon: Receipt,
                },
                {
                  id: 'pendentes_pagamento',
                  label: `Pgto Pendente (${pendingPaymentOrders.length})`,
                  icon: Clock,
                },
                {
                  id: 'canceladas',
                  label: `Canceladas (${canceledOrders.length})`,
                  icon: XCircle,
                },
                {
                  id: 'todas',
                  label: `Todas (${periodFilteredOrders.length})`,
                  icon: History,
                },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setActiveTab(tab.id);
                    setSelectedIds([]);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-[#13151c] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full lg:max-w-xs">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar #comanda, cliente, mesa ou prato..."
              aria-label="Buscar no histórico de comandas"
              className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
            <select
              aria-label="Filtrar por período"
              value={period}
              onChange={(e) => setPeriod(e.target.value as PeriodPreset)}
              className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200"
            >
              <option value="todos">Todo o período</option>
              <option value="hoje">Hoje</option>
              <option value="ontem">Ontem</option>
              <option value="7d">Últimos 7 dias</option>
              <option value="mes">Este mês</option>
              <option value="personalizado">Intervalo personalizado</option>
            </select>
          </div>

          {period === 'personalizado' && (
            <div className="inline-flex items-center gap-2 text-xs">
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                aria-label="Data inicial"
                className="px-2.5 py-1.5 font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
              <span className="text-slate-400">até</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                aria-label="Data final"
                className="px-2.5 py-1.5 font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
          )}

          <select
            aria-label="Filtrar por canal"
            value={sourceFilter}
            onChange={(e) =>
              setSourceFilter(e.target.value as 'todos' | OrderSource)
            }
            className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200"
          >
            <option value="todos">Todos os canais</option>
            <option value="cardapio">Cardápio Digital</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="balcao">Balcão / Telefone</option>
            <option value="salao">Salão / Mesa</option>
            <option value="ifood">iFood</option>
            <option value="99food">99Food</option>
            <option value="outra_plataforma">Outra Plataforma</option>
          </select>

          <select
            aria-label="Filtrar por forma de pagamento"
            value={paymentFilter}
            onChange={(e) =>
              setPaymentFilter(e.target.value as 'todos' | PaymentMethod)
            }
            className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200"
          >
            <option value="todos">Todas formas de pgto</option>
            {getStorePaymentMethods(state.store).map((pm) => (
              <option key={pm.id} value={pm.id}>
                {pm.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Comandas Table */}
      <div className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {visibleOrders.length === 0 ? (
          <div className="py-14 px-6 text-center space-y-1.5">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              Nenhuma comanda encontrada neste filtro
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Ajuste o período, canal ou aba acima para visualizar outras comandas.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 pl-4 pr-2 w-10">
                    <input
                      type="checkbox"
                      aria-label="Selecionar todas as comandas visíveis"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      className="accent-brand-600 w-4 h-4 rounded"
                    />
                  </th>
                  <th className="py-3 px-3">Comanda / Data</th>
                  <th className="py-3 px-3">Cliente / Origem</th>
                  <th className="py-3 px-3">Itens</th>
                  <th className="py-3 px-3">Pagamento</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3 text-right">Total</th>
                  <th className="py-3 pl-3 pr-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {visibleOrders.map((order) => {
                  const statusMeta = ORDER_STATUS_META[order.status];
                  const payStatus = resolveOrderPaymentStatus(order);
                  const payMeta = PAYMENT_STATUS_META[payStatus];
                  const isChecked = selectedIds.includes(order.id);

                  return (
                    <tr
                      key={order.id}
                      onClick={() => setSelectedOrder(order)}
                      className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer ${
                        order.status !== 'cancelado' && payStatus === 'pendente'
                          ? 'bg-amber-50/35 dark:bg-amber-950/10'
                          : ''
                      }`}
                    >
                      <td
                        className="py-3 pl-4 pr-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          aria-label={`Selecionar comanda #${order.orderNumber}`}
                          checked={isChecked}
                          onChange={() => toggleSelectOrder(order.id)}
                          className="accent-brand-600 w-4 h-4 rounded"
                        />
                      </td>

                      <td className="py-3 px-3 font-mono-tabular whitespace-nowrap">
                        <div className="font-bold text-slate-900 dark:text-white">
                          #{order.orderNumber}
                          {order.retroactive && (
                            <span className="ml-1.5 font-sans font-semibold text-[10px] text-amber-700 dark:text-amber-400">
                              · Retro
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatDateTimeBR(order.createdAt)}
                        </div>
                      </td>

                      <td className="py-3 px-3 min-w-[180px]">
                        <div className="font-semibold text-slate-900 dark:text-white truncate max-w-[220px]">
                          {order.customerName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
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

                      <td className="py-3 px-3 max-w-[240px]">
                        <p className="text-slate-700 dark:text-slate-300 truncate">
                          {order.items
                            .map((i) => `${i.quantity}x ${i.name}`)
                            .join(', ')}
                        </p>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="text-slate-700 dark:text-slate-300">
                          {getOrderPaymentLabel(order, state.store)}
                        </div>
                        {order.status !== 'cancelado' && (
                          <div className={`text-[11px] font-semibold ${payMeta.textClass}`}>
                            {payMeta.shortLabel}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap font-semibold">
                        <span className={statusMeta.textClass}>
                          {statusMeta.label}
                        </span>
                      </td>

                      <td className="py-3 px-3 text-right font-mono-tabular whitespace-nowrap">
                        <div className="font-bold text-slate-900 dark:text-white">
                          {formatCurrencyBRL(order.total)}
                        </div>
                        {typeof order.platformFeeAmount === 'number' &&
                          order.platformFeeAmount > 0 && (
                            <div className="text-[10px] font-medium text-red-600 dark:text-red-400">
                              −{formatCurrencyBRL(order.platformFeeAmount)} plat. · Líq.{' '}
                              {formatCurrencyBRL(
                                order.netTotal ??
                                  Math.max(0, order.total - order.platformFeeAmount),
                              )}
                            </div>
                          )}
                      </td>

                      <td
                        className="py-3 pl-3 pr-4 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          {order.status !== 'cancelado' && (
                            <button
                              type="button"
                              disabled={busyOrderId === order.id}
                              onClick={() => handleTogglePayment(order)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors disabled:opacity-50 ${
                                payStatus === 'pendente'
                                  ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-amber-100 dark:hover:bg-amber-950/50 hover:text-amber-800 dark:hover:text-amber-300'
                              }`}
                            >
                              {payStatus === 'pendente' ? (
                                <>
                                  <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                                  <span>Quitar</span>
                                </>
                              ) : (
                                <>
                                  <Clock className="w-3 h-3" aria-hidden="true" />
                                  <span>Pendente</span>
                                </>
                              )}
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              triggerBatchPrint(
                                [order],
                                payStatus === 'pendente'
                                  ? `COMANDA #${order.orderNumber} - PENDENTE`
                                  : `COMANDA #${order.orderNumber}`,
                              )
                            }
                            title="Imprimir comanda 80mm"
                            aria-label={`Imprimir comanda #${order.orderNumber}`}
                            className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md"
                          >
                            <Printer className="w-4 h-4" />
                          </button>

                          {onDeleteOrder && (
                            confirmDeleteOrderId === order.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={busyOrderId === order.id}
                                  onClick={() => handleDeleteSingleOrder(order.id)}
                                  className="px-2 py-1 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-md"
                                >
                                  Excluir
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteOrderId(null)}
                                  className="px-1.5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-md"
                                >
                                  Não
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteOrderId(order.id)}
                                title="Excluir comanda"
                                aria-label={`Excluir comanda #${order.orderNumber}`}
                                className="p-1.5 text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md"
                              >
                                <Trash2 className="w-4 h-4" />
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

      {/* Print-only 80mm batch container */}
      {!activeSelectedOrder && printBatchOrders.length > 0 && (
        <ThermalBatchPrintSheet
          orders={printBatchOrders}
          store={state.store}
          title={printBatchTitle}
        />
      )}

      {/* Full Comanda Detail & Reprint Drawer */}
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
