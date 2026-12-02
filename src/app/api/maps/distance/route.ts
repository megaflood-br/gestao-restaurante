import { NextRequest, NextResponse } from 'next/server';
import { getDeliveryStore } from '@/lib/server-store';
import { calculateDeliveryQuote } from '@/lib/delivery-pricing';
import {
  detectForeignCityInText,
  isSameCity,
  parseStoreLocation,
} from '@/lib/brazil-cities';
import { computeOsrmRoute, geocodeAddressFree } from '@/lib/osm-routing';
import type { DeliveryMode, StoreSettings } from '@/types/delivery';

interface DistanceRequestBody {
  originAddress?: string;
  destinationAddress?: string;
  destinationCity?: string;
  cep?: string;
  originCoords?: { lat: number; lng: number };
  destinationCoords?: { lat: number; lng: number };
  neighborhood?: string;
  subtotal?: number;
  deliveryMode?: DeliveryMode;
  storeOverride?: Partial<StoreSettings>;
}

async function resolveCityFromCep(
  cep?: string,
): Promise<{ city: string; uf: string } | null> {
  const digits = (cep ?? '').replace(/\D/g, '');
  if (digits.length !== 8) return null;
  try {
    const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`, {
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      erro?: boolean;
      localidade?: string;
      uf?: string;
    };
    if (data.erro || !data.localidade) return null;
    return { city: data.localidade, uf: (data.uf ?? '').toUpperCase() };
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as DistanceRequestBody;
    const db = getDeliveryStore();
    const store: StoreSettings = body.storeOverride
      ? { ...db.store, ...body.storeOverride }
      : db.store;

    const storeLoc = parseStoreLocation(store);
    const originParts = [
      store.address?.trim(),
      storeLoc.neighborhood,
      storeLoc.formattedCity || storeLoc.city,
      'Brasil',
    ].filter(Boolean);

    const originAddress = body.originAddress?.trim() || originParts.join(', ');
    const rawDestStreet = body.destinationAddress?.trim() || '';
    let destinationAddress = rawDestStreet;

    const deliveryMode: DeliveryMode = body.deliveryMode ?? 'entrega';
    const subtotal = Math.max(0, Number(body.subtotal) || 0);

    if (deliveryMode === 'retirada') {
      const quote = calculateDeliveryQuote({
        store,
        subtotal,
        deliveryMode: 'retirada',
      });
      return NextResponse.json({ ok: true, source: 'retirada', ...quote });
    }

    // Validate destination city (explicit, via CEP, or detected in address text)
    let resolvedDestCity = body.destinationCity?.trim() || '';
    if (!resolvedDestCity && body.cep) {
      const cepInfo = await resolveCityFromCep(body.cep);
      if (cepInfo?.city) {
        resolvedDestCity = cepInfo.uf
          ? `${cepInfo.city} (${cepInfo.uf})`
          : cepInfo.city;
        if (
          storeLoc.restrictDeliveryToCity &&
          storeLoc.city &&
          !isSameCity(cepInfo.city, storeLoc.city)
        ) {
          const blockedQuote = calculateDeliveryQuote({
            store,
            subtotal,
            deliveryMode,
            neighborhood: body.neighborhood,
            destinationCity: cepInfo.city,
            destinationAddress,
          });
          return NextResponse.json({
            ok: true,
            distanceKm: null,
            routeDurationMinutes: null,
            usedGoogleRoutes: false,
            usedOsrm: false,
            ...blockedQuote,
          });
        }
      }
    }

    if (storeLoc.restrictDeliveryToCity && storeLoc.city) {
      const foreignInText = detectForeignCityInText(
        [destinationAddress, body.neighborhood].filter(Boolean).join(', '),
        storeLoc.city,
      );
      const foreignExplicit =
        body.destinationCity?.trim() &&
        !isSameCity(body.destinationCity, storeLoc.city)
          ? body.destinationCity.trim()
          : null;
      const blockedCity = foreignExplicit || foreignInText;
      if (blockedCity) {
        const blockedQuote = calculateDeliveryQuote({
          store,
          subtotal,
          deliveryMode,
          neighborhood: body.neighborhood,
          destinationCity: blockedCity,
          destinationAddress,
        });
        return NextResponse.json({
          ok: true,
          distanceKm: null,
          routeDurationMinutes: null,
          usedGoogleRoutes: false,
          usedOsrm: false,
          ...blockedQuote,
        });
      }

      // Anchor destination inside the store's city when the address has no city yet
      if (
        destinationAddress &&
        !destinationAddress.toLowerCase().includes(storeLoc.city.toLowerCase())
      ) {
        destinationAddress = [
          destinationAddress,
          body.neighborhood?.trim(),
          storeLoc.formattedCity || storeLoc.city,
          'Brasil',
        ]
          .filter(Boolean)
          .join(', ');
      }
    }

    let distanceKm: number | null = null;
    let routeDurationMinutes: number | null = null;
    let destinationLat: number | undefined;
    let destinationLng: number | undefined;
    let usedOsrm = false;
    let apiError: string | undefined;

    if (destinationAddress || (body.destinationCoords && body.originCoords)) {
      try {
        const [originCoords, destCoords] = await Promise.all([
          body.originCoords
            ? Promise.resolve(body.originCoords)
            : geocodeAddressFree(originAddress, {
                street: store.address,
                neighborhood: storeLoc.neighborhood,
                city: storeLoc.city,
                state: storeLoc.state,
              }),
          body.destinationCoords
            ? Promise.resolve(body.destinationCoords)
            : geocodeAddressFree(destinationAddress, {
                street: rawDestStreet,
                neighborhood: body.neighborhood,
                city: storeLoc.city,
                state: storeLoc.state,
              }),
        ]);

        if (originCoords && destCoords) {
          destinationLat = destCoords.lat;
          destinationLng = destCoords.lng;
          const route = await computeOsrmRoute(originCoords, destCoords);
          distanceKm = route.distanceKm;
          routeDurationMinutes = route.durationMinutes;
          usedOsrm = route.usedOsrm;
        } else {
          apiError =
            'Não foi possível localizar o endereço exato no mapa gratuito; usando regra por bairro.';
        }
      } catch {
        apiError = 'Falha temporária ao calcular distância via OpenStreetMap.';
      }
    }

    const quote = calculateDeliveryQuote({
      store,
      subtotal,
      deliveryMode,
      neighborhood: body.neighborhood,
      distanceKm,
      destinationCity: resolvedDestCity || undefined,
      destinationAddress,
    });

    return NextResponse.json({
      ok: true,
      provider: 'openstreetmap-osrm',
      distanceKm,
      routeDurationMinutes,
      destinationLat,
      destinationLng,
      quotaExceeded: false,
      apiError,
      usedOsrm,
      usedGoogleRoutes: distanceKm !== null,
      ...quote,
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Erro ao calcular taxa por distância.' },
      { status: 400 },
    );
  }
}
