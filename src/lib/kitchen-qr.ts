import type { Order } from '@/types/delivery';

export const KITCHEN_QR_PREFIX = 'KDS';

/**
 * Generates a compact, high-readability QR code payload optimized for 80mm thermal printers.
 * Example: KDS:ord-1733251000:1045
 */
export function buildKitchenOrderQrPayload(
  order: Pick<Order, 'id' | 'orderNumber'>,
): string {
  return `${KITCHEN_QR_PREFIX}:${order.id}:${order.orderNumber}`;
}

export interface ParsedKitchenQr {
  raw: string;
  orderId?: string;
  orderNumber?: number;
}

/**
 * Parses a scanned QR/barcode string from either:
 * - Compact thermal QR: "KDS:ord-123:1045"
 * - URL containing orderId or orderNumber query params
 * - Direct order number: "#1045" or "1045"
 * - Direct order ID: "ord-..."
 */
export function parseKitchenOrderQr(input: string): ParsedKitchenQr | null {
  const raw = input.trim();
  if (!raw) return null;

  // 1. Compact format: KDS:<orderId>:<orderNumber>
  const compactMatch = raw.match(/^KDS:([^:\s]+):(\d+)$/i);
  if (compactMatch) {
    return {
      raw,
      orderId: compactMatch[1],
      orderNumber: Number(compactMatch[2]),
    };
  }

  // 2. URL format (e.g., https://.../cozinha?scan=KDS:... or ?orderId=...&orderNumber=...)
  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      const scanParam = url.searchParams.get('scan');
      if (scanParam) {
        return parseKitchenOrderQr(scanParam);
      }
      const orderIdParam = url.searchParams.get('orderId')?.trim();
      const orderNumParam = url.searchParams.get('orderNumber')?.trim();
      if (orderIdParam || (orderNumParam && /^\d+$/.test(orderNumParam))) {
        return {
          raw,
          orderId: orderIdParam || undefined,
          orderNumber: orderNumParam ? Number(orderNumParam) : undefined,
        };
      }
    } catch {
      // fall through
    }
  }

  // 3. Direct order number: "#1045" or "1045" or "PEDIDO #1045"
  const numMatch = raw.match(/^(?:pedido\s*)?#?(\d{1,8})$/i);
  if (numMatch) {
    return {
      raw,
      orderNumber: Number(numMatch[1]),
    };
  }

  // 4. Direct order ID fallback (e.g., "ord-1045" or "ord-1733...")
  if (/^[a-z0-9_-]{4,80}$/i.test(raw)) {
    return {
      raw,
      orderId: raw,
    };
  }

  return null;
}
