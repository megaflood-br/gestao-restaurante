import type { NeighborhoodFeeRule, StoreSettings } from '@/types/delivery';

export interface BrazilUfOption {
  uf: string;
  name: string;
}

export const BRAZIL_UFS: BrazilUfOption[] = [
  { uf: 'AC', name: 'Acre' },
  { uf: 'AL', name: 'Alagoas' },
  { uf: 'AP', name: 'Amapá' },
  { uf: 'AM', name: 'Amazonas' },
  { uf: 'BA', name: 'Bahia' },
  { uf: 'CE', name: 'Ceará' },
  { uf: 'DF', name: 'Distrito Federal' },
  { uf: 'ES', name: 'Espírito Santo' },
  { uf: 'GO', name: 'Goiás' },
  { uf: 'MA', name: 'Maranhão' },
  { uf: 'MT', name: 'Mato Grosso' },
  { uf: 'MS', name: 'Mato Grosso do Sul' },
  { uf: 'MG', name: 'Minas Gerais' },
  { uf: 'PA', name: 'Pará' },
  { uf: 'PB', name: 'Paraíba' },
  { uf: 'PR', name: 'Paraná' },
  { uf: 'PE', name: 'Pernambuco' },
  { uf: 'PI', name: 'Piauí' },
  { uf: 'RJ', name: 'Rio de Janeiro' },
  { uf: 'RN', name: 'Rio Grande do Norte' },
  { uf: 'RS', name: 'Rio Grande do Sul' },
  { uf: 'RO', name: 'Rondônia' },
  { uf: 'RR', name: 'Roraima' },
  { uf: 'SC', name: 'Santa Catarina' },
  { uf: 'SP', name: 'São Paulo' },
  { uf: 'SE', name: 'Sergipe' },
  { uf: 'TO', name: 'Tocantins' },
];

export const VALID_UF_SET = new Set(BRAZIL_UFS.map((item) => item.uf));

export function normalizeLocationText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface CuratedCityEntry {
  city: string;
  uf: string;
  neighborhoods: string[];
}

