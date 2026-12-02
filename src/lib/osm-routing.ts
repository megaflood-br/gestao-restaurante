import { normalizeLocationText } from '@/lib/brazil-cities';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface OsrmSingleRouteResult {
  distanceKm: number;
  durationMinutes: number;
  pathCoords: Array<[number, number]>; // [lat, lng] pairs for Leaflet
  usedOsrm: boolean;
}

export interface OsrmMultiStopInput {
  orderId: string;
  orderNumber: number;
  customerName: string;
  address: string;
  neighborhood: string;
  fullAddress: string;
  status?: string;
}

export interface OsrmMultiStopResultItem extends OsrmMultiStopInput {
  stopNumber: number;
  legDistanceKm: number | null;
  legDurationMinutes: number | null;
  cumulativeMinutes: number | null;
  latLng: LatLng | null;
  legPathCoords: Array<[number, number]>;
}

export interface OsrmOptimizedTripResult {
  originLatLng: LatLng | null;
  orderedStops: OsrmMultiStopResultItem[];
  totalDistanceKm: number | null;
  totalDurationMinutes: number | null;
  returnDistanceKm: number | null;
  returnDurationMinutes: number | null;
  fullPathCoords: Array<[number, number]>;
  usedOsrm: boolean;
  fallbackReason?: string;
}

// In-memory geocoding cache (respects OSM/Nominatim caching best practices)
const GEOCODE_CACHE_TTL_MS = 1000 * 60 * 60 * 6; // 6 hours
const geocodeCache = new Map<
  string,
  { coords: LatLng | null; cachedAt: number }
>();

export function haversineKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function isWithinBrazilBounds(lat: number, lng: number): boolean {
  return lat >= -34.5 && lat <= 6.0 && lng >= -74.5 && lng <= -32.0;
}

