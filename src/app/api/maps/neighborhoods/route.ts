import { NextRequest, NextResponse } from 'next/server';
import {
  CURATED_CITIES,
  VALID_UF_SET,
  getCuratedCityEntry,
  inferUfFromCityName,
  normalizeLocationText,
} from '@/lib/brazil-cities';

interface CachedNeighborhoodResult {
  city: string;
  uf: string;
  neighborhoods: string[];
  source: 'viacep+curated' | 'viacep' | 'curated';
  fetchedAt: number;
}

interface IbgeCityItem {
  name: string;
  uf: string;
}

declare global {
  var __brazilNeighborhoodCache:
    | Map<string, CachedNeighborhoodResult>
    | undefined;
  var __brazilCitiesByUfCache: Map<string, IbgeCityItem[]> | undefined;
  var __brazilAllCitiesCache: IbgeCityItem[] | undefined;
}

function getNeighborhoodCache(): Map<string, CachedNeighborhoodResult> {
  if (!globalThis.__brazilNeighborhoodCache) {
    globalThis.__brazilNeighborhoodCache = new Map();
  }
  return globalThis.__brazilNeighborhoodCache;
}

function getCitiesByUfCache(): Map<string, IbgeCityItem[]> {
  if (!globalThis.__brazilCitiesByUfCache) {
    globalThis.__brazilCitiesByUfCache = new Map();
  }
  return globalThis.__brazilCitiesByUfCache;
}

async function fetchIbgeCitiesForUf(uf: string): Promise<IbgeCityItem[]> {
  const cleanUf = uf.trim().toUpperCase();
  if (!VALID_UF_SET.has(cleanUf)) return [];

  const cache = getCitiesByUfCache();
  const cached = cache.get(cleanUf);
  if (cached && cached.length > 0) return cached;

  try {
    const res = await fetch(
      `https://servicodados.ibge.gov.br/api/v1/localidades/estados/${cleanUf}/municipios?orderBy=nome`,
      { signal: AbortSignal.timeout(6000) },
    );
    if (res.ok) {
      const data = (await res.json()) as Array<{ nome?: string }>;
      if (Array.isArray(data) && data.length > 0) {
        const list = data
          .filter((item) => typeof item.nome === 'string' && item.nome.trim())
          .map((item) => ({ name: item.nome!.trim(), uf: cleanUf }));
        cache.set(cleanUf, list);
        return list;
      }
    }
  } catch {
    // Fall back to curated cities in that UF
  }

  return CURATED_CITIES.filter((c) => c.uf === cleanUf).map((c) => ({
    name: c.city,
    uf: c.uf,
  }));
}

async function resolveCityAndUfViaIbge(
  cityInput: string,
  ufInput?: string,
): Promise<{ city: string; uf: string }> {
  const trimmedCity = cityInput.trim();
  const cleanUf = (ufInput ?? '').trim().toUpperCase();
  const normTarget = normalizeLocationText(trimmedCity);

  const curated = getCuratedCityEntry(trimmedCity);
  if (curated && (!cleanUf || curated.uf === cleanUf)) {
    return { city: curated.city, uf: curated.uf };
  }

  if (VALID_UF_SET.has(cleanUf)) {
    const ufCities = await fetchIbgeCitiesForUf(cleanUf);
    const matched = ufCities.find(
      (c) => normalizeLocationText(c.name) === normTarget,
    );
    return { city: matched ? matched.name : trimmedCity, uf: cleanUf };
  }

  // Try resolving UF across all Brazilian municipalities via IBGE
  try {
    if (!globalThis.__brazilAllCitiesCache) {
      const res = await fetch(
        'https://servicodados.ibge.gov.br/api/v1/localidades/municipios?orderBy=nome',
        { signal: AbortSignal.timeout(7000) },
      );
      if (res.ok) {
        const raw = (await res.json()) as Array<{
          nome?: string;
          microrregiao?: { mesorregiao?: { UF?: { sigla?: string } } };
          'regiao-imediata'?: {
            'regiao-intermediaria'?: { UF?: { sigla?: string } };
          };
        }>;
        if (Array.isArray(raw)) {
          globalThis.__brazilAllCitiesCache = raw
            .map((m) => {
              const uf =
                m.microrregiao?.mesorregiao?.UF?.sigla ??
                m['regiao-imediata']?.['regiao-intermediaria']?.UF?.sigla ??
                '';
              return { name: (m.nome ?? '').trim(), uf: uf.toUpperCase() };
            })
            .filter((m) => m.name && VALID_UF_SET.has(m.uf));
        }
      }
    }

    const all = globalThis.__brazilAllCitiesCache ?? [];
    const exactMatches = all.filter(
      (c) => normalizeLocationText(c.name) === normTarget,
    );
    if (exactMatches.length > 0) {
      // Prefer SP if ambiguous and no UF provided, otherwise first match
      const preferred =
        exactMatches.find((m) => m.uf === 'SP') ?? exactMatches[0];
      return { city: preferred.name, uf: preferred.uf };
    }
  } catch {
    // Ignore IBGE timeout and fall back
  }

  return {
    city: trimmedCity,
    uf: inferUfFromCityName(trimmedCity) || 'SP',
  };
}