export const CURATED_CITIES: CuratedCityEntry[] = [
  {
    city: 'Atibaia',
    uf: 'SP',
    neighborhoods: [
      'Centro',
      'Alvinópolis',
      'Vila Santista',
      'Jardim Paulista',
      'Recreio Estoril',
      'Jardim dos Pinheiros',
      'Jardim do Lago',
      'Vila Thais',
      'Caetetuba',
      'Jardim Imperial',
      'Jardim Cerejeiras',
      'Parque das Nações',
      'Nova Atibaia',
      'Atibaia Jardim',
      'Jardim Maristela',
      'Jardim das Flores',
      'Jardim Terceiro Centenário',
      'Jardim Brogotá',
      'Estância Lynce',
      'Vila Junqueira',
      'Vila Giglio',
      'Loanda',
      'Itapetinga',
      'Ressaca',
      'Jardim Paraíso',
      'Jardim Planalto do Tanque',
      'Portão',
      'Tanque',
      'Maracanã',
      'Jardim Estância Brasil',
    ],
  },
  {
    city: 'Bragança Paulista',
    uf: 'SP',
    neighborhoods: [
      'Centro',
      'Taboão',
      'Lavapés',
      'Matadouro',
      'Jardim América',
      'Vila Aparecida',
      'Planejada I',
      'Planejada II',
      'Jardim São José',
      'Parque Brasil',
      'Vila Mota',
      'Henedina Cortez',
      'Santa Luzia',
      'Jardim Europa',
      'Lago do Taboão',
      'Toró',
    ],
  },
  {
    city: 'Mairiporã',
    uf: 'SP',
    neighborhoods: [
      'Centro',
      'Terra Preta',
      'Jardim Galrão',
      'Vila Nova',
      'Capoavinha',
      'Rio Acima',
      'Jardim São Francisco',
      'Parque Petrópolis',
      'Serra da Cantareira',
      'Barreiro',
    ],
  },
  {
    city: 'Bom Jesus dos Perdões',
    uf: 'SP',
    neighborhoods: [
      'Centro',
      'Parque Hortência',
      'Jardim das Palmeiras',
      'Cidade Nova',
      'Vila Operária',
      'Alpes dos Araçás',
    ],
  },
  {
    city: 'Nazaré Paulista',
    uf: 'SP',
    neighborhoods: [
      'Centro',
      'Vicente Nunes',
      'Mascate',
      'Cuiabá',
      'Jardim São Paulo',
    ],
  },
  {
    city: 'Piracaia',
    uf: 'SP',
    neighborhoods: [
      'Centro',
      'Jardim Monte Cristo',
      'Vila Romiti',
      'Santo Antônio da Cachoeira',
      'Batatuba',
      'Jardim San Marino',
    ],
  },
  {
    city: 'Jundiaí',
    uf: 'SP',
    neighborhoods: [
      'Centro',
      'Anhangabaú',
      'Vila Arens',
      'Ponte São João',
      'Eloy Chaves',
      'Jardim Samambaia',
      'Malota',
      'Retiro',
      'Vila Hortolândia',
      'Agapeama',
      'Colônia',
      'Medeiros',
      'Caxambu',
    ],
  },
  {
    city: 'Campinas',
    uf: 'SP',
    neighborhoods: [
      'Centro',
      'Cambuí',
      'Taquaral',
      'Guanabara',
      'Barão Geraldo',
      'Nova Campinas',
      'Jardim Chapadão',
      'Botafogo',
      'Ponte Preta',
      'Mansões Santo Antônio',
      'Jardim Aurélia',
      'Vila Industrial',
      'Castelo',
      'Sousas',
    ],
  },
  {
    city: 'São Paulo',
    uf: 'SP',
    neighborhoods: [
      'Vila Mariana',
      'Vila Clementino',
      'Paraíso',
      'Cambuci',
      'Saúde',
      'Moema',
      'Pinheiros',
      'Vila Madalena',
      'Bela Vista',
      'Consolação',
      'Jardins',
      'Itaim Bibi',
      'Vila Olímpia',
      'Brooklin',
      'Perdizes',
      'Tatuapé',
      'Mooca',
      'Santana',
    ],
  },
  {
    city: 'Guarulhos',
    uf: 'SP',
    neighborhoods: [
      'Centro',
      'Jardim Maia',
      'Vila Augusta',
      'Gopoúva',
      'Macedo',
      'Picanço',
      'Vila Galvão',
      'Bonsucesso',
      'Cumbica',
      'Parque Cecap',
      'Taboão',
    ],
  },
  {
    city: 'São José dos Campos',
    uf: 'SP',
    neighborhoods: [
      'Centro',
      'Jardim Aquarius',
      'Vila Adyana',
      'Jardim Esplanada',
      'Jardim Satélite',
      'Bosque dos Eucaliptos',
      'Urbanova',
      'Vila Ema',
      'Santana',
      'Parque Industrial',
    ],
  },
  {
    city: 'Sorocaba',
    uf: 'SP',
    neighborhoods: [
      'Centro',
      'Campolim',
      'Jardim Vergueiro',
      'Mangal',
      'Wanel Ville',
      'Éden',
      'Vila Santana',
      'Além Ponte',
      'Trujillo',
      'Santa Rosália',
    ],
  },
  {
    city: 'Santos',
    uf: 'SP',
    neighborhoods: [
      'Gonzaga',
      'Boqueirão',
      'Ponta da Praia',
      'Aparecida',
      'Embaré',
      'Campo Grande',
      'José Menino',
      'Vila Mathias',
      'Encruzilhada',
      'Centro',
    ],
  },
  {
    city: 'Ribeirão Preto',
    uf: 'SP',
    neighborhoods: [
      'Centro',
      'Jardim Sumaré',
      'Jardim Botânico',
      'Ribeirânia',
      'Nova Aliança',
      'Vila Seixas',
      'Alto da Boa Vista',
      'Campos Elíseos',
      'Jardim Paulista',
    ],
  },
  {
    city: 'Osasco',
    uf: 'SP',
    neighborhoods: [
      'Centro',
      'Vila Yara',
      'Bela Vista',
      'Vila Campesina',
      'Presidente Altino',
      'Km 18',
      'Cidade das Flores',
      'Umuarama',
    ],
  },
  {
    city: 'Santo André',
    uf: 'SP',
    neighborhoods: [
      'Centro',
      'Jardim',
      'Vila Assunção',
      'Campestre',
      'Vila Guiomar',
      'Vila Bastos',
      'Parque das Nações',
      'Utinga',
    ],
  },
  {
    city: 'São Bernardo do Campo',
    uf: 'SP',
    neighborhoods: [
      'Centro',
      'Rudge Ramos',
      'Baeta Neves',
      'Nova Petrópolis',
      'Assunção',
      'Planalto',
      'Demarchi',
      'Paulicéia',
    ],
  },
  {
    city: 'Rio de Janeiro',
    uf: 'RJ',
    neighborhoods: [
      'Centro',
      'Copacabana',
      'Ipanema',
      'Leblon',
      'Botafogo',
      'Flamengo',
      'Tijuca',
      'Barra da Tijuca',
      'Recreio dos Bandeirantes',
      'Méier',
      'Laranjeiras',
      'Jacarepaguá',
    ],
  },
  {
    city: 'Belo Horizonte',
    uf: 'MG',
    neighborhoods: [
      'Centro',
      'Savassi',
      'Funcionários',
      'Lourdes',
      'Buritis',
      'Pampulha',
      'Castelo',
      'Sion',
      'Serra',
      'Santo Agostinho',
      'Gutierrez',
    ],
  },
  {
    city: 'Curitiba',
    uf: 'PR',
    neighborhoods: [
      'Centro',
      'Batel',
      'Água Verde',
      'Bigorrilho',
      'Cabral',
      'Juvevê',
      'Portão',
      'Santa Felicidade',
      'Rebouças',
      'Cristo Rei',
    ],
  },
  {
    city: 'Porto Alegre',
    uf: 'RS',
    neighborhoods: [
      'Centro Histórico',
      'Moinhos de Vento',
      'Cidade Baixa',
      'Menino Deus',
      'Bela Vista',
      'Petrópolis',
      'Bom Fim',
      'Santana',
      'Tristeza',
    ],
  },
  {
    city: 'Florianópolis',
    uf: 'SC',
    neighborhoods: [
      'Centro',
      'Trindade',
      'Agronômica',
      'Itacorubi',
      'Córrego Grande',
      'Estreito',
      'Coqueiros',
      'Lagoa da Conceição',
      'Campeche',
      'Ingleses',
    ],
  },
  {
    city: 'Brasília',
    uf: 'DF',
    neighborhoods: [
      'Asa Sul',
      'Asa Norte',
      'Sudoeste',
      'Noroeste',
      'Águas Claras',
      'Guará',
      'Taguatinga',
      'Lago Sul',
      'Lago Norte',
    ],
  },
  {
    city: 'Goiânia',
    uf: 'GO',
    neighborhoods: [
      'Setor Bueno',
      'Setor Marista',
      'Setor Oeste',
      'Jardim Goiás',
      'Setor Central',
      'Setor Sul',
      'Setor Pedro Ludovico',
      'Alto da Glória',
    ],
  },
  {
    city: 'Salvador',
    uf: 'BA',
    neighborhoods: [
      'Barra',
      'Pituba',
      'Rio Vermelho',
      'Itaigara',
      'Caminho das Árvores',
      'Graça',
      'Ondina',
      'Imbuí',
      'Brotas',
    ],
  },
  {
    city: 'Fortaleza',
    uf: 'CE',
    neighborhoods: [
      'Aldeota',
      'Meireles',
      'Dionísio Torres',
      'Cocó',
      'Fátima',
      'Benfica',
      'Centro',
      'Varjota',
      'Papicu',
    ],
  },
  {
    city: 'Recife',
    uf: 'PE',
    neighborhoods: [
      'Boa Viagem',
      'Casa Forte',
      'Espinheiro',
      'Graças',
      'Aflitos',
      'Pina',
      'Madalena',
      'Torre',
      'Boa Vista',
    ],
  },
];