function cleanStreetForGeocoding(raw: string): string {
  return raw
    .replace(/\b(apto?|apartamento|bloco|bl|casa|fundos|sala|lj|loja|andar)\b[^,]*/gi, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .replace(/,\s*,/g, ',')
    .trim();
}

async function queryPhoton(
  query: string,
  cityHint?: string,
): Promise<LatLng | null> {
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=5`;
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'MarmitariaDeliveryOSM/1.0',
      },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      features?: Array<{
        geometry?: { coordinates?: [number, number] };
        properties?: {
          countrycode?: string;
          city?: string;
          county?: string;
          town?: string;
          municipality?: string;
          state?: string;
          name?: string;
        };
      }>;
    };

    const features = (data.features ?? []).filter((f) => {
      const coords = f.geometry?.coordinates;
      if (!coords || coords.length < 2) return false;
      const [lng, lat] = coords;
      if (!isWithinBrazilBounds(lat, lng)) return false;
      const cc = (f.properties?.countrycode ?? '').toUpperCase();
      return !cc || cc === 'BR';
    });

    if (features.length === 0) return null;

    if (cityHint) {
      const normCity = normalizeLocationText(cityHint);
      const cityMatched = features.find((f) => {
        const props = f.properties ?? {};
        const candidates = [
          props.city,
          props.town,
          props.municipality,
          props.county,
          props.name,
        ]
          .filter(Boolean)
          .map((v) => normalizeLocationText(v!));
        return candidates.some(
          (c) => c === normCity || c.includes(normCity) || normCity.includes(c),
        );
      });
      if (cityMatched?.geometry?.coordinates) {
        const [lng, lat] = cityMatched.geometry.coordinates;
        return { lat, lng };
      }
    }

    const [lng, lat] = features[0].geometry!.coordinates!;
    return { lat, lng };
  } catch {
    return null;
  }
}

async function queryNominatim(
  query: string,
  cityHint?: string,
): Promise<LatLng | null> {
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=br&limit=3&q=${encodeURIComponent(query)}`;
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'Accept-Language': 'pt-BR,pt;q=0.9',
        'User-Agent': 'MarmitariaDeliveryOSM/1.0 (local-delivery-routing)',
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{
      lat?: string;
      lon?: string;
      display_name?: string;
    }>;
    if (!Array.isArray(rows) || rows.length === 0) return null;

    let best = rows[0];
    if (cityHint) {
      const normCity = normalizeLocationText(cityHint);
      const match = rows.find((r) =>
        normalizeLocationText(r.display_name ?? '').includes(normCity),
      );
      if (match) best = match;
    }

    const lat = Number(best.lat);
    const lng = Number(best.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    if (!isWithinBrazilBounds(lat, lng)) return null;
    return { lat, lng };
  } catch {
    return null;
  }
}

export async function geocodeAddressFree(
  fullAddress: string,
  options?: {
    street?: string;
    neighborhood?: string;
    city?: string;
    state?: string;
  },
): Promise<LatLng | null> {
  const cleanFull = fullAddress.trim();
  if (!cleanFull) return null;

  const cacheKey = normalizeLocationText(
    `${cleanFull}|${options?.city ?? ''}|${options?.state ?? ''}`,
  );
  const cached = geocodeCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < GEOCODE_CACHE_TTL_MS) {
    return cached.coords;
  }

  const cityHint = options?.city?.trim() || undefined;
  const cityLabel =
    options?.city && options?.state
      ? `${options.city}, ${options.state}`
      : options?.city || '';

  const candidateQueries: string[] = [cleanFull];

  const simplifiedFull = cleanStreetForGeocoding(cleanFull);
  if (simplifiedFull && simplifiedFull !== cleanFull) {
    candidateQueries.push(simplifiedFull);
  }

  // Try street + city without neighborhood (Nominatim/Photon often match better without noisy neighborhood names)
  if (options?.street && cityLabel) {
    const streetOnly = `${cleanStreetForGeocoding(options.street)}, ${cityLabel}, Brasil`;
    if (!candidateQueries.includes(streetOnly)) {
      candidateQueries.push(streetOnly);
    }
  }

  // Try neighborhood + city as fallback so pin still lands in the right area of town
  if (options?.neighborhood && cityLabel) {
    const neighOnly = `${options.neighborhood}, ${cityLabel}, Brasil`;
    if (!candidateQueries.includes(neighOnly)) {
      candidateQueries.push(neighOnly);
    }
  }

  for (const q of candidateQueries) {
    const photonCoords = await queryPhoton(q, cityHint);
    if (photonCoords) {
      geocodeCache.set(cacheKey, { coords: photonCoords, cachedAt: Date.now() });
      return photonCoords;
    }
    const nomCoords = await queryNominatim(q, cityHint);
    if (nomCoords) {
      geocodeCache.set(cacheKey, { coords: nomCoords, cachedAt: Date.now() });
      return nomCoords;
    }
  }

  // Cache negative result briefly (5 min)
  geocodeCache.set(cacheKey, {
    coords: null,
    cachedAt: Date.now() - GEOCODE_CACHE_TTL_MS + 1000 * 60 * 5,
  });
  return null;
}

function geoJsonToLatLngPairs(
  coords?: Array<[number, number]>,
): Array<[number, number]> {
  if (!Array.isArray(coords)) return [];
  return coords
    .filter(
      (pt) =>
        Array.isArray(pt) &&
        pt.length >= 2 &&
        Number.isFinite(pt[0]) &&
        Number.isFinite(pt[1]),
    )
    .map(([lng, lat]) => [lat, lng]);
}

function extractLegPathFromSteps(
  steps?: Array<{ geometry?: { coordinates?: Array<[number, number]> } }>,
): Array<[number, number]> {
  if (!Array.isArray(steps) || steps.length === 0) return [];
  const merged: Array<[number, number]> = [];
  for (const step of steps) {
    const pts = geoJsonToLatLngPairs(step.geometry?.coordinates);
    for (const pt of pts) {
      const prev = merged[merged.length - 1];
      if (!prev || prev[0] !== pt[0] || prev[1] !== pt[1]) {
        merged.push(pt);
      }
    }
  }
  return merged;
}

