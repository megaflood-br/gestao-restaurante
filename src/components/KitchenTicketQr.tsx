'use client';

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { buildKitchenOrderQrPayload } from '@/lib/kitchen-qr';
import type { Order } from '@/types/delivery';

interface KitchenTicketQrProps {
  order: Pick<Order, 'id' | 'orderNumber' | 'deliveryMode'>;
  size?: number;
}

export function KitchenTicketQr({ order, size = 148 }: KitchenTicketQrProps) {
  const payload = buildKitchenOrderQrPayload(order);
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(payload, {
      width: size * 2,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#000000',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });

    return () => {
      active = false;
    };
  }, [payload, size]);

  return (
    <div className="pt-3 mt-2 border-t border-dashed border-slate-300 dark:border-slate-700 flex flex-col items-center text-center gap-1.5">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100">
        Escaneie ao Finalizar na Cozinha
      </p>
      <div className="bg-white p-1.5 rounded-md border border-slate-300 inline-flex items-center justify-center">
        {dataUrl ? (
          <img
            src={dataUrl}
            alt={`QR Code finalizar pedido #${order.orderNumber}`}
            width={size}
            height={size}
            className="block"
            style={{ imageRendering: 'pixelated' }}
          />
        ) : (
          <div
            style={{ width: size, height: size }}
            className="flex items-center justify-center text-[10px] text-slate-500"
          >
            Gerando QR...
          </div>
        )}
      </div>
      <p className="text-[10px] font-mono-tabular font-bold text-slate-900 dark:text-slate-100">
        PEDIDO #{order.orderNumber} ·{' '}
        {order.deliveryMode === 'entrega'
          ? 'CHAMAR MOTOBOY'
          : order.deliveryMode === 'salao'
            ? 'SALÃO / MESA'
            : 'BALCÃO'}
      </p>
      <p className="text-[9px] font-mono-tabular text-slate-500 dark:text-slate-400">
        {payload}
      </p>
    </div>
  );
}