const CURATED_CITY_MAP = new Map<string, CuratedCityEntry>(
  CURATED_CITIES.map((entry) => [normalizeLocationText(entry.city), entry]),
);

const LEGACY_SP_SEED_NEIGHBORHOODS = new Set([
  'vila mariana',
  'vila clementino',
  'paraiso',
  'cambuci',
  'saude',
  'moema',
]);

export function isLegacySaoPauloSeedNeighborhoods(
  rules?: NeighborhoodFeeRule[],
): boolean {
  if (!Array.isArray(rules) || rules.length === 0) return false;
  const normalized = rules
    .map((r) => normalizeLocationText(r.neighborhood))
    .filter(Boolean);
  if (normalized.length === 0) return false;
  return normalized.every((name) => LEGACY_SP_SEED_NEIGHBORHOODS.has(name));
}

export function getCuratedCityEntry(city?: string): CuratedCityEntry | null {
  if (!city?.trim()) return null;
  return CURATED_CITY_MAP.get(normalizeLocationText(city)) ?? null;
}

export function getCuratedNeighborhoodsForCity(city?: string): string[] {
  return getCuratedCityEntry(city)?.neighborhoods ?? [];
}

export function inferUfFromCityName(city?: string): string {
  return getCuratedCityEntry(city)?.uf ?? '';
}

