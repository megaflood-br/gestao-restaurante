'use client';

import { useEffect, useState } from 'react';
import { Printer, X, Bike, Flame, CheckCircle2, Clock, Trash2 } from 'lucide-react';
import {
  formatCurrencyBRL,
  formatDateTimeBR,
  formatTimeBR,
  getOrderPaymentLabel,
  ORDER_SOURCE_LABEL,
  ORDER_STATUS_META,
  PAYMENT_STATUS_META,
  resolveOrderPaymentStatus,
} from '@/lib/formatters';
import { KitchenTicketQr } from '@/components/KitchenTicketQr';
import { printThermal80mmOrder } from '@/lib/thermal-printer';
import type {
  Courier,
  Order,
  OrderPaymentStatus,
  OrderPriority,
  OrderStatus,
  StoreSettings,
} from '@/types/delivery';

interface OrderDetailDrawerProps {
  order: Order | null;
  store: StoreSettings;
  couriers: Courier[];
  onClose: () => void;
  onUpdateStatus: (
    orderId: string,
    status: OrderStatus,
    courierId?: string,
  ) => Promise<void>;
  onUpdatePriority?: (
    orderId: string,
    priority: OrderPriority,
    priorityReason?: string,
  ) => Promise<void>;
  onUpdatePaymentStatus?: (
    orderId: string,
    paymentStatus: OrderPaymentStatus,
  ) => Promise<void> | void;
  onDeleteOrder?: (orderId: string) => Promise<void> | void;
}

