'use client';

import {
  formatCurrencyBRL,
  formatDateTimeBR,
  getOrderPaymentLabel,
  ORDER_SOURCE_LABEL,
  resolveOrderPaymentStatus,
} from '@/lib/formatters';
import type { Order, StoreSettings } from '@/types/delivery';

interface ThermalBatchPrintSheetProps {
  orders: Order[];
  store: StoreSettings;
  title?: string;
}

export function ThermalBatchPrintSheet({
  orders,
  store,
  title = 'COMANDAS PENDENTES DE PAGAMENTO',
}: ThermalBatchPrintSheetProps) {
  if (orders.length === 0) return null;

  const grandTotal = orders.reduce((sum, o) => sum + o.total, 0);
  const nowLabel = formatDateTimeBR(new Date().toISOString());

  return (
    <div
      aria-hidden="true"
      className="thermal-batch-print-root hidden font-mono-tabular text-xs text-black bg-white"
    >
      <div className="text-center border-b border-dashed border-black pb-2 mb-3">
        <p className="font-bold uppercase text-sm">{store.name}</p>
        {store.phone && <p>{store.phone}</p>}
        <p className="mt-1 font-bold uppercase">{title}</p>
        <p>Emitido em: {nowLabel}</p>
        <p>
          Qtd: {orders.length}{' '}
          {orders.length === 1 ? 'comanda' : 'comandas'} · Total:{' '}
          {formatCurrencyBRL(grandTotal)}
        </p>
      </div>

      <div className="space-y-4">
        {orders.map((order) => {
          const payStatus = resolveOrderPaymentStatus(order);
          return (
            <div
              key={order.id}
              className="thermal-batch-ticket border-b-2 border-dashed border-black pb-3 space-y-1.5"
            >
              <div className="flex justify-between font-bold">
                <span>
                  COMANDA #{order.orderNumber}
                  {order.retroactive ? ' (RETRO)' : ''}
                </span>
                <span>{formatDateTimeBR(order.createdAt)}</span>
              </div>

              <div className="space-y-0.5">
                <p className="font-semibold">CLIENTE: {order.customerName}</p>
                {order.customerPhone && <p>FONE: {order.customerPhone}</p>}
                <p>
                  ORIGEM: {ORDER_SOURCE_LABEL[order.source]} ·{' '}
                  {order.deliveryMode === 'retirada'
                    ? 'RETIRADA'
                    : order.deliveryMode === 'salao'
                      ? order.tableNumber
                        ? `SALÃO (${order.tableNumber.toUpperCase()})`
                        : 'SALÃO'
                      : `${order.address} - ${order.neighborhood}`}
                </p>
              </div>

              <div className="border-t border-dashed border-black pt-1.5 space-y-1">
                {order.items.map((item) => (
                  <div key={item.id}>
                    <div className="flex justify-between">
                      <span>
                        {item.quantity}x {item.name}
                      </span>
                      <span>{formatCurrencyBRL(item.totalPrice)}</span>
                    </div>
                    {item.selectedAddons.map((addon) => (
                      <div key={`${item.id}-${addon.optionId}`} className="pl-3">
                        + {addon.optionName}
                      </div>
                    ))}
                    {item.notes && <div className="pl-3">Obs: {item.notes}</div>}
                  </div>
                ))}
              </div>

              <div className="border-t border-dashed border-black pt-1.5 space-y-0.5">
                {order.deliveryFee > 0 && (
                  <div className="flex justify-between">
                    <span>TAXA ENTREGA</span>
                    <span>{formatCurrencyBRL(order.deliveryFee)}</span>
                  </div>
                )}
                {order.discount > 0 && (
                  <div className="flex justify-between">
                    <span>DESCONTO</span>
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
                <div className="flex justify-between font-bold text-sm">
                  <span>TOTAL</span>
                  <span>{formatCurrencyBRL(order.total)}</span>
                </div>
                <p>PGTO: {getOrderPaymentLabel(order, store)}</p>
                <p className="font-bold text-center border border-dashed border-black py-0.5 mt-1">
                  {payStatus === 'pendente'
                    ? '*** PENDENTE DE PAGAMENTO ***'
                    : 'SITUAÇÃO PGTO: PAGO'}
                </p>
              </div>
            </div>
          );
        })}
      </div>

      {orders.length > 1 && (
        <div className="mt-3 pt-2 border-t-2 border-black space-y-1">
          <div className="flex justify-between font-bold text-sm">
            <span>TOTAL GERAL ({orders.length})</span>
            <span>{formatCurrencyBRL(grandTotal)}</span>
          </div>
          {store.pixKey && (
            <p className="text-center pt-1">
              PIX: {store.pixKey}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
