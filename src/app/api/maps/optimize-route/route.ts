import { NextRequest, NextResponse } from 'next/server';
import { getDeliveryStore } from '@/lib/server-store';
import {
  normalizeLocationText,
  parseStoreLocation,
} from '@/lib/brazil-cities';
import {
  computeOsrmOptimizedTrip,
  getSavedStoreLatLng,
  type LatLng,
} from '@/lib/osm-routing';
import type { StoreSettings } from '@/types/delivery';

export interface OptimizeRouteStopInput {
  orderId: string;
  orderNumber: number;
  customerName: string;
  address: string;
  neighborhood?: string;
  status?: string;
}

interface OptimizeRouteRequestBody {
  originCoords?: LatLng | null;
  originAddress?: string;
  stops?: OptimizeRouteStopInput[];
  returnToStore?: boolean;
  storeOverride?: Partial<StoreSettings>;
}

function buildFullAddress(
  streetAddress: string,
  neighborhood: string | undefined,
  storeCityFormatted: string,
  storeCity: string,
): string {
  const parts: string[] = [];
  const cleanStreet = (streetAddress || '').trim();
  const cleanNeighborhood = (neighborhood || '').trim();
  const normStreet = normalizeLocationText(cleanStreet);

  if (cleanStreet) parts.push(cleanStreet);

  if (
    cleanNeighborhood &&
    !normStreet.includes(normalizeLocationText(cleanNeighborhood))
  ) {
    parts.push(cleanNeighborhood);
  }

  const cityLabel = storeCityFormatted || storeCity;
  if (
    cityLabel &&
    !normStreet.includes(normalizeLocationText(storeCity || cityLabel))
  ) {
    parts.push(cityLabel);
  }

  if (!normStreet.includes('brasil')) {
    parts.push('Brasil');
  }

  return parts.filter(Boolean).join(', ');
}

function buildGoogleMapsMultiStopUrl(
  originParam: string,
  orderedFullAddresses: string[],
): string {
  if (orderedFullAddresses.length === 0) return '';

  const destination = orderedFullAddresses[orderedFullAddresses.length - 1];
  const waypoints = orderedFullAddresses.slice(0, -1);

  const params = new URLSearchParams();
  params.set('api', '1');
  if (originParam) {
    params.set('origin', originParam);
  }
  params.set('destination', destination);
  if (waypoints.length > 0) {
    params.set('waypoints', waypoints.join('|'));
  }
  params.set('travelmode', 'driving');

  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as OptimizeRouteRequestBody;
    const rawStops = Array.isArray(body.stops) ? body.stops : [];

    if (rawStops.length === 0) {
      return NextResponse.json(
        { ok: false, error: 'Nenhum pedido informado para montar a rota.' },
        { status: 400 },
      );
    }

    const cappedStops = rawStops.slice(0, 25);

    const db = getDeliveryStore();
    const store: StoreSettings = body.storeOverride
      ? { ...db.store, ...body.storeOverride }
      : db.store;
    const storeLoc = parseStoreLocation(store);

    const storeFullAddress = buildFullAddress(
      store.address || '',
      storeLoc.neighborhood,
      storeLoc.formattedCity,
      storeLoc.city,
    );

    const hasOriginCoords =
      body.originCoords &&
      typeof body.originCoords.lat === 'number' &&
      typeof body.originCoords.lng === 'number';

    const originAddress = body.originAddress?.trim() || storeFullAddress;
    const originUrlParam = hasOriginCoords
      ? `${body.originCoords!.lat},${body.originCoords!.lng}`
      : originAddress;

    const preparedStops = cappedStops.map((stop) => ({
      orderId: stop.orderId,
      orderNumber: stop.orderNumber,
      customerName: stop.customerName,
      address: (stop.address || '').trim(),
      neighborhood: (stop.neighborhood || '').trim(),
      status: stop.status,
      fullAddress: buildFullAddress(
        stop.address,
        stop.neighborhood,
        storeLoc.formattedCity,
        storeLoc.city,
      ),
    }));

    const savedStoreOrigin = getSavedStoreLatLng(store);
    const trip = await computeOsrmOptimizedTrip({
      originCoords: hasOriginCoords ? body.originCoords : savedStoreOrigin,
      originFullAddress: originAddress,
      storeCity: storeLoc.city,
      storeState: storeLoc.state,
      storeStreet: store.address,
      storeNeighborhood: storeLoc.neighborhood,
      stops: preparedStops,
      returnToStore: body.returnToStore !== false,
    });

    const googleMapsMultiStopUrl = buildGoogleMapsMultiStopUrl(
      originUrlParam,
      trip.orderedStops.map((s) => s.fullAddress),
    );

    return NextResponse.json({
      ok: true,
      provider: 'openstreetmap-osrm',
      usedOsrm: trip.usedOsrm,
      usedGoogleRoutes: false,
      quotaExceeded: false,
      fallbackReason: trip.fallbackReason,
      originLatLng: trip.originLatLng,
      originAddress,
      totalDistanceKm: trip.totalDistanceKm,
      totalDurationMinutes: trip.totalDurationMinutes,
      returnDistanceKm: trip.returnDistanceKm,
      returnDurationMinutes: trip.returnDurationMinutes,
      fullPathCoords: trip.fullPathCoords,
      orderedStops: trip.orderedStops,
      googleMapsMultiStopUrl,
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Erro ao montar rota de entregas.' },
      { status: 400 },
    );
  }
}