export function OrderDetailDrawer({
  order,
  store,
  couriers,
  onClose,
  onUpdateStatus,
  onUpdatePriority,
  onUpdatePaymentStatus,
  onDeleteOrder,
}: OrderDetailDrawerProps) {
  const [selectedCourierId, setSelectedCourierId] = useState('');
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmFinalize, setConfirmFinalize] = useState(false);
  const [updatingPriority, setUpdatingPriority] = useState(false);
  const [updatingPayment, setUpdatingPayment] = useState(false);

  useEffect(() => {
    if (order) {
      setSelectedCourierId(
        order.courierId ??
          couriers.find((c) => c.status === 'disponivel')?.id ??
          couriers[0]?.id ??
          '',
      );
      setConfirmCancel(false);
      setConfirmDelete(false);
      setDeleting(false);
      setConfirmFinalize(false);
    }
  }, [order, couriers]);

  if (!order) return null;

  const statusMeta = ORDER_STATUS_META[order.status];
  const paymentStatus = resolveOrderPaymentStatus(order);
  const paymentStatusMeta = PAYMENT_STATUS_META[paymentStatus];
  const assignedCourier = couriers.find((c) => c.id === order.courierId);

  const isReadyInHouse =
    order.status === 'pronto' && order.deliveryMode !== 'entrega';
  const effectiveNextStatus: OrderStatus | undefined = isReadyInHouse
    ? 'finalizado'
    : statusMeta.nextStatus;
  const effectiveNextLabel =
    order.status === 'pronto' && order.deliveryMode === 'salao'
      ? 'Servir / Finalizar'
      : order.status === 'pronto' && order.deliveryMode === 'retirada'
        ? 'Entregar no Balcão'
        : statusMeta.nextLabel;

  const handleAdvance = async () => {
    if (!effectiveNextStatus) return;
    const courierForNext =
      effectiveNextStatus === 'entrega' && order.deliveryMode === 'entrega'
        ? selectedCourierId
        : order.courierId;
    await onUpdateStatus(order.id, effectiveNextStatus, courierForNext);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="order-drawer-title"
    >
      <div
        className="fixed inset-0 bg-slate-950/55"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-lg bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 h-full flex flex-col">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
              Pedido #{order.orderNumber} · {ORDER_SOURCE_LABEL[order.source]} ·{' '}
              {order.retroactive
                ? formatDateTimeBR(order.createdAt)
                : formatTimeBR(order.createdAt)}
            </p>
            <h2
              id="order-drawer-title"
              className="mt-1 text-lg font-bold text-slate-900 dark:text-white"
            >
              {order.customerName}
            </h2>
            <p className={`mt-0.5 text-xs font-semibold ${statusMeta.textClass}`}>
              {statusMeta.label}
              {order.retroactive ? ' · Comanda Retroativa' : ''}
              {order.priority === 'prioritario' ? ' · Prioridade Máxima Cozinha' : ''}
              {order.stockDeducted
                ? ' · Estoque baixado automaticamente'
                : order.status === 'cancelado'
                  ? ' · Estoque estornado'
                  : ''}
            </p>
            {order.retroactive && (
              <p className="mt-0.5 text-[11px] text-amber-700 dark:text-amber-400">
                {order.retroactiveNote ? `${order.retroactiveNote} · ` : ''}
                {order.retroactiveRecordedAt
                  ? `Registrado no sistema em ${formatDateTimeBR(order.retroactiveRecordedAt)}`
                  : 'Lançamento retroativo'}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void printThermal80mmOrder(order, store, { copies: 1 });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Comanda 80mm</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar detalhes do pedido"
              className="p-2 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Customer & Logistics */}
          <div className="grid grid-cols-2 gap-4 text-xs pb-5 border-b border-slate-200 dark:border-slate-800">
            <div>
              <p className="text-slate-500 dark:text-slate-400">WhatsApp</p>
              <p className="mt-0.5 font-mono-tabular font-medium text-slate-900 dark:text-white">
                {order.customerPhone}
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">Pagamento</p>
              <p className="mt-0.5 font-medium text-slate-900 dark:text-white">
                {getOrderPaymentLabel(order, store)}
                {order.changeFor
                  ? ` (Troco p/ ${formatCurrencyBRL(order.changeFor)})`
                  : ''}
              </p>
              {typeof order.paymentFeeAmount === 'number' &&
                order.paymentFeeAmount > 0 && (
                  <p className="mt-0.5 text-[11px] font-mono-tabular text-amber-700 dark:text-amber-400">
                    {order.paymentFeePassedToCustomer
                      ? `Taxa repassada ao cliente: +${formatCurrencyBRL(order.paymentFeeAmount)}`
                      : `Taxa operadora: -${formatCurrencyBRL(order.paymentFeeAmount)}${
                          !(typeof order.platformFeeAmount === 'number' && order.platformFeeAmount > 0)
                            ? ` · Líquido: ${formatCurrencyBRL(order.netTotal ?? Math.max(0, order.total - order.paymentFeeAmount))}`
                            : ''
                        }`}
                  </p>
                )}
              {typeof order.platformFeeAmount === 'number' &&
                order.platformFeeAmount > 0 && (
                  <p className="mt-0.5 text-[11px] font-mono-tabular text-red-700 dark:text-red-400">
                    Desconto {ORDER_SOURCE_LABEL[order.source]}: −
                    {formatCurrencyBRL(order.platformFeeAmount)}
                    {order.platformFeePercent ? ` (${order.platformFeePercent}%)` : ''}
                    {order.platformFeeNote ? ` · ${order.platformFeeNote}` : ''} · Líquido:{' '}
                    {formatCurrencyBRL(
                      order.netTotal ??
                        Math.max(
                          0,
                          order.total -
                            order.platformFeeAmount -
                            (!order.paymentFeePassedToCustomer && order.paymentFeeAmount
                              ? order.paymentFeeAmount
                              : 0),
                        ),
                    )}
                  </p>
                )}
            </div>
            <div className="col-span-2">
              <p className="text-slate-500 dark:text-slate-400">Endereço / Recebimento</p>
              <p className="mt-0.5 font-medium text-slate-900 dark:text-white">
                {order.address}
                {order.complement ? ` — ${order.complement}` : ''} · {order.neighborhood}
              </p>
            </div>
            {order.notes && (
              <div className="col-span-2">
                <p className="text-slate-500 dark:text-slate-400">Observações</p>
                <p className="mt-0.5 font-medium text-amber-700 dark:text-amber-400">
                  {order.notes}
                </p>
              </div>
            )}
          </div>

          {/* Payment Status Control */}
          {order.status !== 'cancelado' && (
            <div
              className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
                paymentStatus === 'pendente'
                  ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800'
                  : 'bg-emerald-50/60 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800/80'
              }`}
            >
              <div className="min-w-0 space-y-0.5 text-xs">
                <p className={`font-bold inline-flex items-center gap-1.5 ${paymentStatusMeta.textClass}`}>
                  {paymentStatus === 'pago' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>{paymentStatusMeta.label}</span>
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  {paymentStatus === 'pago'
                    ? order.paidAt
                      ? `Confirmado em ${formatDateTimeBR(order.paidAt)}`
                      : 'Pagamento confirmado'
                    : 'Valor ainda não quitado · pode imprimir para cobrança'}
                </p>
              </div>

              {onUpdatePaymentStatus && (
                <button
                  type="button"
                  disabled={updatingPayment}
                  onClick={async () => {
                    setUpdatingPayment(true);
                    const nextPay: OrderPaymentStatus =
                      paymentStatus === 'pago' ? 'pendente' : 'pago';
                    await onUpdatePaymentStatus(order.id, nextPay);
                    setUpdatingPayment(false);
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap disabled:opacity-50 ${
                    paymentStatus === 'pendente'
                      ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                      : 'bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                  }`}
                >
                  {paymentStatus === 'pendente'
                    ? 'Confirmar Pagamento'
                    : 'Marcar Pendente'}
                </button>
              )}
            </div>
          )}

          {/* Kitchen Priority Control */}
          {onUpdatePriority &&
            order.status !== 'finalizado' &&
            order.status !== 'cancelado' && (
              <div
                className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
                  order.priority === 'prioritario'
                    ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800'
                    : 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="min-w-0 space-y-0.5 text-xs">
                  <p className="font-bold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                    <Flame
                      className={`w-4 h-4 ${
                        order.priority === 'prioritario'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-400'
                      }`}
                    />
                    <span>
                      {order.priority === 'prioritario'
                        ? 'Pedido Prioritário Ativo'
                        : 'Prioridade Normal na Fila'}
                    </span>
                  </p>
                  {order.priority === 'prioritario' && order.priorityReason && (
                    <p className="text-red-700 dark:text-red-300">
                      Motivo: {order.priorityReason}
                    </p>
                  )}
                  {order.priorityAcknowledgedAt && (
                    <p className="font-mono-tabular text-emerald-700 dark:text-emerald-400">
                      Cozinha ciente às {formatTimeBR(order.priorityAcknowledgedAt)} ({order.priorityAcknowledgedBy || 'Cozinha'})
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  disabled={updatingPriority}
                  onClick={async () => {
                    setUpdatingPriority(true);
                    const nextPriority: OrderPriority =
                      order.priority === 'prioritario' ? 'normal' : 'prioritario';
                    await onUpdatePriority(
                      order.id,
                      nextPriority,
                      nextPriority === 'prioritario'
                        ? 'Elevado para prioritário pelo gestor'
                        : undefined,
                    );
                    setUpdatingPriority(false);
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap disabled:opacity-50 ${
                    order.priority === 'prioritario'
                      ? 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700'
                      : 'bg-red-600 hover:bg-red-700 text-white'
                  }`}
                >
                  {order.priority === 'prioritario'
                    ? 'Voltar para Normal'
                    : 'Alertar Cozinha (Prioritário)'}
                </button>
              </div>
            )}

          {/* Courier Assignment when applicable */}
          {order.deliveryMode === 'entrega' &&
            order.status !== 'finalizado' &&
            order.status !== 'cancelado' && (
              <div className="p-4 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                  <Bike className="w-4 h-4 text-brand-600 dark:text-brand-400" />
                  <span>Entregador Responsável</span>
                </div>
                <select
                  aria-label="Selecionar entregador"
                  value={selectedCourierId}
                  onChange={(e) => setSelectedCourierId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  {couriers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.vehicle})
                    </option>
                  ))}
                </select>
                {assignedCourier && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Atribuído atualmente: {assignedCourier.name}
                  </p>
                )}
              </div>
            )}

          {/* Thermal 80mm Receipt Block (Visible in UI & Print-Ready) */}
          <div className="thermal-receipt-80mm p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl font-mono-tabular text-xs space-y-3">
            <div className="text-center border-b border-dashed border-slate-300 dark:border-slate-700 pb-2">
              <p className="font-bold uppercase">{store.name}</p>
              <p>{store.phone}</p>
              <p className="mt-1 font-bold">
                {order.retroactive
                  ? `COMANDA RETROATIVA #${order.orderNumber}`
                  : `COMANDA #${order.orderNumber}`}
              </p>
              <p>{formatDateTimeBR(order.createdAt)}</p>
              {order.retroactiveNote && <p>REF: {order.retroactiveNote}</p>}
            </div>

            <div className="border-b border-dashed border-slate-300 dark:border-slate-700 pb-2 space-y-0.5">
              <p>CLIENTE: {order.customerName}</p>
              {order.customerPhone && <p>FONE: {order.customerPhone}</p>}
              <p>
                {order.deliveryMode === 'retirada'
                  ? 'RETIRADA NO BALCÃO'
                  : order.deliveryMode === 'salao'
                    ? order.tableNumber
                      ? `ALMOÇO NO SALÃO · ${order.tableNumber.toUpperCase()}`
                      : 'ALMOÇO NO SALÃO'
                    : `END: ${order.address} - ${order.neighborhood}`}
              </p>
              {order.complement && <p>COMP: {order.complement}</p>}
            </div>

            <div className="border-b border-dashed border-slate-300 dark:border-slate-700 pb-2 space-y-2">
              {order.items.map((item) => (
                <div key={item.id}>
                  <div className="flex justify-between font-semibold">
                    <span>
                      {item.quantity}x {item.name}
                    </span>
                    <span>{formatCurrencyBRL(item.totalPrice)}</span>
                  </div>
                  {item.selectedAddons.map((addon) => (
                    <div
                      key={`${item.id}-${addon.optionId}`}
                      className="pl-3 text-[11px] text-slate-600 dark:text-slate-400"
                    >
                      + {addon.optionName}
                    </div>
                  ))}
                  {item.notes && (
                    <div className="pl-3 text-[11px]">Obs: {item.notes}</div>
                  )}
                </div>
              ))}
            </div>

            <div className="space-y-1">
              <div className="flex justify-between">
                <span>SUBTOTAL</span>
                <span>{formatCurrencyBRL(order.subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span>TAXA ENTREGA</span>
                <span>{formatCurrencyBRL(order.deliveryFee)}</span>
              </div>
              {order.discount > 0 && (
                <div className="flex justify-between">
                  <span>DESCONTO ({order.couponCode})</span>
                  <span>-{formatCurrencyBRL(order.discount)}</span>
                </div>
              )}
              {order.paymentFeePassedToCustomer &&
                typeof order.paymentFeeAmount === 'number' &&
                order.paymentFeeAmount > 0 && (
                  <div className="flex justify-between">
                    <span>TAXA PAGAMENTO</span>
                    <span>+{formatCurrencyBRL(order.paymentFeeAmount)}</span>
                  </div>
                )}
              <div className="flex justify-between font-bold text-sm pt-1 border-t border-dashed border-slate-300 dark:border-slate-700">
                <span>TOTAL</span>
                <span>{formatCurrencyBRL(order.total)}</span>
              </div>
              {typeof order.platformFeeAmount === 'number' &&
                order.platformFeeAmount > 0 && (
                  <>
                    <div className="flex justify-between text-[11px] text-red-700 dark:text-red-400">
                      <span>DESC. PLATAFORMA ({ORDER_SOURCE_LABEL[order.source]})</span>
                      <span>-{formatCurrencyBRL(order.platformFeeAmount)}</span>
                    </div>
                    <div className="flex justify-between text-[11px] font-semibold">
                      <span>LÍQUIDO LOJA</span>
                      <span>
                        {formatCurrencyBRL(
                          order.netTotal ??
                            Math.max(0, order.total - order.platformFeeAmount),
                        )}
                      </span>
                    </div>
                  </>
                )}
              <p className="pt-1">
                PGTO: {getOrderPaymentLabel(order, store)}
              </p>
              {order.status !== 'cancelado' && (
                <p
                  className={
                    paymentStatus === 'pendente'
                      ? 'pt-1 font-bold text-center border border-dashed border-slate-500 dark:border-slate-500 py-1'
                      : 'text-[11px]'
                  }
                >
                  {paymentStatus === 'pendente'
                    ? '*** PENDENTE DE PAGAMENTO ***'
                    : 'SITUAÇÃO PGTO: PAGO'}
                </p>
              )}
            </div>

            <KitchenTicketQr order={order} />
          </div>
        </div>

        {/* Footer Actions */}
        {(order.status !== 'finalizado' && order.status !== 'cancelado') ||
        onDeleteOrder ? (
          <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {order.status !== 'finalizado' && order.status !== 'cancelado' && (
                confirmCancel ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await onUpdateStatus(order.id, 'cancelado');
                        onClose();
                      }}
                      className="px-3 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg"
                    >
                      Confirmar Cancelamento
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmCancel(false)}
                      className="px-2 py-2 text-xs text-slate-500 hover:underline"
                    >
                      Voltar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDelete(false);
                      setConfirmCancel(true);
                    }}
                    className="px-3 py-2 text-xs font-medium text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 rounded-lg"
                  >
                    Cancelar Pedido
                  </button>
                )
              )}

              {onDeleteOrder && (
                confirmDelete ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={async () => {
                        setDeleting(true);
                        await onDeleteOrder(order.id);
                        setDeleting(false);
                        onClose();
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {deleting ? 'Excluindo...' : 'Confirmar Exclusão'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => setConfirmDelete(false)}
                      className="px-2 py-2 text-xs text-slate-500 hover:underline"
                    >
                      Voltar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmCancel(false);
                      setConfirmDelete(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Excluir Comanda</span>
                  </button>
                )
              )}
            </div>

            {order.status !== 'finalizado' &&
              order.status !== 'cancelado' &&
              effectiveNextStatus && (
                effectiveNextStatus === 'finalizado' && order.status === 'entrega' ? (
                  confirmFinalize ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleAdvance}
                        className="px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
                      >
                        Confirmar Entregue?
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmFinalize(false)}
                        className="px-2.5 py-2 text-xs text-slate-600 dark:text-slate-300 hover:underline"
                      >
                        Voltar
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmFinalize(true)}
                      className="px-4 py-2 text-sm font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg whitespace-nowrap"
                    >
                      {effectiveNextLabel}
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={handleAdvance}
                    className="px-4 py-2 text-sm font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg whitespace-nowrap"
                  >
                    {effectiveNextLabel}
                  </button>
                )
              )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