function stripTrailingUf(city: string): string {
  const trimmed = city.trim();
  const match = trimmed.match(/^(.*?)(?:\s*\(([A-Za-z]{2})\)|\s*[-/,]\s*([A-Za-z]{2}))\s*$/);
  if (match) {
    const uf = (match[2] || match[3] || '').toUpperCase();
    if (VALID_UF_SET.has(uf) && match[1].trim()) {
      return match[1].trim();
    }
  }
  return trimmed;
}

export function isSameCity(cityA?: string, cityB?: string): boolean {
  const a = normalizeLocationText(stripTrailingUf(cityA ?? ''));
  const b = normalizeLocationText(stripTrailingUf(cityB ?? ''));
  if (!a || !b) return false;
  return a === b;
}

export interface ResolvedStoreLocation {
  city: string;
  state: string;
  neighborhood: string;
  restrictDeliveryToCity: boolean;
  formattedCity: string;
}

export function parseStoreLocation(
  store: Pick<
    StoreSettings,
    'city' | 'state' | 'neighborhood' | 'restrictDeliveryToCity'
  >,
): ResolvedStoreLocation {
  const restrictDeliveryToCity = store.restrictDeliveryToCity !== false;
  const rawCity = (store.city ?? '').trim();
  const rawState = (store.state ?? '').trim().toUpperCase();
  const rawNeighborhood = (store.neighborhood ?? '').trim();

  if (rawCity) {
    // Strip trailing "- SP" or "/SP" if someone typed it inside city
    const ufSuffixMatch = rawCity.match(/^(.+?)\s*[-/,]\s*([A-Za-z]{2})$/);
    const cleanCity = ufSuffixMatch ? ufSuffixMatch[1].trim() : rawCity;
    const suffixUf = ufSuffixMatch ? ufSuffixMatch[2].toUpperCase() : '';
    const state =
      (VALID_UF_SET.has(rawState) ? rawState : '') ||
      (VALID_UF_SET.has(suffixUf) ? suffixUf : '') ||
      inferUfFromCityName(cleanCity);

    // If neighborhood still has ", Cidade", clean it for display
    let cleanNeighborhood = rawNeighborhood;
    if (cleanNeighborhood.includes(',')) {
      const parts = cleanNeighborhood.split(',').map((p) => p.trim());
      if (parts.length >= 2 && isSameCity(parts[parts.length - 1], cleanCity)) {
        cleanNeighborhood = parts.slice(0, -1).join(', ');
      }
    } else if (isSameCity(cleanNeighborhood, cleanCity)) {
      cleanNeighborhood = '';
    }

    return {
      city: cleanCity,
      state,
      neighborhood: cleanNeighborhood,
      restrictDeliveryToCity,
      formattedCity: state ? `${cleanCity} - ${state}` : cleanCity,
    };
  }

  // Legacy migration: parse from store.neighborhood ("Vila Mariana, São Paulo" or "Atibaia")
  if (rawNeighborhood) {
    const ufMatch = rawNeighborhood.match(/^(.+?)\s*[-/]\s*([A-Za-z]{2})$/);
    const baseText = ufMatch ? ufMatch[1].trim() : rawNeighborhood;
    const parsedUf =
      ufMatch && VALID_UF_SET.has(ufMatch[2].toUpperCase())
        ? ufMatch[2].toUpperCase()
        : '';

    if (baseText.includes(',')) {
      const parts = baseText
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      const cityCandidate = parts[parts.length - 1] ?? '';
      const neighCandidate = parts.slice(0, -1).join(', ');
      const state =
        (VALID_UF_SET.has(rawState) ? rawState : '') ||
        parsedUf ||
        inferUfFromCityName(cityCandidate);
      return {
        city: cityCandidate,
        state,
        neighborhood: neighCandidate,
        restrictDeliveryToCity,
        formattedCity: state ? `${cityCandidate} - ${state}` : cityCandidate,
      };
    }

    // Single value without comma (e.g., user typed "Atibaia" into "Bairro / Cidade")
    const curated = getCuratedCityEntry(baseText);
    if (curated || !LEGACY_SP_SEED_NEIGHBORHOODS.has(normalizeLocationText(baseText))) {
      const state =
        (VALID_UF_SET.has(rawState) ? rawState : '') ||
        parsedUf ||
        curated?.uf ||
        '';
      return {
        city: curated ? curated.city : baseText,
        state,
        neighborhood: '',
        restrictDeliveryToCity,
        formattedCity: state
          ? `${curated ? curated.city : baseText} - ${state}`
          : curated
            ? curated.city
            : baseText,
      };
    }
  }

  return {
    city: '',
    state: VALID_UF_SET.has(rawState) ? rawState : '',
    neighborhood: rawNeighborhood,
    restrictDeliveryToCity,
    formattedCity: '',
  };
}