export async function computeOsrmRoute(
  origin: LatLng,
  destination: LatLng,
): Promise<OsrmSingleRouteResult> {
  const coordString = `${origin.lng},${origin.lat};${destination.lng},${destination.lat}`;
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${coordString}?overview=full&geometries=geojson&steps=false`;
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'MarmitariaDeliveryOSM/1.0',
      },
      signal: AbortSignal.timeout(7000),
    });

    if (res.ok) {
      const data = (await res.json()) as {
        code?: string;
        routes?: Array<{
          distance?: number;
          duration?: number;
          geometry?: { coordinates?: Array<[number, number]> };
        }>;
      };
      const primary = data.routes?.[0];
      if (data.code === 'Ok' && primary && typeof primary.distance === 'number') {
        const distanceKm = Number((primary.distance / 1000).toFixed(2));
        const durationMinutes = Math.max(
          1,
          Math.round((primary.duration ?? 0) / 60),
        );
        const pathCoords = geoJsonToLatLngPairs(primary.geometry?.coordinates);
        return {
          distanceKm,
          durationMinutes,
          pathCoords:
            pathCoords.length > 0
              ? pathCoords
              : [
                  [origin.lat, origin.lng],
                  [destination.lat, destination.lng],
                ],
          usedOsrm: true,
        };
      }
    }
  } catch {
    // Fall through to Haversine estimate
  }

  const straightKm = haversineKm(origin, destination);
  const estimatedRoadKm = Number(Math.max(0.3, straightKm * 1.32).toFixed(2));
  const estimatedMinutes = Math.max(2, Math.round((estimatedRoadKm / 26) * 60));
  return {
    distanceKm: estimatedRoadKm,
    durationMinutes: estimatedMinutes,
    pathCoords: [
      [origin.lat, origin.lng],
      [destination.lat, destination.lng],
    ],
    usedOsrm: false,
  };
}

function nearestNeighborOrder<T extends { latLng: LatLng }>(
  origin: LatLng,
  items: T[],
): T[] {
  const remaining = [...items];
  const ordered: T[] = [];
  let current = origin;
  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = haversineKm(current, remaining[i].latLng);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const [picked] = remaining.splice(bestIdx, 1);
    ordered.push(picked);
    current = picked.latLng;
  }
  return ordered;
}

export async function computeOsrmOptimizedTrip(params: {
  originCoords?: LatLng | null;
  originFullAddress: string;
  storeCity?: string;
  storeState?: string;
  storeStreet?: string;
  storeNeighborhood?: string;
  stops: OsrmMultiStopInput[];
  returnToStore?: boolean;
}): Promise<OsrmOptimizedTripResult> {
  const {
    originCoords,
    originFullAddress,
    storeCity,
    storeState,
    storeStreet,
    storeNeighborhood,
    stops,
    returnToStore = true,
  } = params;

  const originLatLng =
    originCoords ??
    (await geocodeAddressFree(originFullAddress, {
      street: storeStreet,
      neighborhood: storeNeighborhood,
      city: storeCity,
      state: storeState,
    }));

  // Geocode stops in small parallel batches of 3 for speed + courtesy
  const geocodedStops: Array<OsrmMultiStopInput & { latLng: LatLng | null }> =
    [];
  for (let i = 0; i < stops.length; i += 3) {
    const slice = stops.slice(i, i + 3);
    const resolved = await Promise.all(
      slice.map(async (stop) => {
        const coords = await geocodeAddressFree(stop.fullAddress, {
          street: stop.address,
          neighborhood: stop.neighborhood,
          city: storeCity,
          state: storeState,
        });
        return { ...stop, latLng: coords };
      }),
    );
    geocodedStops.push(...resolved);
  }

  const withCoords = geocodedStops.filter(
    (s): s is OsrmMultiStopInput & { latLng: LatLng } => s.latLng !== null,
  );
  const withoutCoords = geocodedStops.filter((s) => s.latLng === null);

  // Single stop fast path using OSRM Route API
  if (originLatLng && withCoords.length === 1 && withoutCoords.length === 0) {
    const singleStop = withCoords[0];
    const route = await computeOsrmRoute(originLatLng, singleStop.latLng);
    return {
      originLatLng,
      orderedStops: [
        {
          ...singleStop,
          stopNumber: 1,
          legDistanceKm: route.distanceKm,
          legDurationMinutes: route.durationMinutes,
          cumulativeMinutes: route.durationMinutes,
          latLng: singleStop.latLng,
          legPathCoords: route.pathCoords,
        },
      ],
      totalDistanceKm: route.distanceKm,
      totalDurationMinutes: route.durationMinutes,
      returnDistanceKm: null,
      returnDurationMinutes: null,
      fullPathCoords: route.pathCoords,
      usedOsrm: route.usedOsrm,
    };
  }

  // Multi-stop TSP optimization via free OSRM Trip API
  if (originLatLng && withCoords.length >= 2) {
    const allPoints: LatLng[] = [
      originLatLng,
      ...withCoords.map((s) => s.latLng),
    ];
    const coordStr = allPoints.map((p) => `${p.lng},${p.lat}`).join(';');
    const tripUrl = `https://router.project-osrm.org/trip/v1/driving/${coordStr}?source=first&roundtrip=${returnToStore ? 'true' : 'false'}&overview=full&geometries=geojson&steps=true`;

    try {
      const res = await fetch(tripUrl, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'MarmitariaDeliveryOSM/1.0',
        },
        signal: AbortSignal.timeout(9000),
      });

      if (res.ok) {
        const data = (await res.json()) as {
          code?: string;
          waypoints?: Array<{ waypoint_index?: number; trips_index?: number }>;
          trips?: Array<{
            distance?: number;
            duration?: number;
            geometry?: { coordinates?: Array<[number, number]> };
            legs?: Array<{
              distance?: number;
              duration?: number;
              steps?: Array<{
                geometry?: { coordinates?: Array<[number, number]> };
              }>;
            }>;
          }>;
        };

        const primaryTrip = data.trips?.[0];
        const waypoints = data.waypoints ?? [];

        if (
          data.code === 'Ok' &&
          primaryTrip &&
          waypoints.length === allPoints.length
        ) {
          // Map each stop (original indices 1..N) to its optimized visit position (1..N)
          const orderedPairs: Array<{
            visitPos: number;
            stop: OsrmMultiStopInput & { latLng: LatLng };
          }> = [];

          for (let i = 1; i < waypoints.length; i++) {
            const visitPos = waypoints[i]?.waypoint_index ?? i;
            orderedPairs.push({ visitPos, stop: withCoords[i - 1] });
          }

          orderedPairs.sort((a, b) => a.visitPos - b.visitPos);
          const legs = primaryTrip.legs ?? [];

          let totalMeters = 0;
          let totalSeconds = 0;
          let cumulativeMinutes = 0;
          const fullDeliveryPath: Array<[number, number]> = [];

          const orderedStops: OsrmMultiStopResultItem[] = orderedPairs.map(
            (entry, idx) => {
              const leg = legs[idx];
              const legMeters =
                typeof leg?.distance === 'number' ? leg.distance : null;
              const legSeconds =
                typeof leg?.duration === 'number' ? leg.duration : null;

              const legDistanceKm =
                legMeters !== null
                  ? Number((legMeters / 1000).toFixed(2))
                  : null;
              const legDurationMinutes =
                legSeconds !== null
                  ? Math.max(1, Math.round(legSeconds / 60))
                  : null;

              if (legMeters !== null) totalMeters += legMeters;
              if (legSeconds !== null) totalSeconds += legSeconds;
              if (legDurationMinutes !== null) {
                cumulativeMinutes += legDurationMinutes;
              }

              const prevPoint =
                idx === 0 ? originLatLng : orderedPairs[idx - 1].stop.latLng;
              const stepPath = extractLegPathFromSteps(leg?.steps);
              const legPathCoords: Array<[number, number]> =
                stepPath.length > 0
                  ? stepPath
                  : [
                      [prevPoint.lat, prevPoint.lng],
                      [entry.stop.latLng.lat, entry.stop.latLng.lng],
                    ];

              legPathCoords.forEach((pt) => fullDeliveryPath.push(pt));

              return {
                ...entry.stop,
                stopNumber: idx + 1,
                legDistanceKm,
                legDurationMinutes,
                cumulativeMinutes:
                  legDurationMinutes !== null ? cumulativeMinutes : null,
                latLng: entry.stop.latLng,
                legPathCoords,
              };
            },
          );

          // Append any stops whose street couldn't be geocoded at the end
          withoutCoords.forEach((stop) => {
            orderedStops.push({
              ...stop,
              stopNumber: orderedStops.length + 1,
              legDistanceKm: null,
              legDurationMinutes: null,
              cumulativeMinutes: null,
              latLng: null,
              legPathCoords: [],
            });
          });

          const returnLeg =
            returnToStore && legs.length > orderedPairs.length
              ? legs[orderedPairs.length]
              : null;

          return {
            originLatLng,
            orderedStops,
            totalDistanceKm:
              totalMeters > 0
                ? Number((totalMeters / 1000).toFixed(2))
                : null,
            totalDurationMinutes:
              totalSeconds > 0
                ? Math.max(1, Math.round(totalSeconds / 60))
                : null,
            returnDistanceKm:
              typeof returnLeg?.distance === 'number'
                ? Number((returnLeg.distance / 1000).toFixed(2))
                : null,
            returnDurationMinutes:
              typeof returnLeg?.duration === 'number'
                ? Math.max(1, Math.round(returnLeg.duration / 60))
                : null,
            fullPathCoords:
              fullDeliveryPath.length > 0
                ? fullDeliveryPath
                : geoJsonToLatLngPairs(primaryTrip.geometry?.coordinates),
            usedOsrm: true,
          };
        }
      }
    } catch {
      // Fall through to local nearest-neighbor optimization
    }
  }

  // Fallback 1: Local Haversine Nearest-Neighbor TSP over geocoded stops
  if (originLatLng && withCoords.length > 0) {
    const nnOrdered = nearestNeighborOrder(originLatLng, withCoords);
    let currentPos = originLatLng;
    let totalKm = 0;
    let totalMin = 0;
    const fullPath: Array<[number, number]> = [[originLatLng.lat, originLatLng.lng]];

    const orderedStops: OsrmMultiStopResultItem[] = nnOrdered.map(
      (stop, idx) => {
        const roadKm = Number(
          Math.max(0.3, haversineKm(currentPos, stop.latLng) * 1.32).toFixed(2),
        );
        const legMin = Math.max(2, Math.round((roadKm / 26) * 60));
        totalKm += roadKm;
        totalMin += legMin;
        const legPath: Array<[number, number]> = [
          [currentPos.lat, currentPos.lng],
          [stop.latLng.lat, stop.latLng.lng],
        ];
        fullPath.push([stop.latLng.lat, stop.latLng.lng]);
        currentPos = stop.latLng;

        return {
          ...stop,
          stopNumber: idx + 1,
          legDistanceKm: roadKm,
          legDurationMinutes: legMin,
          cumulativeMinutes: totalMin,
          latLng: stop.latLng,
          legPathCoords: legPath,
        };
      },
    );

    withoutCoords.forEach((stop) => {
      orderedStops.push({
        ...stop,
        stopNumber: orderedStops.length + 1,
        legDistanceKm: null,
        legDurationMinutes: null,
        cumulativeMinutes: null,
        latLng: null,
        legPathCoords: [],
      });
    });

    return {
      originLatLng,
      orderedStops,
      totalDistanceKm: Number(totalKm.toFixed(2)),
      totalDurationMinutes: totalMin,
      returnDistanceKm: null,
      returnDurationMinutes: null,
      fullPathCoords: fullPath,
      usedOsrm: false,
      fallbackReason: 'Rota estimada por proximidade (OpenStreetMap).',
    };
  }

  // Fallback 2: Neighborhood clustering (when offline or unrecognized street names)
  const dispatched = stops.filter((s) => s.status === 'entrega');
  const pending = stops.filter((s) => s.status !== 'entrega');
  const cluster = (list: OsrmMultiStopInput[]) => {
    const groups = new Map<string, OsrmMultiStopInput[]>();
    for (const item of list) {
      const key = normalizeLocationText(item.neighborhood || 'sem-bairro');
      const existing = groups.get(key);
      if (existing) existing.push(item);
      else groups.set(key, [item]);
    }
    return Array.from(groups.values()).flat();
  };

  const clustered = [...cluster(dispatched), ...cluster(pending)];
  return {
    originLatLng,
    orderedStops: clustered.map((stop, idx) => ({
      ...stop,
      stopNumber: idx + 1,
      legDistanceKm: null,
      legDurationMinutes: null,
      cumulativeMinutes: null,
      latLng: null,
      legPathCoords: [],
    })),
    totalDistanceKm: null,
    totalDurationMinutes: null,
    returnDistanceKm: null,
    returnDurationMinutes: null,
    fullPathCoords: [],
    usedOsrm: false,
    fallbackReason: 'Rota agrupada por bairro.',
  };
}
