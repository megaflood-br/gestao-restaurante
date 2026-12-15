'use client';

import QRCode from 'qrcode';
import {
  formatCurrencyBRL,
  formatDateTimeBR,
  getOrderPaymentLabel,
  ORDER_SOURCE_LABEL,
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

/**
 * Normalizes text to safe printable ASCII for Windows "Generic / Text Only"
 * spoolers, which often mangle UTF-8 accents (e.g. ã -> Ã£) and drop symbols.
 */
function toSafeAscii(raw: string | undefined | null): string {
  if (!raw) return '';
  return String(raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[·•–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapPlainText(text: string, width: number, indent = ''): string[] {
  const clean = toSafeAscii(text);
  if (!clean) return [];
  const maxContent = Math.max(8, width - indent.length);
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      if (word.length <= maxContent) {
        current = word;
      } else {
        for (let i = 0; i < word.length; i += maxContent) {
          lines.push(indent + word.slice(i, i + maxContent));
        }
      }
    } else if (current.length + 1 + word.length <= maxContent) {
      current = `${current} ${word}`;
    } else {
      lines.push(indent + current);
      if (word.length <= maxContent) {
        current = word;
      } else {
        for (let i = 0; i < word.length; i += maxContent) {
          lines.push(indent + word.slice(i, i + maxContent));
        }
        current = '';
      }
    }
  }
  if (current) lines.push(indent + current);
  return lines;
}

function centerPlainText(text: string, width: number): string {
  const clean = toSafeAscii(text);
  if (clean.length >= width) return clean.slice(0, width);
  const leftPad = Math.floor((width - clean.length) / 2);
  return `${' '.repeat(leftPad)}${clean}`;
}

function formatLeftRightLines(
  leftRaw: string,
  rightRaw: string,
  width: number,
): string[] {
  const left = toSafeAscii(leftRaw);
  const right = toSafeAscii(rightRaw);
  if (left.length + 1 + right.length <= width) {
    const gap = width - left.length - right.length;
    return [`${left}${' '.repeat(gap)}${right}`];
  }
  // Wrap left text and place right text aligned on the last line or next line
  const maxLeft = Math.max(10, width - right.length - 1);
  const wrapped = wrapPlainText(left, maxLeft);
  if (wrapped.length === 0) {
    return [right.padStart(width, ' ')];
  }
  const lastIdx = wrapped.length - 1;
  const lastLine = wrapped[lastIdx];
  const gap = Math.max(1, width - lastLine.length - right.length);
  wrapped[lastIdx] = `${lastLine}${' '.repeat(gap)}${right}`;
  return wrapped;
}

function buildPlainTextTicketHtml(
  order: Order,
  store: StoreSettings,
  qrPayload: string,
  copyLabel: string,
  isTest?: boolean,
): string {
  const cols =
    store.thermalColumns === 32 ||
    store.thermalColumns === 42 ||
    store.thermalColumns === 48
      ? store.thermalColumns
      : 48;
  const sepEq = '='.repeat(cols);
  const sepDash = '-'.repeat(cols);

  const payStatus = resolveOrderPaymentStatus(order);
  const sourceLabel = ORDER_SOURCE_LABEL[order.source] ?? order.source;
  const paymentLabel = getOrderPaymentLabel(order, store);
  const changeAmount =
    order.paymentMethod === 'dinheiro' &&
    typeof order.changeFor === 'number' &&
    order.changeFor > order.total
      ? Number((order.changeFor - order.total).toFixed(2))
      : 0;

  const lines: string[] = [];

  if (copyLabel) {
    lines.push(sepEq);
    lines.push(centerPlainText(copyLabel.toUpperCase(), cols));
  }
  if (order.priority === 'prioritario') {
    lines.push(sepEq);
    lines.push(centerPlainText('*** PEDIDO PRIORITARIO ***', cols));
    if (order.priorityReason) {
      lines.push(...wrapPlainText(order.priorityReason, cols));
    }
  }

  lines.push(sepEq);
  lines.push(centerPlainText(store.name.toUpperCase(), cols));
  if (store.phone) {
    lines.push(centerPlainText(store.phone, cols));
  }
  lines.push(sepDash);
  lines.push(centerPlainText(`COMANDA #${order.orderNumber}`, cols));
  lines.push(centerPlainText(formatDateTimeBR(order.createdAt), cols));
  lines.push(
    centerPlainText(
      `ORIGEM: ${sourceLabel.toUpperCase()}${order.status === 'preparo' ? ' - ACEITO AUTO' : ''}`,
      cols,
    ),
  );
  lines.push(sepDash);

  // Customer & Delivery
  lines.push(...wrapPlainText(`CLIENTE: ${order.customerName}`, cols));
  if (order.customerPhone) {
    lines.push(...wrapPlainText(`FONE: ${order.customerPhone}`, cols));
  }
  if (order.deliveryMode === 'retirada') {
    lines.push('RETIRADA NO BALCAO');
  } else if (order.deliveryMode === 'salao') {
    lines.push(
      ...wrapPlainText(
        order.tableNumber
          ? `ALMOCO NO SALAO - ${order.tableNumber.toUpperCase()}`
          : 'ALMOCO NO SALAO',
        cols,
      ),
    );
  } else {
    const endLine = `END: ${order.address}${order.neighborhood ? ` - ${order.neighborhood}` : ''}`;
    lines.push(...wrapPlainText(endLine, cols));
    if (order.complement) {
      lines.push(...wrapPlainText(`COMP: ${order.complement}`, cols));
    }
  }

  lines.push(sepDash);
  lines.push('ITENS DO PEDIDO:');
  lines.push('');

  for (const item of order.items) {
    lines.push(
      ...formatLeftRightLines(
        `${item.quantity}x ${item.name}`,
        formatCurrencyBRL(item.totalPrice),
        cols,
      ),
    );
    for (const addon of item.selectedAddons ?? []) {
      lines.push(...wrapPlainText(`+ ${addon.optionName}`, cols, '  '));
    }
    if (item.notes) {
      lines.push(...wrapPlainText(`Obs: ${item.notes}`, cols, '  '));
    }
    lines.push('');
  }

  if (order.notes) {
    lines.push(sepDash);
    lines.push(...wrapPlainText(`OBS. PEDIDO: ${order.notes}`, cols));
  }

  lines.push(sepDash);
  lines.push(
    ...formatLeftRightLines('SUBTOTAL', formatCurrencyBRL(order.subtotal), cols),
  );

  if (order.deliveryMode === 'entrega') {
    const freteLabel =
      typeof order.distanceKm === 'number'
        ? `TAXA ENTREGA (${order.distanceKm.toFixed(1)}km)`
        : 'TAXA ENTREGA';
    lines.push(
      ...formatLeftRightLines(
        freteLabel,
        order.deliveryFee > 0 ? formatCurrencyBRL(order.deliveryFee) : 'GRATIS',
        cols,
      ),
    );
  }

  if (order.discount > 0) {
    lines.push(
      ...formatLeftRightLines(
        `DESCONTO${order.couponCode ? ` (${order.couponCode})` : ''}`,
        `-${formatCurrencyBRL(order.discount)}`,
        cols,
      ),
    );
  }

  if (
    order.paymentFeePassedToCustomer &&
    typeof order.paymentFeeAmount === 'number' &&
    order.paymentFeeAmount > 0
  ) {
    lines.push(
      ...formatLeftRightLines(
        'TAXA PAGAMENTO',
        `+${formatCurrencyBRL(order.paymentFeeAmount)}`,
        cols,
      ),
    );
  }

  lines.push(sepDash);
  lines.push(
    ...formatLeftRightLines('TOTAL', formatCurrencyBRL(order.total), cols),
  );
  lines.push(sepDash);

  lines.push(...wrapPlainText(`PGTO: ${paymentLabel}`, cols));
  if (
    order.paymentMethod === 'dinheiro' &&
    typeof order.changeFor === 'number' &&
    order.changeFor > 0
  ) {
    lines.push(
      ...wrapPlainText(
        `TROCO PARA: ${formatCurrencyBRL(order.changeFor)}${
          changeAmount > 0 ? ` (Levar ${formatCurrencyBRL(changeAmount)})` : ''
        }`,
        cols,
      ),
    );
  }

  lines.push('');
  lines.push(
    centerPlainText(
      payStatus === 'pendente'
        ? '*** PENDENTE DE PAGAMENTO ***'
        : 'SITUACAO PGTO: PAGO',
      cols,
    ),
  );

  lines.push(sepDash);
  lines.push(centerPlainText(`CODIGO COZINHA: #${order.orderNumber}`, cols));
  lines.push(...wrapPlainText(qrPayload, cols));
  if (isTest) {
    lines.push(
      ...wrapPlainText(
        'Obs: Modo Somente Texto nao imprime imagem de QR Code. Para QR Code, use driver grafico da impressora.',
        cols,
      ),
    );
  }
  lines.push(sepEq);
  // Extra blank lines so paper feeds past the thermal cutter bar
  lines.push('');
  lines.push('');
  lines.push('');
  lines.push('');

  return `<div class="g80-ticket-text"><pre class="g80-pre">${escapeHtml(lines.join('\n'))}</pre></div>`;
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
  const paymentLabel = getOrderPaymentLabel(order, store);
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
            <span>${item.quantity}x ${escapeHtml(item.name)} </span>
            <span class="g80-nowrap">${escapeHtml(formatCurrencyBRL(item.totalPrice))}</span>
          </div>
          ${addons}
          ${itemNotes}
        </div>
      `;
    })
    .join('');

  const qrSectionHtml = qrDataUrl
    ? `
        <div class="g80-section g80-center g80-qr-block">
          <p class="g80-small g80-bold g80-upper">${
            isTest ? 'Teste de QR Code Cozinha' : 'Escaneie ao Finalizar na Cozinha'
          }</p>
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
          <span>SUBTOTAL </span>
          <span class="g80-nowrap">${escapeHtml(formatCurrencyBRL(order.subtotal))}</span>
        </div>
        ${
          order.deliveryMode === 'entrega'
            ? `<div class="g80-row">
                <span>TAXA ENTREGA${
                  typeof order.distanceKm === 'number'
                    ? ` (${order.distanceKm.toFixed(1)} km)`
                    : ''
                } </span>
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
                <span>DESCONTO${order.couponCode ? ` (${escapeHtml(order.couponCode)})` : ''} </span>
                <span class="g80-nowrap">-${escapeHtml(formatCurrencyBRL(order.discount))}</span>
              </div>`
            : ''
        }
        ${
          order.paymentFeePassedToCustomer &&
          typeof order.paymentFeeAmount === 'number' &&
          order.paymentFeeAmount > 0
            ? `<div class="g80-row">
                <span>TAXA PAGAMENTO </span>
                <span class="g80-nowrap">+${escapeHtml(formatCurrencyBRL(order.paymentFeeAmount))}</span>
              </div>`
            : ''
        }
        <div class="g80-row g80-total-row">
          <span>TOTAL </span>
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
  const isPlainTextMode = store.thermalPrintMode === 'texto_puro';

  let qrDataUrl = '';
  if (!isPlainTextMode) {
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
      isPlainTextMode
        ? buildPlainTextTicketHtml(
            order,
            store,
            qrPayload,
            buildCopyLabel(idx, copies, options?.isTest),
            options?.isTest,
          )
        : buildTicketBodyHtml(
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
