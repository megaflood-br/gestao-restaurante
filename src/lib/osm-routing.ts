import { BRAZIL_UFS, normalizeLocationText } from '@/lib/brazil-cities';

export interface LatLng {
  lat: number;
  lng: number;
}

interface CityAnchor {
  center: LatLng;
  /** [west, south, east, north] padded slightly for Nominatim viewbox */
  viewbox?: [number, number, number, number];
  maxRadiusKm: number;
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

// In-memory geocoding caches (respects OSM/Nominatim caching best practices)
const GEOCODE_CACHE_TTL_MS = 1000 * 60 * 60 * 6; // 6 hours
const CITY_ANCHOR_TTL_MS = 1000 * 60 * 60 * 24; // 24 hours

const geocodeCache = new Map<
  string,
  { coords: LatLng | null; cachedAt: number }
>();

const cityAnchorCache = new Map<
  string,
  { anchor: CityAnchor | null; cachedAt: number }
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

function resolveBrazilStateName(state?: string): string {
  const raw = (state ?? '').trim();
  if (!raw) return '';
  const upper = raw.toUpperCase();
  const match = BRAZIL_UFS.find((u) => u.uf === upper);
  return match ? match.name : raw;
}

function cleanStreetForGeocoding(raw: string): string {
  return raw
    .replace(
      /\b(apto?|apartamento|bloco|bl|casa|fundos|sala|lj|loja|andar)\b[^,]*/gi,
      '',
    )
    .replace(/\([^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .replace(/,\s*,/g, ',')
    .replace(/,\s*$/, '')
    .trim();
}

function stripStreetHouseNumber(street: string): string {
  return street
    .replace(/,\s*(n[°ºo.]?\s*)?\d+[a-z]?\b.*$/i, '')
    .replace(/\s+(n[°ºo.]?\s*)?\d+[a-z]?\s*$/i, '')
    .trim();
}

function extractPureStreet(
  rawStreet: string | undefined,
  neighborhood?: string,
  city?: string,
): string {
  if (!rawStreet) return '';
  let cleaned = cleanStreetForGeocoding(rawStreet);
  // Remove trailing Brasil / state / city / neighborhood if caller passed a composite string
  cleaned = cleaned.replace(/,\s*brasil\s*$/i, '').trim();
  if (city) {
    const escapedCity = city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cleaned = cleaned
      .replace(new RegExp(`,?\\s*${escapedCity}(\\s*[-,/]\\s*[a-z]{2})?\\s*$`, 'i'), '')
      .trim();
  }
  if (neighborhood) {
    const escapedNeigh = neighborhood.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cleaned = cleaned
      .replace(new RegExp(`,\\s*${escapedNeigh}\\s*$`, 'i'), '')
      .trim();
  }
  return cleaned.replace(/,\s*$/, '').trim();
}

function municipalityMatches(candidate: string, normCity: string): boolean {
  const normCandidate = normalizeLocationText(candidate);
  if (!normCandidate || !normCity) return false;
  if (normCandidate === normCity) return true;
  if (normCity.length >= 4 && normCandidate.length >= 4) {
    return (
      normCandidate.includes(normCity) || normCity.includes(normCandidate)
    );
  }
  return false;
}

function isCandidateValidForCity(params: {
  point: LatLng;
  municipalityNames: string[];
  cityHint?: string;
  anchor?: CityAnchor | null;
}): boolean {
  const { point, municipalityNames, cityHint, anchor } = params;
  if (!isWithinBrazilBounds(point.lat, point.lng)) return false;
  if (!cityHint) return true;

  const normCity = normalizeLocationText(cityHint);
  const nonEmptyCities = municipalityNames.filter((v) => Boolean(v?.trim()));

  // Hard geographic guard: never accept coordinates far outside the target city
  if (anchor) {
    const distFromCityCenter = haversineKm(point, anchor.center);
    if (distFromCityCenter > anchor.maxRadiusKm) {
      return false;
    }
  }

  // Hard municipality guard: if the geocoder identifies a city/municipality, it MUST match cityHint
  if (nonEmptyCities.length > 0) {
    return nonEmptyCities.some((name) => municipalityMatches(name, normCity));
  }

  // When geocoder omits municipality metadata (e.g. a suburb/street polygon), require anchor proximity
  return Boolean(anchor);
}

async function getCityAnchor(
  city?: string,
  state?: string,
): Promise<CityAnchor | null> {
  const cleanCity = (city ?? '').trim();
  if (!cleanCity) return null;

  const cacheKey = normalizeLocationText(`${cleanCity}|${state ?? ''}`);
  const cached = cityAnchorCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < CITY_ANCHOR_TTL_MS) {
    return cached.anchor;
  }

  const normCity = normalizeLocationText(cleanCity);
  const stateName = resolveBrazilStateName(state);

  // 1) Try Nominatim structured city search (gives exact center + boundingbox)
  try {
    const params = new URLSearchParams({
      format: 'json',
      addressdetails: '1',
      countrycodes: 'br',
      limit: '5',
      city: cleanCity,
      country: 'Brasil',
    });
    if (stateName) params.set('state', stateName);

    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?${params.toString()}`,
      {
        headers: {
          Accept: 'application/json',
          'Accept-Language': 'pt-BR,pt;q=0.9',
          'User-Agent': 'MarmitariaDeliveryOSM/1.0 (local-delivery-routing)',
        },
        signal: AbortSignal.timeout(4500),
      },
    );

    if (res.ok) {
      const rows = (await res.json()) as Array<{
        lat?: string;
        lon?: string;
        boundingbox?: [string, string, string, string];
        class?: string;
        type?: string;
        display_name?: string;
        address?: {
          city?: string;
          town?: string;
          municipality?: string;
          village?: string;
          state?: string;
        };
      }>;

      if (Array.isArray(rows) && rows.length > 0) {
        const picked =
          rows.find((r) => {
            const names = [
              r.address?.city,
              r.address?.town,
              r.address?.municipality,
              r.address?.village,
            ].filter(Boolean) as string[];
            const cityOk =
              names.length > 0
                ? names.some((n) => municipalityMatches(n, normCity))
                : normalizeLocationText(r.display_name ?? '').includes(normCity);
            const isAdmin =
              r.class === 'boundary' ||
              r.type === 'administrative' ||
              r.type === 'city' ||
              r.type === 'town' ||
              r.type === 'municipality';
            return cityOk && isAdmin;
          }) ??
          rows.find((r) => {
            const names = [
              r.address?.city,
              r.address?.town,
              r.address?.municipality,
              r.address?.village,
            ].filter(Boolean) as string[];
            return names.some((n) => municipalityMatches(n, normCity));
          }) ??
          rows[0];

        const lat = Number(picked?.lat);
        const lng = Number(picked?.lon);
        if (Number.isFinite(lat) && Number.isFinite(lng) && isWithinBrazilBounds(lat, lng)) {
          let viewbox: [number, number, number, number] | undefined;
          let maxRadiusKm = 32;

          if (Array.isArray(picked.boundingbox) && picked.boundingbox.length === 4) {
            const south = Number(picked.boundingbox[0]);
            const north = Number(picked.boundingbox[1]);
            const west = Number(picked.boundingbox[2]);
            const east = Number(picked.boundingbox[3]);
            if (
              Number.isFinite(south) &&
              Number.isFinite(north) &&
              Number.isFinite(west) &&
              Number.isFinite(east)
            ) {
              const pad = 0.04;
              viewbox = [west - pad, south - pad, east + pad, north + pad];
              const diagKm = haversineKm(
                { lat: south, lng: west },
                { lat: north, lng: east },
              );
              maxRadiusKm = Math.min(65, Math.max(24, Math.ceil(diagKm / 2 + 10)));
            }
          }

          const anchor: CityAnchor = {
            center: { lat, lng },
            viewbox,
            maxRadiusKm,
          };
          cityAnchorCache.set(cacheKey, { anchor, cachedAt: Date.now() });
          return anchor;
        }
      }
    }
  } catch {
    // Fall through to Photon city lookup
  }

  // 2) Fallback: Photon city lookup
  try {
    const q = stateName
      ? `${cleanCity}, ${stateName}, Brasil`
      : `${cleanCity}, Brasil`;
    const res = await fetch(
      `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=5`,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'MarmitariaDeliveryOSM/1.0',
        },
        signal: AbortSignal.timeout(4000),
      },
    );
    if (res.ok) {
      const data = (await res.json()) as {
        features?: Array<{
          geometry?: { coordinates?: [number, number] };
          properties?: {
            countrycode?: string;
            name?: string;
            city?: string;
            town?: string;
            municipality?: string;
            osm_value?: string;
          };
        }>;
      };
      const feature = (data.features ?? []).find((f) => {
        const coords = f.geometry?.coordinates;
        if (!coords || coords.length < 2) return false;
        const [lng, lat] = coords;
        if (!isWithinBrazilBounds(lat, lng)) return false;
        const cc = (f.properties?.countrycode ?? '').toUpperCase();
        if (cc && cc !== 'BR') return false;
        const names = [
          f.properties?.city,
          f.properties?.town,
          f.properties?.municipality,
          f.properties?.name,
        ].filter(Boolean) as string[];
        return names.some((n) => municipalityMatches(n, normCity));
      });

      if (feature?.geometry?.coordinates) {
        const [lng, lat] = feature.geometry.coordinates;
        const pad = 0.22;
        const anchor: CityAnchor = {
          center: { lat, lng },
          viewbox: [lng - pad, lat - pad, lng + pad, lat + pad],
          maxRadiusKm: 32,
        };
        cityAnchorCache.set(cacheKey, { anchor, cachedAt: Date.now() });
        return anchor;
      }
    }
  } catch {
    // Ignore
  }

  cityAnchorCache.set(cacheKey, {
    anchor: null,
    cachedAt: Date.now() - CITY_ANCHOR_TTL_MS + 1000 * 60 * 5,
  });
  return null;
}

const GENERIC_ADDRESS_WORDS = new Set([
  'rua',
  'r',
  'avenida',
  'av',
  'alameda',
  'al',
  'travessa',
  'tv',
  'estrada',
  'est',
  'rodovia',
  'rod',
  'praca',
  'pca',
  'largo',
  'viela',
  'passagem',
  'beco',
  'caminho',
  'servidao',
  'loteamento',
  'condominio',
  'jardim',
  'jd',
  'vila',
  'vl',
  'parque',
  'pq',
  'residencial',
  'res',
  'estancia',
  'recreio',
  'bairro',
  'centro',
  'de',
  'da',
  'do',
  'das',
  'dos',
  'e',
  's',
  'n',
  'sn',
  'doutor',
  'dr',
  'dra',
  'professor',
  'prof',
  'coronel',
  'cel',
  'general',
  'gen',
  'major',
  'cap',
  'capitao',
  'santo',
  'santa',
  'sao',
  'dom',
  'dona',
  'presidente',
  'pres',
  'prefeito',
  'vereador',
  'senador',
  'deputado',
]);

function extractDistinctiveTokens(raw?: string): string[] {
  if (!raw) return [];
  const norm = normalizeLocationText(raw);
  if (!norm) return [];
  const words = norm
    .split(' ')
    .filter((w) => w.length >= 3 && !/^\d+[a-z]?$/.test(w));
  const specific = words.filter((w) => !GENERIC_ADDRESS_WORDS.has(w));
  if (specific.length > 0) return Array.from(new Set(specific));
  // Fallback (e.g. neighborhood literally named "Centro")
  return Array.from(new Set(words.filter((w) => w !== 'rua' && w !== 'avenida')));
}

function candidateMatchesTokens(
  candidateText: string,
  expectedTokens?: string[],
): boolean {
  if (!expectedTokens || expectedTokens.length === 0) return true;
  const norm = normalizeLocationText(candidateText);
  if (!norm) return false;
  let matched = 0;
  for (const token of expectedTokens) {
    if (norm.includes(token)) matched += 1;
  }
  const required =
    expectedTokens.length === 1
      ? 1
      : Math.max(1, Math.ceil(expectedTokens.length * 0.6));
  return matched >= required;
}

async function queryPhoton(
  query: string,
  cityHint?: string,
  anchor?: CityAnchor | null,
  expectedTokens?: string[],
): Promise<LatLng | null> {
  try {
    const params = new URLSearchParams({
      q: query,
      limit: '8',
    });
    if (anchor) {
      params.set('lat', String(anchor.center.lat));
      params.set('lon', String(anchor.center.lng));
    }

    const res = await fetch(`https://photon.komoot.io/api/?${params.toString()}`, {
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
          district?: string;
          locality?: string;
          street?: string;
          state?: string;
          name?: string;
          osm_value?: string;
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

    for (const f of features) {
      const [lng, lat] = f.geometry!.coordinates!;
      const props = f.properties ?? {};
      const point: LatLng = { lat, lng };

      const isAdminPlace =
        props.osm_value === 'city' ||
        props.osm_value === 'town' ||
        props.osm_value === 'municipality' ||
        props.osm_value === 'village' ||
        props.osm_value === 'administrative';

      const municipalityNames = [
        props.city,
        props.town,
        props.municipality,
        props.county,
        isAdminPlace ? props.name : undefined,
      ].filter(Boolean) as string[];

      if (
        !isCandidateValidForCity({
          point,
          municipalityNames,
          cityHint,
          anchor,
        })
      ) {
        continue;
      }

      if (expectedTokens && expectedTokens.length > 0) {
        const labelText = [
          props.name,
          props.street,
          props.district,
          props.locality,
        ]
          .filter(Boolean)
          .join(' ');
        if (!candidateMatchesTokens(labelText, expectedTokens)) {
          continue;
        }
      }

      return point;
    }

    // Strict: never return a result from another city or an unrelated street!
    return null;
  } catch {
    return null;
  }
}

async function queryNominatim(params: {
  query?: string;
  structured?: {
    street?: string;
    postalcode?: string;
    city?: string;
    state?: string;
  };
  cityHint?: string;
  anchor?: CityAnchor | null;
  expectedTokens?: string[];
}): Promise<LatLng | null> {
  const { query, structured, cityHint, anchor, expectedTokens } = params;
  try {
    const search = new URLSearchParams({
      format: 'json',
      addressdetails: '1',
      countrycodes: 'br',
      limit: '5',
    });

    if (structured) {
      if (structured.street) search.set('street', structured.street);
      if (structured.postalcode) search.set('postalcode', structured.postalcode);
      if (structured.city) search.set('city', structured.city);
      if (structured.state) search.set('state', structured.state);
      search.set('country', 'Brasil');
    } else if (query) {
      search.set('q', query);
    } else {
      return null;
    }

    if (anchor?.viewbox) {
      const [west, south, east, north] = anchor.viewbox;
      search.set('viewbox', `${west},${north},${east},${south}`);
      search.set('bounded', '1');
    }

    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?${search.toString()}`,
      {
        headers: {
          Accept: 'application/json',
          'Accept-Language': 'pt-BR,pt;q=0.9',
          'User-Agent': 'MarmitariaDeliveryOSM/1.0 (local-delivery-routing)',
        },
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{
      lat?: string;
      lon?: string;
      display_name?: string;
      address?: {
        road?: string;
        suburb?: string;
        neighbourhood?: string;
        quarter?: string;
        city?: string;
        town?: string;
        municipality?: string;
        village?: string;
        county?: string;
      };
    }>;
    if (!Array.isArray(rows) || rows.length === 0) return null;

    for (const row of rows) {
      const lat = Number(row.lat);
      const lng = Number(row.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const point: LatLng = { lat, lng };
      const addr = row.address ?? {};
      const municipalityNames = [
        addr.city,
        addr.town,
        addr.municipality,
        addr.village,
      ].filter(Boolean) as string[];

      if (
        !isCandidateValidForCity({
          point,
          municipalityNames,
          cityHint,
          anchor,
        })
      ) {
        continue;
      }

      if (expectedTokens && expectedTokens.length > 0) {
        const labelText = [
          addr.road,
          addr.suburb,
          addr.neighbourhood,
          addr.quarter,
          row.display_name,
        ]
          .filter(Boolean)
          .join(' ');
        if (!candidateMatchesTokens(labelText, expectedTokens)) {
          continue;
        }
      }

      return point;
    }

    // Strict: never return a result from another city or unrelated street!
    return null;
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
    cep?: string;
    allowCityCenterFallback?: boolean;
  },
): Promise<LatLng | null> {
  const cleanFull = fullAddress.trim();
  const cepDigits = (options?.cep ?? '').replace(/\D/g, '');
  if (!cleanFull && cepDigits.length !== 8 && !options?.neighborhood?.trim()) {
    return null;
  }

  const cityHint = options?.city?.trim() || undefined;
  const stateName = resolveBrazilStateName(options?.state);
  const cityLabel =
    cityHint && options?.state
      ? `${cityHint}, ${options.state.trim().toUpperCase()}`
      : cityHint || '';

  const cacheKey = normalizeLocationText(
    `v2|${cleanFull}|${options?.street ?? ''}|${options?.neighborhood ?? ''}|${cityHint ?? ''}|${options?.state ?? ''}|${cepDigits}|${options?.allowCityCenterFallback ? '1' : '0'}`,
  );
  const cached = geocodeCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < GEOCODE_CACHE_TTL_MS) {
    return cached.coords;
  }

  // Anchor geocoding tightly to the target city bounding box + center
  const anchor = cityHint ? await getCityAnchor(cityHint, options?.state) : null;

  const pureStreet = extractPureStreet(
    options?.street || cleanFull,
    options?.neighborhood,
    cityHint,
  );
  const streetNoNumber = pureStreet ? stripStreetHouseNumber(pureStreet) : '';
  const streetTokens = extractDistinctiveTokens(streetNoNumber || pureStreet);

  const saveAndReturn = (coords: LatLng): LatLng => {
    geocodeCache.set(cacheKey, { coords, cachedAt: Date.now() });
    return coords;
  };

  // Phase 1: Street-level search via fast Photon (strictly verified by city + street name tokens!)
  const streetQueries: string[] = [];
  const pushUnique = (list: string[], q: string) => {
    const t = q.trim();
    if (t && !list.includes(t)) list.push(t);
  };

  if (cleanFull) pushUnique(streetQueries, cleanFull);
  const simplifiedFull = cleanStreetForGeocoding(cleanFull);
  if (simplifiedFull && simplifiedFull !== cleanFull) {
    pushUnique(streetQueries, simplifiedFull);
  }
  if (pureStreet && cityLabel) {
    pushUnique(streetQueries, `${pureStreet}, ${cityLabel}, Brasil`);
  }
  if (streetNoNumber && streetNoNumber !== pureStreet && cityLabel) {
    pushUnique(streetQueries, `${streetNoNumber}, ${cityLabel}, Brasil`);
  }

  for (const q of streetQueries) {
    const coords = await queryPhoton(q, cityHint, anchor, streetTokens);
    if (coords) return saveAndReturn(coords);
  }

  // Phase 2: Street-level structured Nominatim search (bounded strictly to city viewbox)
  if (pureStreet && cityHint) {
    const nomStreet = await queryNominatim({
      structured: {
        street: pureStreet,
        city: cityHint,
        state: stateName || undefined,
      },
      cityHint,
      anchor,
      expectedTokens: streetTokens,
    });
    if (nomStreet) return saveAndReturn(nomStreet);

    if (streetNoNumber && streetNoNumber !== pureStreet) {
      const nomStreetNoNum = await queryNominatim({
        structured: {
          street: streetNoNumber,
          city: cityHint,
          state: stateName || undefined,
        },
        cityHint,
        anchor,
        expectedTokens: streetTokens,
      });
      if (nomStreetNoNum) return saveAndReturn(nomStreetNoNum);
    }
  } else if (cleanFull) {
    const nomFree = await queryNominatim({
      query: cleanFull,
      cityHint,
      anchor,
      expectedTokens: streetTokens,
    });
    if (nomFree) return saveAndReturn(nomFree);
  }

  // Phase 3: CEP lookup (very accurate in Brazil when street number/name differs in OSM)
  if (cepDigits.length === 8) {
    const cepFormatted = `${cepDigits.slice(0, 5)}-${cepDigits.slice(5)}`;
    const cepQuery = cityLabel
      ? `${cepFormatted}, ${cityLabel}, Brasil`
      : `${cepFormatted}, Brasil`;
    const photonCep = await queryPhoton(cepQuery, cityHint, anchor);
    if (photonCep) return saveAndReturn(photonCep);

    const nomCep = await queryNominatim({
      structured: {
        postalcode: cepFormatted,
        city: cityHint,
        state: stateName || undefined,
      },
      cityHint,
      anchor,
    });
    if (nomCep) return saveAndReturn(nomCep);
  }

  // Phase 4: Neighborhood + City fallback (keeps pin accurately inside the right neighborhood)
  const rawNeighborhood = (options?.neighborhood ?? '').trim();
  if (rawNeighborhood && cityLabel) {
    const neighTokens = extractDistinctiveTokens(rawNeighborhood);
    const neighVariants: string[] = [rawNeighborhood];
    const simplifiedNeigh = rawNeighborhood
      .replace(/\b(das|dos|da|do|de)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (simplifiedNeigh && simplifiedNeigh !== rawNeighborhood) {
      neighVariants.push(simplifiedNeigh);
    }

    for (const neigh of neighVariants) {
      const neighQuery = `${neigh}, ${cityLabel}, Brasil`;
      const photonNeigh = await queryPhoton(
        neighQuery,
        cityHint,
        anchor,
        neighTokens,
      );
      if (photonNeigh) return saveAndReturn(photonNeigh);

      const nomNeigh = await queryNominatim({
        query: neighQuery,
        cityHint,
        anchor,
        expectedTokens: neighTokens,
      });
      if (nomNeigh) return saveAndReturn(nomNeigh);
    }
  }

  // Phase 5: Optional city center anchor (for store origin safety only)
  if (options?.allowCityCenterFallback && anchor) {
    return saveAndReturn(anchor.center);
  }

  // Cache negative result briefly (5 min)
  geocodeCache.set(cacheKey, {
    coords: null,
    cachedAt: Date.now() - GEOCODE_CACHE_TTL_MS + 1000 * 60 * 5,
  });
  return null;
}

export function getSavedStoreLatLng(store: {
  lat?: number | null;
  lng?: number | null;
}): LatLng | null {
  if (
    typeof store.lat === 'number' &&
    typeof store.lng === 'number' &&
    Number.isFinite(store.lat) &&
    Number.isFinite(store.lng) &&
    isWithinBrazilBounds(store.lat, store.lng)
  ) {
    return { lat: store.lat, lng: store.lng };
  }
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
      allowCityCenterFallback: true,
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
