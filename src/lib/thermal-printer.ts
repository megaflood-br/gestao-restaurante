'use client';

import QRCode from 'qrcode';
import {
  formatCurrencyBRL,
  formatDateTimeBR,
  ORDER_SOURCE_LABEL,
  PAYMENT_METHOD_LABEL,
  resolveOrderPaymentStatus,
} from '@/lib/formatters';
import { buildKitchenOrderQrPayload } from '@/lib/kitchen-qr';
import type { Order, StoreSettings } from '@/types/delivery';

const AUTO_PRINT_LOCK_PREFIX = 'gastroo:autoprinted:';
const AUTO_PRINT_LOCK_TTL_MS = 1000 * 60 * 60 * 6; // 6 hours

interface PrintQueueItem {
  order: Order;
  store: StoreSettings;
  copies: number;
  isTest?: boolean;
}

const sessionPrintedIds = new Set<string>();
const printQueue: PrintQueueItem[] = [];
let isPrintingQueue = false;

function escapeHtml(raw: string | undefined | null): string {
  if (!raw) return '';
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function pruneOldPrintLocks(): void {
  if (typeof window === 'undefined') return;
  try {
    const now = Date.now();
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(AUTO_PRINT_LOCK_PREFIX)) {
        const ts = Number(localStorage.getItem(key) || '0');
        if (!Number.isFinite(ts) || now - ts > AUTO_PRINT_LOCK_TTL_MS) {
          keysToRemove.push(key);
        }
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // ignore storage errors
  }
}

function claimAutoPrintLock(orderId: string): boolean {
  if (sessionPrintedIds.has(orderId)) return false;
  sessionPrintedIds.add(orderId);

  if (typeof window === 'undefined') return false;
  try {
    pruneOldPrintLocks();
    const key = `${AUTO_PRINT_LOCK_PREFIX}${orderId}`;
    const existing = localStorage.getItem(key);
    if (existing) {
      const ts = Number(existing);
      if (Number.isFinite(ts) && Date.now() - ts < AUTO_PRINT_LOCK_TTL_MS) {
        return false;
      }
    }
    localStorage.setItem(key, String(Date.now()));
  } catch {
    // Fallback to sessionPrintedIds when localStorage is blocked
  }
  return true;
}

function buildCopyLabel(copyIndex: number, totalCopies: number, isTest?: boolean): string {
  if (isTest) return 'TESTE DE IMPRESSORA 80MM';
  if (totalCopies <= 1) return '';
  if (copyIndex === 0) return 'VIA 1 · COZINHA';
  if (copyIndex === 1) return 'VIA 2 · ENTREGA / BALCÃO';
  return `VIA ${copyIndex + 1} DE ${totalCopies}`;
}

function buildTicketBodyHtml(
  order: Order,
  store: StoreSettings,
  qrDataUrl: string,
  qrPayload: string,
  copyLabel: string,
  isTest?: boolean,
): string {
  const payStatus = resolveOrderPaymentStatus(order);
  const sourceLabel = ORDER_SOURCE_LABEL[order.source] ?? order.source;
  const paymentLabel = PAYMENT_METHOD_LABEL[order.paymentMethod] ?? order.paymentMethod;
  const changeAmount =
    order.paymentMethod === 'dinheiro' &&
    typeof order.changeFor === 'number' &&
    order.changeFor > order.total
      ? Number((order.changeFor - order.total).toFixed(2))
      : 0;

  const destinationHtml =
    order.deliveryMode === 'retirada'
      ? '<p class="bold">RETIRADA NO BALCÃO</p>'
      : order.deliveryMode === 'salao'
        ? `<p class="bold">${
            order.tableNumber
              ? `ALMOÇO NO SALÃO · ${escapeHtml(order.tableNumber.toUpperCase())}`
              : 'ALMOÇO NO SALÃO'
          }</p>`
        : `<p><strong>END:</strong> ${escapeHtml(order.address)}${
            order.neighborhood ? ` - ${escapeHtml(order.neighborhood)}` : ''
          }</p>${
            order.complement
              ? `<p><strong>COMP:</strong> ${escapeHtml(order.complement)}</p>`
              : ''
          }`;

  const itemsHtml = order.items
    .map((item) => {
      const addons = (item.selectedAddons ?? [])
        .map(
          (addon) =>
            `<div class="sub">+ ${escapeHtml(addon.optionName)}</div>`,
        )
        .join('');
      const itemNotes = item.notes
        ? `<div class="sub bold">Obs: ${escapeHtml(item.notes)}</div>`
        : '';
      return `
        <div class="item">
          <div class="row bold">
            <span>${item.quantity}x ${escapeHtml(item.name)}</span>
            <span class="nowrap">${escapeHtml(formatCurrencyBRL(item.totalPrice))}</span>
          </div>
          ${addons}
          ${itemNotes}
        </div>
      `;
    })
    .join('');

  const qrSectionHtml =
    !isTest && qrDataUrl
      ? `
        <div class="section center qr-block">
          <p class="small bold upper">Escaneie ao Finalizar na Cozinha</p>
          <img src="${qrDataUrl}" alt="QR #${order.orderNumber}" width="132" height="132" />
          <p class="small bold">
            PEDIDO #${order.orderNumber} · ${
              order.deliveryMode === 'entrega'
                ? 'CHAMAR MOTOBOY'
                : order.deliveryMode === 'salao'
                  ? 'SALÃO / MESA'
                  : 'BALCÃO'
            }
          </p>
          <p class="tiny">${escapeHtml(qrPayload)}</p>
        </div>
      `
      : '';

  return `
    <div class="ticket">
      ${copyLabel ? `<div class="copy-banner">${escapeHtml(copyLabel)}</div>` : ''}
      ${
        order.priority === 'prioritario'
          ? `<div class="priority-banner">*** PEDIDO PRIORITÁRIO ***${
              order.priorityReason
                ? `<div class="tiny">${escapeHtml(order.priorityReason)}</div>`
                : ''
            }</div>`
          : ''
      }
      <div class="section center">
        <p class="store-name">${escapeHtml(store.name)}</p>
        ${store.phone ? `<p class="small">${escapeHtml(store.phone)}</p>` : ''}
        <p class="order-num">COMANDA #${order.orderNumber}</p>
        <p class="small">${escapeHtml(formatDateTimeBR(order.createdAt))}</p>
        <p class="small upper">ORIGEM: ${escapeHtml(sourceLabel)}${
          order.status === 'preparo' ? ' · ACEITO AUTO' : ''
        }</p>
      </div>

      <div class="section">
        <p class="bold">CLIENTE: ${escapeHtml(order.customerName)}</p>
        ${order.customerPhone ? `<p>FONE: ${escapeHtml(order.customerPhone)}</p>` : ''}
        ${destinationHtml}
      </div>

      <div class="section">
        ${itemsHtml}
      </div>

      ${
        order.notes
          ? `<div class="section"><p class="bold">OBS. PEDIDO:</p><p>${escapeHtml(order.notes)}</p></div>`
          : ''
      }

      <div class="section">
        <div class="row">
          <span>SUBTOTAL</span>
          <span class="nowrap">${escapeHtml(formatCurrencyBRL(order.subtotal))}</span>
        </div>
        ${
          order.deliveryMode === 'entrega'
            ? `<div class="row">
                <span>TAXA ENTREGA${
                  typeof order.distanceKm === 'number'
                    ? ` (${order.distanceKm.toFixed(1)} km)`
                    : ''
                }</span>
                <span class="nowrap">${
                  order.deliveryFee > 0
                    ? escapeHtml(formatCurrencyBRL(order.deliveryFee))
                    : 'GRÁTIS'
                }</span>
              </div>`
            : ''
        }
        ${
          order.discount > 0
            ? `<div class="row">
                <span>DESCONTO${order.couponCode ? ` (${escapeHtml(order.couponCode)})` : ''}</span>
                <span class="nowrap">-${escapeHtml(formatCurrencyBRL(order.discount))}</span>
              </div>`
            : ''
        }
        <div class="row total-row">
          <span>TOTAL</span>
          <span class="nowrap">${escapeHtml(formatCurrencyBRL(order.total))}</span>
        </div>
        <p class="mt4"><strong>PGTO:</strong> ${escapeHtml(paymentLabel)}</p>
        ${
          order.paymentMethod === 'dinheiro' &&
          typeof order.changeFor === 'number' &&
          order.changeFor > 0
            ? `<p>TROCO PARA: ${escapeHtml(formatCurrencyBRL(order.changeFor))}${
                changeAmount > 0
                  ? ` (Levar ${escapeHtml(formatCurrencyBRL(changeAmount))})`
                  : ''
              }</p>`
            : ''
        }
        <p class="pay-badge">
          ${
            payStatus === 'pendente'
              ? '*** PENDENTE DE PAGAMENTO ***'
              : 'SITUAÇÃO PGTO: PAGO'
          }
        </p>
      </div>

      ${qrSectionHtml}
    </div>
  `;
}

function buildPrintDocumentHtml(ticketsHtml: string, orderNumber: number): string {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Comanda #${orderNumber}</title>
  <style>
    @page {
      size: 80mm auto;
      margin: 0;
    }
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }
    html, body {
      width: 80mm;
      background: #ffffff;
      color: #000000;
      font-family: "Courier New", Courier, ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      line-height: 1.35;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .ticket {
      width: 72mm;
      margin: 0 auto;
      padding: 3mm 0 6mm;
      page-break-after: always;
      break-after: page;
    }
    .ticket:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .section {
      border-bottom: 1px dashed #000000;
      padding: 6px 0;
    }
    .section:last-child {
      border-bottom: none;
    }
    .center { text-align: center; }
    .bold { font-weight: 700; }
    .upper { text-transform: uppercase; }
    .small { font-size: 11px; }
    .tiny { font-size: 9px; word-break: break-all; }
    .mt4 { margin-top: 4px; }
    .store-name {
      font-size: 14px;
      font-weight: 700;
      text-transform: uppercase;
    }
    .order-num {
      font-size: 15px;
      font-weight: 700;
      margin: 4px 0 2px;
    }
    .copy-banner {
      text-align: center;
      font-weight: 700;
      font-size: 11px;
      border: 1px solid #000000;
      padding: 2px 4px;
      margin-bottom: 4px;
    }
    .priority-banner {
      text-align: center;
      font-weight: 700;
      font-size: 12px;
      background: #000000;
      color: #ffffff;
      padding: 4px;
      margin-bottom: 4px;
    }
    .item {
      margin-bottom: 5px;
    }
    .item:last-child {
      margin-bottom: 0;
    }
    .row {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 6px;
    }
    .nowrap { white-space: nowrap; }
    .sub {
      padding-left: 10px;
      font-size: 11px;
    }
    .total-row {
      font-size: 14px;
      font-weight: 700;
      border-top: 1px dashed #000000;
      margin-top: 4px;
      padding-top: 4px;
    }
    .pay-badge {
      text-align: center;
      font-weight: 700;
      border: 1px dashed #000000;
      padding: 3px 4px;
      margin-top: 6px;
      font-size: 11px;
    }
    .qr-block img {
      display: block;
      margin: 5px auto;
      image-rendering: pixelated;
    }
  </style>
</head>
<body>
  ${ticketsHtml}
</body>
</html>`;
}

export async function printThermal80mmOrder(
  order: Order,
  store: StoreSettings,
  options?: { copies?: number; isTest?: boolean },
): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }

  const rawCopies = options?.copies ?? store.autoPrintCopies ?? 1;
  const copies = Math.min(3, Math.max(1, Math.round(rawCopies || 1)));
  const qrPayload = buildKitchenOrderQrPayload(order);

  let qrDataUrl = '';
  if (!options?.isTest) {
    try {
      qrDataUrl = await QRCode.toDataURL(qrPayload, {
        width: 264,
        margin: 1,
        errorCorrectionLevel: 'M',
        color: { dark: '#000000', light: '#ffffff' },
      });
    } catch {
      qrDataUrl = '';
    }
  }

  const ticketsHtml = Array.from({ length: copies })
    .map((_, idx) =>
      buildTicketBodyHtml(
        order,
        store,
        qrDataUrl,
        qrPayload,
        buildCopyLabel(idx, copies, options?.isTest),
        options?.isTest,
      ),
    )
    .join('\n');

  const html = buildPrintDocumentHtml(ticketsHtml, order.orderNumber);

  return new Promise<boolean>((resolve) => {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';

    let finished = false;
    const cleanup = () => {
      if (finished) return;
      finished = true;
      setTimeout(() => {
        try {
          if (iframe.parentNode) {
            iframe.parentNode.removeChild(iframe);
          }
        } catch {
          // ignore
        }
        resolve(true);
      }, 300);
    };

    document.body.appendChild(iframe);

    const frameDoc = iframe.contentWindow?.document;
    const frameWin = iframe.contentWindow;
    if (!frameDoc || !frameWin) {
      cleanup();
      return;
    }

    frameDoc.open();
    frameDoc.write(html);
    frameDoc.close();

    const triggerPrint = () => {
      try {
        frameWin.addEventListener('afterprint', cleanup, { once: true });
        frameWin.focus();
        frameWin.print();
      } catch {
        cleanup();
      }
      // Fallback cleanup in case afterprint does not fire on some browsers
      setTimeout(cleanup, 4000);
    };

    // Wait for QR image (if present) to decode before printing
    const imgs = Array.from(frameDoc.querySelectorAll('img'));
    if (imgs.length === 0) {
      setTimeout(triggerPrint, 120);
    } else {
      let remaining = imgs.length;
      let triggered = false;
      const doneImg = () => {
        remaining -= 1;
        if (remaining <= 0 && !triggered) {
          triggered = true;
          setTimeout(triggerPrint, 80);
        }
      };
      for (const img of imgs) {
        if (img.complete) {
          doneImg();
        } else {
          img.onload = doneImg;
          img.onerror = doneImg;
        }
      }
      setTimeout(() => {
        if (!triggered) {
          triggered = true;
          triggerPrint();
        }
      }, 1000);
    }
  });
}

async function drainPrintQueue(): Promise<void> {
  if (isPrintingQueue) return;
  isPrintingQueue = true;
  try {
    while (printQueue.length > 0) {
      const next = printQueue.shift();
      if (!next) continue;
      await printThermal80mmOrder(next.order, next.store, {
        copies: next.copies,
        isTest: next.isTest,
      });
      await new Promise((r) => setTimeout(r, 350));
    }
  } finally {
    isPrintingQueue = false;
  }
}

export function enqueueAutoPrintOrder(
  order: Order,
  store: StoreSettings,
): boolean {
  if (!store.autoPrint80mm) return false;
  if (order.retroactive) return false;
  if (order.status === 'cancelado') return false;
  if (!claimAutoPrintLock(order.id)) return false;

  const copies = Math.min(3, Math.max(1, Math.round(store.autoPrintCopies ?? 1)));
  printQueue.push({ order, store, copies });
  void drainPrintQueue();
  return true;
}

export function printTestThermal80mm(
  store: StoreSettings,
  copies = 1,
): Promise<boolean> {
  const now = new Date().toISOString();
  const sampleOrder: Order = {
    id: `test-print-${Date.now()}`,
    orderNumber: 9999,
    source: 'whatsapp',
    customerName: 'Cliente Teste 80mm',
    customerPhone: store.phone || '(11) 99999-0000',
    address: store.address || 'Rua Exemplo, 123',
    neighborhood: store.neighborhood || 'Centro',
    deliveryMode: 'entrega',
    paymentMethod: 'pix',
    paymentStatus: 'pendente',
    subtotal: 34.9,
    deliveryFee: 5.0,
    discount: 0,
    total: 39.9,
    status: store.autoAcceptOrders ? 'preparo' : 'pendente',
    notes: 'Impressão de teste automático 80mm',
    items: [
      {
        id: 'test-item-1',
        menuItemId: 'test',
        name: 'Parmegiana de Frango (P)',
        unitPrice: 27.9,
        quantity: 1,
        selectedAddons: [
          { groupId: 'test-grp', groupTitle: 'Acompanhamento', optionId: 'a1', optionName: 'Arroz e Batata Frita', price: 0 },
        ],
        totalPrice: 27.9,
      },
      {
        id: 'test-item-2',
        menuItemId: 'test-drink',
        name: 'Refrigerante Lata 350ml',
        unitPrice: 7.0,
        quantity: 1,
        selectedAddons: [],
        totalPrice: 7.0,
      },
    ],
    createdAt: now,
    updatedAt: now,
    history: [{ status: 'pendente', at: now }],
  };

  return printThermal80mmOrder(sampleOrder, store, {
    copies,
    isTest: true,
  });
}
