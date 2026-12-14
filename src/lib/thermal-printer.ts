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
const DIRECT_PRINT_ROOT_ID = 'gastroo-direct-print-root';
const DIRECT_PRINT_BODY_CLASS = 'gastroo-direct-printing';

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
      ? '<p class="g80-bold">RETIRADA NO BALCÃO</p>'
      : order.deliveryMode === 'salao'
        ? `<p class="g80-bold">${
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
            `<div class="g80-sub">+ ${escapeHtml(addon.optionName)}</div>`,
        )
        .join('');
      const itemNotes = item.notes
        ? `<div class="g80-sub g80-bold">Obs: ${escapeHtml(item.notes)}</div>`
        : '';
      return `
        <div class="g80-item">
          <div class="g80-row g80-bold">
            <span>${item.quantity}x ${escapeHtml(item.name)}</span>
            <span class="g80-nowrap">${escapeHtml(formatCurrencyBRL(item.totalPrice))}</span>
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
        <div class="g80-section g80-center g80-qr-block">
          <p class="g80-small g80-bold g80-upper">Escaneie ao Finalizar na Cozinha</p>
          <img src="${qrDataUrl}" alt="QR #${order.orderNumber}" width="132" height="132" />
          <p class="g80-small g80-bold">
            PEDIDO #${order.orderNumber} · ${
              order.deliveryMode === 'entrega'
                ? 'CHAMAR MOTOBOY'
                : order.deliveryMode === 'salao'
                  ? 'SALÃO / MESA'
                  : 'BALCÃO'
            }
          </p>
          <p class="g80-tiny">${escapeHtml(qrPayload)}</p>
        </div>
      `
      : '';

  return `
    <div class="g80-ticket">
      ${copyLabel ? `<div class="g80-copy-banner">${escapeHtml(copyLabel)}</div>` : ''}
      ${
        order.priority === 'prioritario'
          ? `<div class="g80-priority-banner">*** PEDIDO PRIORITÁRIO ***${
              order.priorityReason
                ? `<div class="g80-tiny">${escapeHtml(order.priorityReason)}</div>`
                : ''
            }</div>`
          : ''
      }
      <div class="g80-section g80-center">
        <p class="g80-store-name">${escapeHtml(store.name)}</p>
        ${store.phone ? `<p class="g80-small">${escapeHtml(store.phone)}</p>` : ''}
        <p class="g80-order-num">COMANDA #${order.orderNumber}</p>
        <p class="g80-small">${escapeHtml(formatDateTimeBR(order.createdAt))}</p>
        <p class="g80-small g80-upper">ORIGEM: ${escapeHtml(sourceLabel)}${
          order.status === 'preparo' ? ' · ACEITO AUTO' : ''
        }</p>
      </div>

      <div class="g80-section">
        <p class="g80-bold">CLIENTE: ${escapeHtml(order.customerName)}</p>
        ${order.customerPhone ? `<p>FONE: ${escapeHtml(order.customerPhone)}</p>` : ''}
        ${destinationHtml}
      </div>

      <div class="g80-section">
        ${itemsHtml}
      </div>

      ${
        order.notes
          ? `<div class="g80-section"><p class="g80-bold">OBS. PEDIDO:</p><p>${escapeHtml(order.notes)}</p></div>`
          : ''
      }

      <div class="g80-section">
        <div class="g80-row">
          <span>SUBTOTAL</span>
          <span class="g80-nowrap">${escapeHtml(formatCurrencyBRL(order.subtotal))}</span>
        </div>
        ${
          order.deliveryMode === 'entrega'
            ? `<div class="g80-row">
                <span>TAXA ENTREGA${
                  typeof order.distanceKm === 'number'
                    ? ` (${order.distanceKm.toFixed(1)} km)`
                    : ''
                }</span>
                <span class="g80-nowrap">${
                  order.deliveryFee > 0
                    ? escapeHtml(formatCurrencyBRL(order.deliveryFee))
                    : 'GRÁTIS'
                }</span>
              </div>`
            : ''
        }
        ${
          order.discount > 0
            ? `<div class="g80-row">
                <span>DESCONTO${order.couponCode ? ` (${escapeHtml(order.couponCode)})` : ''}</span>
                <span class="g80-nowrap">-${escapeHtml(formatCurrencyBRL(order.discount))}</span>
              </div>`
            : ''
        }
        <div class="g80-row g80-total-row">
          <span>TOTAL</span>
          <span class="g80-nowrap">${escapeHtml(formatCurrencyBRL(order.total))}</span>
        </div>
        <p class="g80-mt4"><strong>PGTO:</strong> ${escapeHtml(paymentLabel)}</p>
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
        <p class="g80-pay-badge">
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

/**
 * Prints an 80mm thermal ticket using the main document's native `window.print()`
 * and a dedicated `#gastroo-direct-print-root` container. This works reliably across
 * Microsoft Edge, Google Chrome, Firefox, and `--kiosk-printing` silent mode (unlike
 * hidden 0x0 iframes, which Edge frequently ignores or renders blank).
 */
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

  let root = document.getElementById(DIRECT_PRINT_ROOT_ID);
  if (!root) {
    root = document.createElement('div');
    root.id = DIRECT_PRINT_ROOT_ID;
    root.setAttribute('aria-hidden', 'true');
    document.body.appendChild(root);
  }
  root.innerHTML = ticketsHtml;

  // Wait for any QR code images to decode so Edge/Chrome never prints an empty box
  const imgs = Array.from(root.querySelectorAll('img'));
  if (imgs.length > 0) {
    await Promise.all(
      imgs.map(
        (img) =>
          new Promise<void>((res) => {
            if (img.complete) {
              res();
              return;
            }
            const done = () => res();
            img.addEventListener('load', done, { once: true });
            img.addEventListener('error', done, { once: true });
            setTimeout(done, 800);
          }),
      ),
    );
  }

  return new Promise<boolean>((resolve) => {
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      document.body.classList.remove(DIRECT_PRINT_BODY_CLASS);
      window.removeEventListener('afterprint', cleanup);
      const existing = document.getElementById(DIRECT_PRINT_ROOT_ID);
      if (existing) {
        existing.innerHTML = '';
      }
      resolve(true);
    };

    document.body.classList.add(DIRECT_PRINT_BODY_CLASS);
    window.addEventListener('afterprint', cleanup, { once: true });

    try {
      window.print();
    } catch {
      cleanup();
      return;
    }

    // Fallback cleanup in case afterprint does not fire on a browser
    setTimeout(cleanup, 3000);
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
