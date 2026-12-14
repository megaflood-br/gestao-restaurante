import {
  calculateDeliveryQuote,
  type DeliveryQuote,
} from '@/lib/delivery-pricing';
import {
  detectForeignCityInText,
  isSameCity,
  parseStoreLocation,
} from '@/lib/brazil-cities';
import {
  computeOsrmRoute,
  geocodeAddressFree,
  getSavedStoreLatLng,
} from '@/lib/osm-routing';
import type { DeliveryMode, StoreSettings } from '@/types/delivery';

export interface ServerDeliveryQuoteResult {
  distanceKm: number | null;
  routeDurationMinutes: number | null;
  destinationLat?: number;
  destinationLng?: number;
  usedOsrm: boolean;
  apiError?: string;
  quote: DeliveryQuote;
}

export async function resolveServerDeliveryQuote(params: {
  store: StoreSettings;
  subtotal: number;
  deliveryMode: DeliveryMode;
  destinationAddress?: string;
  neighborhood?: string;
  destinationCity?: string;
  cep?: string;
}): Promise<ServerDeliveryQuoteResult> {
  const {
    store,
    subtotal,
    deliveryMode,
    neighborhood,
    destinationCity,
    cep,
  } = params;

  if (deliveryMode === 'retirada' || deliveryMode === 'salao') {
    const quote = calculateDeliveryQuote({
      store,
      subtotal,
      deliveryMode,
    });
    return {
      distanceKm: null,
      routeDurationMinutes: null,
      usedOsrm: false,
      quote,
    };
  }

  const storeLoc = parseStoreLocation(store);
  const rawDestAddress = (params.destinationAddress ?? '').trim();
  let destinationAddress = rawDestAddress;

  // Check city restriction first before geocoding
  if (storeLoc.restrictDeliveryToCity && storeLoc.city) {
    const foreignInText = detectForeignCityInText(
      [destinationAddress, neighborhood].filter(Boolean).join(', '),
      storeLoc.city,
    );
    const foreignExplicit =
      destinationCity?.trim() && !isSameCity(destinationCity, storeLoc.city)
        ? destinationCity.trim()
        : null;
    const blockedCity = foreignExplicit || foreignInText;
    if (blockedCity) {
      const quote = calculateDeliveryQuote({
        store,
        subtotal,
        deliveryMode,
        neighborhood,
        destinationCity: blockedCity,
        destinationAddress,
      });
      return {
        distanceKm: null,
        routeDurationMinutes: null,
        usedOsrm: false,
        quote,
      };
    }

    if (
      destinationAddress &&
      !destinationAddress.toLowerCase().includes(storeLoc.city.toLowerCase())
    ) {
      destinationAddress = [
        destinationAddress,
        neighborhood?.trim(),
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

  const needsDistance =
    (store.deliveryFeeMode ?? 'fixa') === 'distancia' &&
    Boolean(destinationAddress || cep || neighborhood?.trim());

  if (needsDistance) {
    const originParts = [
      store.address?.trim(),
      storeLoc.neighborhood,
      storeLoc.formattedCity || storeLoc.city,
      'Brasil',
    ].filter(Boolean);
    const originAddress = originParts.join(', ');

    const cleanedExplicitCity = destinationCity
      ?.replace(/\s*\([A-Za-z]{2}\)\s*$/, '')
      .trim();
    const destGeoCity = storeLoc.restrictDeliveryToCity
      ? storeLoc.city
      : cleanedExplicitCity || storeLoc.city;
    const destGeoState = storeLoc.state;

    try {
      const savedStoreOrigin = getSavedStoreLatLng(store);
      const [originCoords, destCoords] = await Promise.all([
        savedStoreOrigin
          ? Promise.resolve(savedStoreOrigin)
          : geocodeAddressFree(originAddress, {
              street: store.address,
              neighborhood: storeLoc.neighborhood,
              city: storeLoc.city,
              state: storeLoc.state,
              cep: store.cep,
              allowCityCenterFallback: true,
            }),
        geocodeAddressFree(destinationAddress, {
          street: rawDestAddress,
          neighborhood: neighborhood?.trim() || undefined,
          city: destGeoCity,
          state: destGeoState,
          cep,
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
          'Não foi possível localizar o endereço exato no mapa para cálculo de km.';
      }
    } catch {
      apiError = 'Falha temporária ao calcular a distância de entrega.';
    }
  }

  const quote = calculateDeliveryQuote({
    store,
    subtotal,
    deliveryMode,
    neighborhood,
    distanceKm,
    destinationCity: destinationCity?.trim() || undefined,
    destinationAddress,
  });

  return {
    distanceKm,
    routeDurationMinutes,
    destinationLat,
    destinationLng,
    usedOsrm,
    apiError,
    quote,
  };
}
