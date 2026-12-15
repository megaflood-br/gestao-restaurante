import { NextRequest, NextResponse } from 'next/server';
import { getDeliveryStore } from '@/lib/server-store';
import { parseStoreLocation } from '@/lib/brazil-cities';
import {
  computeOsrmRoute,
  geocodeAddressFree,
  getSavedStoreLatLng,
  type LatLng,
} from '@/lib/osm-routing';
import {
  broadcastOrderEvent,
  getActiveCourierLocations,
} from '@/lib/realtime-bus';
import { getOrderPaymentLabel } from '@/lib/formatters';
import { withTenantHandler } from '@/lib/tenant-request';
import type { CourierLiveLocation } from '@/types/delivery';

export const dynamic = 'force-dynamic';

const LIVE_STALE_MS = 1000 * 60 * 15; // 15 min

function isFreshLocation(loc?: CourierLiveLocation): loc is CourierLiveLocation {
  if (!loc || loc.offline) return false;
  const ts = new Date(loc.updatedAt).getTime();
  return Number.isFinite(ts) && Date.now() - ts <= LIVE_STALE_MS;
}

async function resolveStoreLatLng(): Promise<LatLng | null> {
  const db = getDeliveryStore();
  const saved = getSavedStoreLatLng(db.store);
  if (saved) return saved;

  const storeLoc = parseStoreLocation(db.store);
  const full = [
    db.store.address?.trim(),
    storeLoc.neighborhood,
    storeLoc.formattedCity || storeLoc.city,
    'Brasil',
  ]
    .filter(Boolean)
    .join(', ');

  return geocodeAddressFree(full, {
    street: db.store.address,
    neighborhood: storeLoc.neighborhood,
    city: storeLoc.city,
    state: storeLoc.state,
    cep: db.store.cep,
    allowCityCenterFallback: true,
  });
}

async function resolveOrderDestLatLng(order: {
  address: string;
  neighborhood: string;
  destinationLat?: number;
  destinationLng?: number;
}): Promise<LatLng | null> {
  if (
    typeof order.destinationLat === 'number' &&
    typeof order.destinationLng === 'number' &&
    Number.isFinite(order.destinationLat) &&
    Number.isFinite(order.destinationLng)
  ) {
    return { lat: order.destinationLat, lng: order.destinationLng };
  }

  const db = getDeliveryStore();
  const storeLoc = parseStoreLocation(db.store);
  const full = [
    order.address?.trim(),
    order.neighborhood?.trim(),
    storeLoc.formattedCity || storeLoc.city,
    'Brasil',
  ]
    .filter(Boolean)
    .join(', ');

  const coords = await geocodeAddressFree(full, {
    street: order.address,
    neighborhood: order.neighborhood,
    city: storeLoc.city,
    state: storeLoc.state,
  });

  if (coords) {
    order.destinationLat = coords.lat;
    order.destinationLng = coords.lng;
  }
  return coords;
}

/**
 * POST /api/couriers/location
 * Receives live GPS coordinates from /motoboy and broadcasts via SSE to admin & customer maps.
 */
async function handlePOST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      courierId?: string;
      lat?: number;
      lng?: number;
      accuracy?: number;
      heading?: number | null;
      speed?: number | null; // meters/sec from Geolocation API
      clear?: boolean;
    };

    const courierId = (body.courierId ?? '').trim();
    if (!courierId) {
      return NextResponse.json(
        { ok: false, error: 'courierId é obrigatório.' },
        { status: 400 },
      );
    }

    const db = getDeliveryStore();
    const courier = db.couriers.find((c) => c.id === courierId);
    if (!courier) {
      return NextResponse.json(
        { ok: false, error: 'Entregador não encontrado.' },
        { status: 404 },
      );
    }

    const now = new Date().toISOString();

    if (body.clear) {
      const prev = courier.lastLocation;
      courier.lastLocation = undefined;
      const offlinePayload: CourierLiveLocation = {
        courierId: courier.id,
        courierName: courier.name,
        vehicle: courier.vehicle,
        plate: courier.plate,
        lat: prev?.lat ?? 0,
        lng: prev?.lng ?? 0,
        updatedAt: now,
        offline: true,
      };
      broadcastOrderEvent({
        id: `loc-off-${courier.id}-${Date.now()}`,
        type: 'courier:location',
        timestamp: now,
        courierLocation: offlinePayload,
      });
      return NextResponse.json({ ok: true, cleared: true });
    }

    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return NextResponse.json(
        { ok: false, error: 'Coordenadas GPS inválidas.' },
        { status: 400 },
      );
    }

    const speedKmh =
      typeof body.speed === 'number' && Number.isFinite(body.speed) && body.speed >= 0
        ? Math.round(body.speed * 3.6)
        : null;

    const heading =
      typeof body.heading === 'number' && Number.isFinite(body.heading)
        ? Math.round(body.heading)
        : null;

    const accuracy =
      typeof body.accuracy === 'number' && Number.isFinite(body.accuracy)
        ? Math.round(body.accuracy)
        : undefined;

    const liveLocation: CourierLiveLocation = {
      courierId: courier.id,
      courierName: courier.name,
      vehicle: courier.vehicle,
      plate: courier.plate,
      lat,
      lng,
      accuracy,
      heading,
      speedKmh,
      updatedAt: now,
    };

    courier.lastLocation = liveLocation;

    broadcastOrderEvent({
      id: `loc-${courier.id}-${Date.now()}`,
      type: 'courier:location',
      timestamp: now,
      courierLocation: liveLocation,
    });

    return NextResponse.json({ ok: true, location: liveLocation });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Erro ao atualizar localização GPS.' },
      { status: 400 },
    );
  }
}