/**
 * Checks if a free-text address explicitly references a different Brazilian city
 * than the store's configured city (e.g. customer types "Bragança Paulista" or
 * "São Paulo" when the restaurant only delivers in "Atibaia").
 */
export function detectForeignCityInText(
  text: string,
  allowedCity: string,
): string | null {
  const cleanAllowed = normalizeLocationText(allowedCity);
  if (!cleanAllowed || !text?.trim()) return null;

  const normalizedFull = normalizeLocationText(text);
  if (!normalizedFull) return null;

  // 1. Check explicit "Cidade - UF" or "Cidade/UF" pattern at end or inside comma segments
  const segments = text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  for (const segment of segments) {
    const cityUfMatch = segment.match(/^([A-Za-zÀ-ÿ\s]{3,40})\s*[-/]\s*([A-Za-z]{2})$/);
    if (cityUfMatch && VALID_UF_SET.has(cityUfMatch[2].toUpperCase())) {
      const candidateCity = cityUfMatch[1].trim();
      if (!isSameCity(candidateCity, allowedCity)) {
        return candidateCity;
      }
    }
  }

  // 2. Check known curated cities (e.g., neighboring cities or capitals) mentioned as a whole word/segment
  for (const entry of CURATED_CITIES) {
    const entryNorm = normalizeLocationText(entry.city);
    if (entryNorm === cleanAllowed) continue;

    // Match as a standalone comma segment (strongest signal, avoids matching street names like "Rua São Paulo")
    for (const segment of segments) {
      const segWithoutUf = segment.replace(/\s*[-/]\s*[A-Za-z]{2}$/, '').trim();
      const segNorm = normalizeLocationText(segWithoutUf);
      if (segNorm === entryNorm) {
        return entry.city;
      }
    }
  }

  return null;
}

export function buildNeighborhoodFeeRulesFromList(
  neighborhoods: string[],
  defaultFee: number,
  defaultMinutes: number,
): NeighborhoodFeeRule[] {
  const seen = new Set<string>();
  const out: NeighborhoodFeeRule[] = [];
  const baseFee = Number.isFinite(defaultFee) && defaultFee >= 0 ? defaultFee : 7.5;
  const baseEta =
    Number.isFinite(defaultMinutes) && defaultMinutes >= 5 ? defaultMinutes : 35;

  neighborhoods.forEach((raw, idx) => {
    const clean = raw.trim();
    const norm = normalizeLocationText(clean);
    if (!clean || !norm || seen.has(norm)) return;
    seen.add(norm);
    out.push({
      id: `nb-${norm.replace(/\s+/g, '-')}-${idx + 1}`,
      neighborhood: clean,
      fee: Number(baseFee.toFixed(2)),
      estimatedMinutes: baseEta,
    });
  });

  return out;
}