function mergeAndSortNeighborhoods(
  curated: string[],
  viaCepList: string[],
): string[] {
  const seen = new Map<string, string>();
  const add = (raw: string) => {
    const clean = raw.trim().replace(/\s+/g, ' ');
    const norm = normalizeLocationText(clean);
    if (!clean || !norm || clean.length < 2) return;
    if (!seen.has(norm)) {
      seen.set(norm, clean);
    }
  };

  curated.forEach(add);
  viaCepList.forEach(add);

  const list = [...seen.values()];
  // Keep "Centro" first if present, then curated order, then alphabetical
  const curatedSet = new Set(curated.map((n) => normalizeLocationText(n)));
  return list.sort((a, b) => {
    const normA = normalizeLocationText(a);
    const normB = normalizeLocationText(b);
    if (normA === 'centro') return -1;
    if (normB === 'centro') return 1;
    const aCurated = curatedSet.has(normA);
    const bCurated = curatedSet.has(normB);
    if (aCurated && !bCurated) return -1;
    if (!aCurated && bCurated) return 1;
    return a.localeCompare(b, 'pt-BR');
  });
}

async function fetchViaCepNeighborhoods(
  city: string,
  uf: string,
): Promise<string[]> {
  if (!city.trim() || !VALID_UF_SET.has(uf.toUpperCase())) return [];
  const terms = ['Centro', 'Rua', 'Avenida', 'Alameda', 'Vila', 'Jardim'];
  const encodedCity = encodeURIComponent(city.trim());
  const cleanUf = uf.trim().toUpperCase();

  const results = await Promise.allSettled(
    terms.map(async (term) => {
      const url = `https://viacep.com.br/ws/${cleanUf}/${encodedCity}/${encodeURIComponent(term)}/json/`;
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return [] as string[];
      const data = (await res.json()) as Array<{ bairro?: string }>;
      if (!Array.isArray(data)) return [] as string[];
      return data
        .map((item) => (item.bairro ?? '').trim())
        .filter((b) => b.length >= 2);
    }),
  );

  const collected: string[] = [];
  for (const res of results) {
    if (res.status === 'fulfilled') {
      collected.push(...res.value);
    }
  }
  return collected;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const cepParam = searchParams.get('cep');
  const mode = searchParams.get('mode');
  const ufParam = (searchParams.get('uf') ?? '').trim().toUpperCase();
  const cityParam = (searchParams.get('city') ?? '').trim();

  // Mode 1: CEP lookup via ViaCEP
  if (cepParam) {
    const digits = cepParam.replace(/\D/g, '');
    if (digits.length !== 8) {
      return NextResponse.json(
        { ok: false, error: 'Informe um CEP válido com 8 dígitos.' },
        { status: 400 },
      );
    }
    try {
      const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`, {
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        return NextResponse.json(
          { ok: false, error: 'Não foi possível consultar o CEP no momento.' },
          { status: 502 },
        );
      }
      const data = (await res.json()) as {
        erro?: boolean;
        cep?: string;
        logradouro?: string;
        bairro?: string;
        localidade?: string;
        uf?: string;
      };
      if (data.erro || !data.localidade) {
        return NextResponse.json(
          { ok: false, error: 'CEP não encontrado.' },
          { status: 404 },
        );
      }
      return NextResponse.json({
        ok: true,
        cep: data.cep ?? digits,
        address: data.logradouro ?? '',
        neighborhood: data.bairro ?? '',
        city: data.localidade,
        uf: (data.uf ?? '').toUpperCase(),
      });
    } catch {
      return NextResponse.json(
        { ok: false, error: 'Tempo esgotado ao consultar CEP.' },
        { status: 504 },
      );
    }
  }

  // Mode 2: List Brazilian cities for a UF
  if (mode === 'cities') {
    const targetUf = VALID_UF_SET.has(ufParam) ? ufParam : 'SP';
    const cities = await fetchIbgeCitiesForUf(targetUf);
    return NextResponse.json({
      ok: true,
      uf: targetUf,
      cities,
    });
  }

  // Mode 3: Neighborhoods for a specific city
  if (!cityParam) {
    return NextResponse.json(
      { ok: false, error: 'Informe o nome da cidade para buscar os bairros.' },
      { status: 400 },
    );
  }

  const resolved = await resolveCityAndUfViaIbge(cityParam, ufParam);
  const cacheKey = `${normalizeLocationText(resolved.city)}|${resolved.uf}`;
  const cache = getNeighborhoodCache();
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < 1000 * 60 * 60 * 12) {
    return NextResponse.json({ ok: true, ...cached });
  }

  const curatedList = getCuratedCityEntry(resolved.city)?.neighborhoods ?? [];
  const viaCepList = await fetchViaCepNeighborhoods(resolved.city, resolved.uf);

  const merged = mergeAndSortNeighborhoods(curatedList, viaCepList);
  const finalList = merged.length > 0 ? merged : ['Centro'];
  const source: CachedNeighborhoodResult['source'] =
    curatedList.length > 0 && viaCepList.length > 0
      ? 'viacep+curated'
      : viaCepList.length > 0
        ? 'viacep'
        : 'curated';

  const payload: CachedNeighborhoodResult = {
    city: resolved.city,
    uf: resolved.uf,
    neighborhoods: finalList,
    source,
    fetchedAt: Date.now(),
  };

  cache.set(cacheKey, payload);
  return NextResponse.json({ ok: true, ...payload });
}