/**
 * GET /api/couriers/location
 * - Without query params: Admin Live Fleet snapshot (store coords + couriers + active delivery orders).
 * - With ?orderNumber=1046: Customer live order tracking (privacy-guarded: courier GPS only during 'entrega').
 */
async function handleGET(request: NextRequest) {
  try {
    const db = getDeliveryStore();
    const url = new URL(request.url);
    const orderNumberParam = url.searchParams.get('orderNumber');

    // Mode 1: Customer order live tracking
    if (orderNumberParam) {
      const orderNum = Number(orderNumberParam.replace(/\D/g, ''));
      if (!Number.isFinite(orderNum) || orderNum <= 0) {
        return NextResponse.json(
          { ok: false, error: 'Número de pedido inválido.' },
          { status: 400 },
        );
      }

      const order = db.orders.find((o) => o.orderNumber === orderNum);
      if (!order) {
        return NextResponse.json(
          { ok: false, error: 'Pedido não encontrado.' },
          { status: 404 },
        );
      }

      const storeLatLng = await resolveStoreLatLng();
      const destinationLatLng =
        order.deliveryMode === 'entrega'
          ? await resolveOrderDestLatLng(order)
          : null;

      // Privacy guard: only expose courier identity & live GPS while order is actively out for delivery
      const isOutForDelivery =
        order.status === 'entrega' && order.deliveryMode === 'entrega';
      const assignedCourier =
        isOutForDelivery && order.courierId
          ? db.couriers.find((c) => c.id === order.courierId) ?? null
          : null;

      const courierLiveLocation =
        assignedCourier && isFreshLocation(assignedCourier.lastLocation)
          ? {
              ...assignedCourier.lastLocation,
              courierName: assignedCourier.name.split(' ')[0], // first name for customer privacy
              vehicle: assignedCourier.vehicle,
              plate: undefined,
            }
          : null;

      let liveRoute: {
        distanceKm: number;
        durationMinutes: number;
        pathCoords: Array<[number, number]>;
      } | null = null;

      if (isOutForDelivery && destinationLatLng) {
        const routeOrigin = courierLiveLocation
          ? { lat: courierLiveLocation.lat, lng: courierLiveLocation.lng }
          : storeLatLng;
        if (routeOrigin) {
          const r = await computeOsrmRoute(routeOrigin, destinationLatLng);
          liveRoute = {
            distanceKm: r.distanceKm,
            durationMinutes: r.durationMinutes,
            pathCoords: r.pathCoords,
          };
        }
      }

      return NextResponse.json({
        ok: true,
        order: {
          id: order.id,
          orderNumber: order.orderNumber,
          customerName: order.customerName.split(' ')[0],
          address: order.address,
          neighborhood: order.neighborhood,
          deliveryMode: order.deliveryMode,
          paymentMethod: order.paymentMethod,
          paymentMethodLabel: getOrderPaymentLabel(order, db.store),
          total: order.total,
          status: order.status,
          courierId: isOutForDelivery ? order.courierId : undefined,
          createdAt: order.createdAt,
          updatedAt: order.updatedAt,
          history: order.history,
        },
        store: {
          name: db.store.name,
          address: db.store.address,
          neighborhood: db.store.neighborhood,
          latLng: storeLatLng,
        },
        destinationLatLng,
        courier: assignedCourier
          ? {
              id: assignedCourier.id,
              firstName: assignedCourier.name.split(' ')[0],
              vehicle: assignedCourier.vehicle,
              hasLiveGps: Boolean(courierLiveLocation),
            }
          : null,
        courierLocation: courierLiveLocation,
        liveRoute,
      });
    }

    // Mode 2: Admin Live Fleet Tracking snapshot
    const storeLatLng = await resolveStoreLatLng();
    const activeDeliveryOrders = db.orders.filter(
      (o) => o.deliveryMode === 'entrega' && (o.status === 'entrega' || o.status === 'pronto'),
    );

    const activeStops = await Promise.all(
      activeDeliveryOrders.slice(0, 20).map(async (order) => {
        const latLng = await resolveOrderDestLatLng(order);
        return {
          orderId: order.id,
          orderNumber: order.orderNumber,
          customerName: order.customerName,
          address: order.address,
          neighborhood: order.neighborhood,
          status: order.status,
          courierId: order.courierId ?? null,
          latLng,
        };
      }),
    );

    const locations = getActiveCourierLocations(db.couriers);

    return NextResponse.json({
      ok: true,
      store: {
        name: db.store.name,
        address: db.store.address,
        neighborhood: db.store.neighborhood,
        latLng: storeLatLng,
      },
      couriers: db.couriers.map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        vehicle: c.vehicle,
        plate: c.plate,
        status: c.status,
        active: c.active,
        lastLocation: isFreshLocation(c.lastLocation) ? c.lastLocation : null,
      })),
      activeLocations: locations,
      activeStops,
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Erro ao consultar rastreamento em tempo real.' },
      { status: 500 },
    );
  }
}

export const GET = withTenantHandler(handleGET);
export const POST = withTenantHandler(handlePOST);

